use crate::store::{private_write,Store};
use anyhow::Result;
use serde::{Deserialize,Serialize};
use std::{fs,io::Write,time::{SystemTime,UNIX_EPOCH}};

// Owner-controlled standing permissions for actions the assistant takes through the CLI,
// plus an append-only local ledger of staffing and assignment decisions from any actor.
#[derive(Clone,Debug,Deserialize,PartialEq,Serialize)]
pub struct Authority {
    #[serde(default="allowed")] pub hire:bool,
    #[serde(default="allowed")] pub assign:bool,
    #[serde(default)] pub triage_when_away:bool,
    #[serde(default)] pub max_hires_per_day:Option<u32>,
    #[serde(default)] pub updated_at:Option<u128>,
}
fn allowed()->bool{true}
impl Default for Authority {fn default()->Self{Self{hire:true,assign:true,triage_when_away:false,max_hires_per_day:None,updated_at:None}}}

#[derive(Clone,Debug,Deserialize,Serialize)]
pub struct Entry {pub at:u128,pub actor:String,pub action:String,pub world:String,pub summary:String,pub outcome:String}

fn now()->u128{SystemTime::now().duration_since(UNIX_EPOCH).map(|d|d.as_millis()).unwrap_or_default()}
fn dir(store:&Store)->std::path::PathBuf{store.root.join("assistant")}

pub fn authority(store:&Store)->Result<Authority>{
    let path=dir(store).join("authority.json");
    if !path.exists(){return Ok(Authority::default())}
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}

pub fn set_authority(store:&Store,mut next:Authority)->Result<Authority>{
    fs::create_dir_all(dir(store))?;
    next.updated_at=Some(now());
    private_write(&dir(store).join("authority.json"),&serde_json::to_vec_pretty(&next)?)?;
    let word=|value:bool|if value{"allowed"}else{"revoked"};
    let cap=next.max_hires_per_day.map(|limit|format!("; at most {limit} assistant hires per day")).unwrap_or_default();
    record(store,"owner","authority","",&format!("Assistant hiring {}; task assignment {}; triage while away {}{cap}",word(next.hire),word(next.assign),if next.triage_when_away{"on"}else{"off"}),"saved")?;
    Ok(next)
}

pub fn record(store:&Store,actor:&str,action:&str,world:&str,summary:&str,outcome:&str)->Result<()>{
    use std::os::unix::fs::OpenOptionsExt;
    fs::create_dir_all(dir(store))?;
    let entry=Entry{at:now(),actor:actor.into(),action:action.into(),world:world.into(),summary:summary.chars().take(400).collect(),outcome:outcome.into()};
    let mut file=fs::OpenOptions::new().create(true).append(true).mode(0o600).open(dir(store).join("ledger.jsonl"))?;
    file.write_all(format!("{}\n",serde_json::to_string(&entry)?).as_bytes())?;
    Ok(())
}

pub fn list(store:&Store,limit:usize)->Result<Vec<Entry>>{
    let path=dir(store).join("ledger.jsonl");
    if !path.exists(){return Ok(Vec::new())}
    // Skip damaged lines (including torn, non-UTF-8 writes) rather than stopping: newer entries must still count toward the hire limit.
    let mut entries:Vec<Entry>=fs::read(path)?.split(|byte|*byte==b'\n').filter_map(|line|serde_json::from_slice(line).ok()).collect();
    entries.reverse();entries.truncate(limit);
    Ok(entries)
}

// Called before an assistant CLI action; a revoked permission is refused and recorded.
pub fn require(store:&Store,action:&str,world:&str,summary:&str)->Result<()>{
    let current=authority(store)?;
    let permitted=match action {"hire"=>current.hire,"assign"=>current.assign,_=>false};
    if let (true,"hire",Some(limit))=(permitted,action,current.max_hires_per_day){
        let since=now().saturating_sub(86_400_000);
        let used=list(store,10_000)?.into_iter().filter(|entry|entry.at>=since&&entry.actor=="assistant"&&entry.action=="hire"&&(entry.outcome=="submitted"||entry.outcome=="uncertain")).count();
        if used as u32>=limit{
            record(store,"assistant",action,world,summary,"refused: daily hire limit")?;
            anyhow::bail!("The owner allows at most {limit} assistant hires per day and that limit is reached. Ask the owner to hire directly or raise the limit.");
        }
    }
    if permitted{return Ok(())}
    record(store,"assistant",action,world,summary,"refused: permission revoked")?;
    anyhow::bail!("The owner has revoked assistant permission to {action}. Ask the owner to do it in Little HQ, or to restore it under Assistant → Delegated authority.")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn revoked_permission_is_refused_and_recorded(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();
        assert!(require(&store,"hire","w","Hire a reviewer").is_ok());
        set_authority(&store,Authority{hire:false,assign:true,triage_when_away:false,max_hires_per_day:None,updated_at:None}).unwrap();
        assert!(require(&store,"hire","w","Hire a reviewer").is_err());
        assert!(require(&store,"assign","w","Assign card").is_ok());
        let entries=list(&store,10).unwrap();
        assert_eq!(entries[0].outcome,"refused: permission revoked");
        assert_eq!(entries[1].action,"authority");
        assert!(!authority(&store).unwrap().hire);
    }
    #[test]
    fn daily_hire_limit_refuses_further_assistant_hires(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();
        set_authority(&store,Authority{max_hires_per_day:Some(1),..Authority::default()}).unwrap();
        assert!(require(&store,"hire","w","first").is_ok());
        record(&store,"assistant","hire","w","first","submitted").unwrap();
        assert!(require(&store,"hire","w","second").unwrap_err().to_string().contains("at most 1"));
    }
    #[test]
    fn list_skips_damaged_lines_and_returns_newest_first(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();
        record(&store,"owner","hire","w","first","submitted").unwrap();
        fs::OpenOptions::new().append(true).open(store.root.join("assistant/ledger.jsonl")).unwrap().write_all(b"not json\n").unwrap();
        record(&store,"assistant","assign","w","second","submitted").unwrap();
        let entries=list(&store,10).unwrap();
        assert_eq!(entries.len(),2);assert_eq!(entries[0].summary,"second");
    }
    #[test]
    fn torn_non_utf8_line_does_not_reset_daily_hire_count(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();
        set_authority(&store,Authority{max_hires_per_day:Some(1),..Authority::default()}).unwrap();
        fs::OpenOptions::new().append(true).open(store.root.join("assistant/ledger.jsonl")).unwrap().write_all(b"{\"at\":1,\"actor\":\"assi\xe2\x80\n").unwrap();
        record(&store,"assistant","hire","w","first","submitted").unwrap();
        assert_eq!(list(&store,10).unwrap()[0].summary,"first");
        assert!(require(&store,"hire","w","second").unwrap_err().to_string().contains("at most 1"));
    }
}
