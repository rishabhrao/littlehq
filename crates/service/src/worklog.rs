use anyhow::{Context,Result};
use chrono::{DateTime,Duration,Local,FixedOffset};
use serde::Serialize;
use std::{path::{Path,PathBuf},process::Stdio,time::Duration as StdDuration};
use tokio::process::Command;

#[derive(Clone)]pub struct Worklog {binary:PathBuf,home:PathBuf}
#[derive(Serialize)]pub struct Moment {pub at:String,pub text:String}
#[derive(Serialize)]pub struct Preview {pub from:String,pub to:String,pub transcript:String,pub available:bool,pub moments:Vec<Moment>}
#[derive(Serialize)]pub struct ClipJob {pub from:String,pub to:String,pub output:String}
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
        Ok(ClipJob{from:start.to_rfc3339(),to:end.to_rfc3339(),output})
    }
    pub async fn screenshot(&self,at:&str)->Result<(Vec<u8>,&'static str)>{
        DateTime::parse_from_rfc3339(at).context("Invalid screenshot time")?;
        let (code,path,error)=self.run(&["screenshot","--at",at]).await?;
        anyhow::ensure!(code==0,"Worklog screenshot: {}",if error.trim().is_empty(){"No screenshot at that time"}else{error.trim()});
        let path=Path::new(path.trim()).canonicalize().context("Worklog screenshot path missing")?;
        let library=self.home.canonicalize().context("Worklog library missing")?;
        anyhow::ensure!(path.starts_with(&library),"Worklog returned a path outside its library");
        let mime=match path.extension().and_then(|s|s.to_str()).unwrap_or("").to_ascii_lowercase().as_str(){"png"=>"image/png","jpg"|"jpeg"=>"image/jpeg","webp"=>"image/webp",_=>anyhow::bail!("Unsupported screenshot format")};
        let bytes=tokio::fs::read(path).await?;
        anyhow::ensure!(bytes.len()<=15_000_000,"Screenshot is too large");
        Ok((bytes,mime))
    }
}
fn validate_range(from:&str,to:&str)->Result<(DateTime<FixedOffset>,DateTime<FixedOffset>)>{
    let start=DateTime::parse_from_rfc3339(from).context("Invalid start time")?;
    let end=DateTime::parse_from_rfc3339(to).context("Invalid end time")?;
    anyhow::ensure!(end>start&&end-start<=Duration::hours(4),"Clip range must be at most four hours");
    Ok((start,end))
}
#[cfg(test)]mod tests{use super::*;#[test]fn rejects_invalid_or_oversized_ranges(){assert!(validate_range("bad","bad").is_err());assert!(validate_range("2026-09-01T00:00:00+00:00","2026-09-01T05:00:00+00:00").is_err());}}
