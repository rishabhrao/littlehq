use crate::store::{private_write,Store};
use anyhow::{Context,Result};
use chrono::{DateTime,Duration,Local,FixedOffset};
use serde::{Deserialize,Serialize};
use serde_json::Value;
use std::{fs,path::{Path,PathBuf},process::Stdio,time::Duration as StdDuration};
use tokio::process::Command;

#[derive(Clone)]pub struct Worklog {binary:PathBuf,home:PathBuf}
#[derive(Serialize)]pub struct Moment {pub at:String,pub text:String}
#[derive(Serialize)]pub struct Preview {pub from:String,pub to:String,pub transcript:String,pub available:bool,pub moments:Vec<Moment>}
#[derive(Clone,Serialize,Deserialize)]pub struct ClipJob {pub id:String,pub from:String,pub to:String}
#[derive(Clone,PartialEq,Eq,Serialize,Deserialize)]pub struct ClipRequest {pub request_id:String,pub from:String,pub to:String,pub name:String}
#[derive(Serialize,Deserialize)]struct ClipReceipt {input:ClipRequest,job:Option<ClipJob>}
#[derive(Serialize)]pub struct RecentClipRequest {pub request_id:String,pub from:String,pub to:String,pub name:String,pub job:Option<ClipJob>,pub updated_at:u128}
#[derive(Serialize)]pub struct JobStatus {pub id:String,pub state:String,pub step:Option<String>,pub clip_id:Option<String>,pub error:Option<String>}
#[derive(Serialize)]pub struct ScreenshotEvidence {pub requested_at:String,pub captured_at:String,pub path:String}
pub struct ScreenshotReview {pub found:Vec<ScreenshotEvidence>,pub missing:Vec<String>}
impl Worklog {
    fn clip_receipts(store:&Store)->PathBuf{store.root.join("worklog").join("clip-requests")}
    async fn lock_clips(store:&Store)->Result<fs::File>{
        use std::os::unix::fs::OpenOptionsExt;
        let dir=Self::clip_receipts(store);fs::create_dir_all(&dir)?;
        tokio::task::spawn_blocking(move||{
            let file=fs::OpenOptions::new().read(true).write(true).create(true).mode(0o600).open(dir.join(".lock"))?;
            file.lock()?;
            Ok::<_,std::io::Error>(file)
        }).await.context("Clip lock task failed")?.context("Could not lock Worklog clip requests")
    }
    fn clip_receipt_path(store:&Store,id:&str)->Result<PathBuf>{
        let parsed=uuid::Uuid::parse_str(id).context("Invalid clip request ID")?;
        anyhow::ensure!(parsed.to_string()==id,"Clip request ID must be a canonical lowercase UUID");
        Ok(Self::clip_receipts(store).join(format!("{id}.json")))
    }
    fn saved_clips(store:&Store)->Result<Vec<ClipReceipt>>{
        let dir=Self::clip_receipts(store);if !dir.exists(){return Ok(Vec::new())}
        let mut found=Vec::new();
        for entry in fs::read_dir(dir)?{let path=entry?.path();if path.extension().is_some_and(|extension|extension=="json"){
            let receipt:ClipReceipt=serde_json::from_slice(&fs::read(&path)?).context("Invalid saved clip request")?;
            anyhow::ensure!(path.file_stem().and_then(|stem|stem.to_str())==Some(receipt.input.request_id.as_str()),"Saved clip request ID does not match its file");
            found.push(receipt);
        }}
        Ok(found)
    }
    pub fn recent_clips(store:&Store)->Result<Vec<RecentClipRequest>>{
        let mut found=Vec::new();
        for receipt in Self::saved_clips(store)?{
            let path=Self::clip_receipt_path(store,&receipt.input.request_id)?;
            let updated_at=path.metadata()?.modified()?.duration_since(std::time::UNIX_EPOCH)?.as_millis();
            found.push(RecentClipRequest{request_id:receipt.input.request_id,from:receipt.input.from,to:receipt.input.to,name:receipt.input.name,job:receipt.job,updated_at});
        }
        found.sort_by(|a,b|b.updated_at.cmp(&a.updated_at));found.truncate(20);Ok(found)
    }
    pub async fn start_clip(&self,store:&Store,input:ClipRequest)->Result<ClipJob>{
        validate_range(&input.from,&input.to)?;
        anyhow::ensure!(input.name.len()<=120&&!input.name.contains(['\n','\r']),"Clip name must be one line of at most 120 characters");
        let path=Self::clip_receipt_path(store,&input.request_id)?;
        let _lock=Self::lock_clips(store).await?;
        if path.exists(){let receipt:ClipReceipt=serde_json::from_slice(&fs::read(path)?)?;anyhow::ensure!(receipt.input==input,"Clip request ID belongs to different details");return receipt.job.context("Clip start was not confirmed; inspect Worklog before starting a new request")}
        if let Some(receipt)=Self::saved_clips(store)?.into_iter().find(|receipt|receipt.input.from==input.from&&receipt.input.to==input.to&&receipt.input.name==input.name){return receipt.job.context("A clip for this range may have started; inspect Worklog before retrying")}
        fs::create_dir_all(path.parent().expect("clip receipt has parent"))?;
        private_write(&path,&serde_json::to_vec_pretty(&ClipReceipt{input:input.clone(),job:None})?)?;
        let job=self.clip(&input.from,&input.to,&input.name).await?;
        private_write(&path,&serde_json::to_vec_pretty(&ClipReceipt{input,job:Some(job.clone())})?)?;
        Ok(job)
    }
    pub async fn verified_clip(&self,store:&Store,job_id:&str,from:&str,to:&str)->Result<String>{
        uuid::Uuid::parse_str(job_id).context("Invalid clip job ID")?;
        let receipt=Self::saved_clips(store)?.into_iter().find(|receipt|receipt.job.as_ref().is_some_and(|job|job.id==job_id&&job.from==from&&job.to==to)).context("Clip does not match this Worklog range")?;
        let job=self.job(receipt.job.as_ref().expect("matched clip job").id.as_str()).await?;
        anyhow::ensure!(job.state=="succeeded","Worklog clip is not complete");
        let clip_id=job.clip_id.context("Completed Worklog clip ID is missing")?;
        uuid::Uuid::parse_str(&clip_id).context("Invalid completed Worklog clip ID")?;
        Ok(clip_id)
    }
    pub fn locations(&self)->(String,String){(self.binary.to_string_lossy().into(),self.home.to_string_lossy().into())}
    pub fn new()->Self{
        let home=PathBuf::from(std::env::var_os("HOME").unwrap_or_default());
        let binary=std::env::var_os("LITTLEHQ_WORKLOG").map(PathBuf::from).unwrap_or_else(||{
            let local=home.join(".local/bin/worklog");if local.is_file(){local}else{PathBuf::from("worklog")}
        });
        let library=std::env::var_os("LITTLEHQ_WORKLOG_HOME").map(PathBuf::from).unwrap_or_else(||home.join("worklog"));
        Self{binary,home:library}
    }
    async fn run(&self,args:&[&str])->Result<(i32,String,String)>{
        let output=tokio::time::timeout(StdDuration::from_secs(25),Command::new(&self.binary).args(args).stdin(Stdio::null()).output()).await.context("Worklog timed out")??;
        anyhow::ensure!(output.stdout.len()<2_000_000&&output.stderr.len()<100_000,"Worklog output is too large for this view");
        Ok((output.status.code().unwrap_or(1),String::from_utf8_lossy(&output.stdout).into_owned(),String::from_utf8_lossy(&output.stderr).into_owned()))
    }
    pub async fn preview(&self,minutes:i64)->Result<Preview>{
        anyhow::ensure!((1..=240).contains(&minutes),"Choose a range from 1 to 240 minutes");
        let to=Local::now();let from=to-Duration::minutes(minutes);
        let from=from.to_rfc3339();let to=to.to_rfc3339();
        let (code,text,error)=self.run(&["transcript","--from",&from,"--to",&to,"--print"]).await?;
        anyhow::ensure!(code==0||code==2,"Worklog: {}",error.trim());
        let mut moments=Vec::new();
        if let Ok((0,json_text,_))=self.run(&["transcript","--from",&from,"--to",&to,"--json","--print"]).await {
            if let Ok(lines)=serde_json::from_str::<Vec<serde_json::Value>>(&json_text){for line in lines {
                if let (Some(at),Some(text))=(line["t"].as_str(),line["text"].as_str()){moments.push(Moment{at:at.into(),text:text.into()})}
            }}
        }
        Ok(Preview{from,to,available:code==0&&!text.trim().is_empty(),transcript:text,moments})
    }
    pub async fn clip(&self,from:&str,to:&str,name:&str)->Result<ClipJob>{
        let (start,end)=validate_range(from,to)?;
        anyhow::ensure!(name.len()<=120&&!name.contains(['\n','\r']),"Clip name must be one line of at most 120 characters");
        let args=if name.trim().is_empty(){vec!["clip","create","--from",from,"--to",to]}else{vec!["clip","create","--from",from,"--to",to,"--name",name]};
        let (code,output,error)=self.run(&args).await?;
        anyhow::ensure!(code==0,"Worklog: {}",error.trim());
        let id=output.split_whitespace().collect::<Vec<_>>();
        anyhow::ensure!(id.len()>=3&&id[0]=="job"&&id[2]=="started"&&uuid::Uuid::parse_str(id[1]).is_ok(),"Worklog started a clip but did not return a trackable job ID: {}",output.trim());
        Ok(ClipJob{id:id[1].into(),from:start.to_rfc3339(),to:end.to_rfc3339()})
    }
    pub async fn job(&self,id:&str)->Result<JobStatus>{
        uuid::Uuid::parse_str(id).context("Invalid Worklog job ID")?;
        let (code,output,error)=self.run(&["job",id,"--json"]).await?;
        let row:Value=serde_json::from_str(&output).with_context(||format!("Worklog job unavailable: {}",error.trim()))?;
        let state=row["state"].as_str().context("Worklog job state missing")?;
        anyhow::ensure!(["pending","running","succeeded","failed"].contains(&state),"Invalid Worklog job state");
        anyhow::ensure!(code==0||state=="failed","Worklog job: {}",error.trim());
        let result=row["result"].as_str().and_then(|s|serde_json::from_str::<Value>(s).ok());
        Ok(JobStatus{id:id.into(),state:state.into(),step:row["step"].as_str().map(str::to_owned),clip_id:result.as_ref().and_then(|v|v["clip_id"].as_str().map(str::to_owned)),error:result.as_ref().and_then(|v|v["error"].as_str().map(str::to_owned))})
    }
    pub async fn screenshot(&self,at:&str)->Result<(Vec<u8>,&'static str)>{
        let evidence=self.screenshot_evidence(at).await?;
        let path=Path::new(&evidence.path);
        let mime=match path.extension().and_then(|s|s.to_str()).unwrap_or("").to_ascii_lowercase().as_str(){"png"=>"image/png","jpg"|"jpeg"=>"image/jpeg","webp"=>"image/webp",_=>anyhow::bail!("Unsupported screenshot format")};
        let bytes=tokio::fs::read(path).await?;
        anyhow::ensure!(bytes.len()<=15_000_000,"Screenshot is too large");
        Ok((bytes,mime))
    }
    pub async fn screenshot_evidence(&self,at:&str)->Result<ScreenshotEvidence>{
        DateTime::parse_from_rfc3339(at).context("Invalid screenshot time")?;
        let (code,output,error)=self.run(&["screenshot","--at",at,"--json","--print"]).await?;
        anyhow::ensure!(code==0,"Worklog screenshot: {}",if error.trim().is_empty(){"No screenshot at that time"}else{error.trim()});
        let data:serde_json::Value=serde_json::from_str(&output).context("Invalid Worklog screenshot response")?;
        let path=data["path"].as_str().context("Worklog screenshot path missing")?;
        let path=Path::new(path).canonicalize().context("Worklog screenshot file missing")?;
        let library=self.home.canonicalize().context("Worklog library missing")?;
        anyhow::ensure!(path.starts_with(&library),"Worklog returned a path outside its library");
        anyhow::ensure!(["png","jpg","jpeg","webp"].contains(&path.extension().and_then(|s|s.to_str()).unwrap_or("").to_ascii_lowercase().as_str()),"Unsupported screenshot format");
        let captured_at=data["at"].as_str().context("Worklog screenshot time missing")?;
        DateTime::parse_from_rfc3339(captured_at).context("Invalid Worklog screenshot time")?;
        Ok(ScreenshotEvidence{requested_at:at.into(),captured_at:captured_at.into(),path:path.to_string_lossy().into_owned()})
    }
    pub async fn review_screenshots(&self,from:&str,to:&str,times:&[String])->Result<ScreenshotReview>{
        let (start,end)=validate_range(from,to)?;
        anyhow::ensure!(times.len()<=6,"Select at most six screenshot moments");
        let mut found=Vec::new();let mut missing=Vec::new();let mut seen=std::collections::HashSet::new();
        for at in times {
            let when=DateTime::parse_from_rfc3339(at).context("Invalid screenshot time")?;
            anyhow::ensure!(when>=start&&when<=end,"Screenshot time is outside the selected range");
            if !seen.insert(when.timestamp_millis()){continue}
            match self.screenshot_evidence(at).await {Ok(image)=>found.push(image),Err(_)=>missing.push(at.clone())}
        }
        Ok(ScreenshotReview{found,missing})
    }
}
fn validate_range(from:&str,to:&str)->Result<(DateTime<FixedOffset>,DateTime<FixedOffset>)>{
    let start=DateTime::parse_from_rfc3339(from).context("Invalid start time")?;
    let end=DateTime::parse_from_rfc3339(to).context("Invalid end time")?;
    anyhow::ensure!(end>start&&end-start<=Duration::hours(4),"Clip range must be at most four hours");
    Ok((start,end))
}
#[cfg(test)]mod tests{
    use super::*;
    #[test]fn rejects_invalid_or_oversized_ranges(){assert!(validate_range("bad","bad").is_err());assert!(validate_range("2026-09-01T00:00:00+00:00","2026-09-01T05:00:00+00:00").is_err());}
    #[tokio::test]async fn clip_retries_reuse_one_job_and_provenance_requires_matching_range(){
        use std::os::unix::fs::PermissionsExt;
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("office")).unwrap();
        let script=temp.path().join("worklog");let calls=temp.path().join("clip-calls");
        let job_id=uuid::Uuid::new_v4().to_string();let clip_id=uuid::Uuid::new_v4().to_string();
        fs::write(&script,format!("#!/bin/sh\nif [ \"$1\" = clip ]; then\n  printf 'call\\n' >> '{}'\n  printf 'job {} started\\n'\nelse\n  printf '%s\\n' '{{\"state\":\"succeeded\",\"result\":\"{{\\\"clip_id\\\":\\\"{}\\\"}}\"}}'\nfi\n",calls.display(),job_id,clip_id)).unwrap();
        fs::set_permissions(&script,fs::Permissions::from_mode(0o700)).unwrap();
        let worklog=Worklog{binary:script,home:temp.path().into()};
        let input=ClipRequest{request_id:uuid::Uuid::new_v4().to_string(),from:"2026-09-01T00:00:00+00:00".into(),to:"2026-09-01T00:02:00+00:00".into(),name:"Office review".into()};
        let first=worklog.start_clip(&store,input.clone()).await.unwrap();
        assert_eq!(worklog.start_clip(&store,input.clone()).await.unwrap().id,first.id);
        let another=ClipRequest{request_id:uuid::Uuid::new_v4().to_string(),..input.clone()};
        assert_eq!(worklog.start_clip(&store,another).await.unwrap().id,first.id);
        let recent=Worklog::recent_clips(&store).unwrap();
        assert_eq!(recent.len(),1);
        assert_eq!(recent[0].job.as_ref().unwrap().id,first.id);
        assert_eq!(fs::read_to_string(calls).unwrap(),"call\n");
        assert_eq!(worklog.verified_clip(&store,&first.id,&input.from,&input.to).await.unwrap(),clip_id);
        assert!(worklog.verified_clip(&store,&first.id,&input.from,"2026-09-01T00:03:00+00:00").await.is_err());
        assert!(worklog.start_clip(&store,ClipRequest{name:"changed".into(),..input}).await.is_err());
        let simultaneous=ClipRequest{request_id:uuid::Uuid::new_v4().to_string(),from:"2026-09-01T01:00:00+00:00".into(),to:"2026-09-01T01:02:00+00:00".into(),name:"Another range".into()};
        let other=ClipRequest{request_id:uuid::Uuid::new_v4().to_string(),..simultaneous.clone()};
        let (left,right)=tokio::join!(worklog.start_clip(&store,simultaneous),worklog.start_clip(&store,other));
        assert_eq!(left.unwrap().id,right.unwrap().id);
        assert_eq!(fs::read_to_string(temp.path().join("clip-calls")).unwrap(),"call\ncall\n");
    }
    #[test]fn recent_clips_show_unconfirmed_start_without_retrying(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("office")).unwrap();
        let request_id=uuid::Uuid::new_v4().to_string();let path=Worklog::clip_receipt_path(&store,&request_id).unwrap();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        private_write(&path,&serde_json::to_vec(&ClipReceipt{input:ClipRequest{request_id:request_id.clone(),from:"2026-09-01T00:00:00+00:00".into(),to:"2026-09-01T00:02:00+00:00".into(),name:"Office review".into()},job:None}).unwrap()).unwrap();
        let recent=Worklog::recent_clips(&store).unwrap();
        assert_eq!(recent.len(),1);assert_eq!(recent[0].request_id,request_id);assert!(recent[0].job.is_none());
    }
    #[tokio::test]async fn screenshot_review_confines_files_and_range(){
        use std::os::unix::fs::PermissionsExt;
        let temp=tempfile::tempdir().unwrap();let library=temp.path().join("library");std::fs::create_dir(&library).unwrap();
        let image=library.join("screen.png");std::fs::write(&image,b"png").unwrap();
        let script=temp.path().join("worklog");
        std::fs::write(&script,format!("#!/bin/sh\nprintf '%s\\n' '{{\"path\":\"{}\",\"at\":\"2026-09-01T00:01:00+00:00\"}}'\n",image.display())).unwrap();
        std::fs::set_permissions(&script,std::fs::Permissions::from_mode(0o700)).unwrap();
        let worklog=Worklog{binary:script.clone(),home:library};
        let from="2026-09-01T00:00:00+00:00";let to="2026-09-01T00:02:00+00:00";
        let result=worklog.review_screenshots(from,to,&["2026-09-01T00:01:00+00:00".into()]).await.unwrap();
        assert_eq!(result.found.len(),1);assert!(result.missing.is_empty());
        assert!(worklog.review_screenshots(from,to,&["2026-09-01T00:03:00+00:00".into()]).await.is_err());
        std::fs::write(&script,format!("#!/bin/sh\nprintf '%s\\n' '{{\"path\":\"{}\",\"at\":\"2026-09-01T00:01:00+00:00\"}}'\n",script.display())).unwrap();
        assert!(worklog.screenshot_evidence("2026-09-01T00:01:00+00:00").await.is_err());
    }
}
