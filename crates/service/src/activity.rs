use crate::store::Store;
use anyhow::Result;
use serde::{Deserialize,Serialize};
use std::{fs,io::{BufRead,Write},time::{SystemTime,UNIX_EPOCH}};

// Durable, deterministic change records so the assistant can catch up without constant LLM polling.
#[derive(Clone,Debug,Deserialize,Serialize)]
pub struct Change {pub at:u128,pub world:String,pub kind:String,pub summary:String}

const LIMIT_BYTES:u64=4_000_000;
fn path(store:&Store)->std::path::PathBuf{store.root.join("activity.jsonl")}
fn now()->u128{SystemTime::now().duration_since(UNIX_EPOCH).map(|d|d.as_millis()).unwrap_or_default()}

pub fn record(store:&Store,world:&str,kind:&str,summary:&str)->Result<()>{
    use std::os::unix::fs::OpenOptionsExt;
    let file=path(store);
    if fs::metadata(&file).is_ok_and(|meta|meta.len()>LIMIT_BYTES){
        // Keep the newest half so the log stays bounded.
        let lines:Vec<String>=std::io::BufReader::new(fs::File::open(&file)?).lines().map_while(|line|line.ok()).collect();
        let keep=lines[lines.len()/2..].join("\n");crate::store::private_write(&file,format!("{keep}\n").as_bytes())?;
    }
    let change=Change{at:now(),world:world.into(),kind:kind.into(),summary:summary.chars().take(300).collect()};
    let mut out=fs::OpenOptions::new().create(true).append(true).mode(0o600).open(file)?;
    out.write_all(format!("{}\n",serde_json::to_string(&change)?).as_bytes())?;
    Ok(())
}

pub fn list(store:&Store,world:Option<&str>,limit:usize)->Result<Vec<Change>>{
    let file=path(store);
    if !file.exists(){return Ok(Vec::new())}
    let mut changes:Vec<Change>=std::io::BufReader::new(fs::File::open(file)?).lines().map_while(|line|line.ok()).filter_map(|line|serde_json::from_str::<Change>(&line).ok()).filter(|change|world.is_none_or(|id|change.world==id)).collect();
    changes.reverse();changes.truncate(limit);
    Ok(changes)
}

pub fn file_path(store:&Store)->String{path(store).to_string_lossy().into()}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn records_filter_by_world_and_return_newest_first(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();
        record(&store,"a","status","first").unwrap();record(&store,"b","status","other").unwrap();record(&store,"a","department","second").unwrap();
        let changes=list(&store,Some("a"),10).unwrap();
        assert_eq!(changes.len(),2);assert_eq!(changes[0].summary,"second");
        assert_eq!(list(&store,None,1).unwrap()[0].summary,"second");
    }
}
