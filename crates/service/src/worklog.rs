use anyhow::{Context,Result};
use chrono::{DateTime,Duration,Local,FixedOffset};
use serde::Serialize;
use serde_json::Value;
use std::{path::{Path,PathBuf},process::Stdio,time::Duration as StdDuration};
use tokio::process::Command;

#[derive(Clone)]pub struct Worklog {binary:PathBuf,home:PathBuf}
#[derive(Serialize)]pub struct Moment {pub at:String,pub text:String}
#[derive(Serialize)]pub struct Preview {pub from:String,pub to:String,pub transcript:String,pub available:bool,pub moments:Vec<Moment>}
#[derive(Serialize)]pub struct ClipJob {pub id:String,pub from:String,pub to:String}
#[derive(Serialize)]pub struct JobStatus {pub id:String,pub state:String,pub step:Option<String>,pub clip_id:Option<String>,pub error:Option<String>}
#[derive(Serialize)]pub struct ScreenshotEvidence {pub requested_at:String,pub captured_at:String,pub path:String}
pub struct ScreenshotReview {pub found:Vec<ScreenshotEvidence>,pub missing:Vec<String>}
impl Worklog {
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
