use crate::store::Store;
use anyhow::Result;
use serde::{Deserialize,Serialize};
use std::{fs,io::Write,time::{SystemTime,UNIX_EPOCH}};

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
        // Keep the newest half by bytes, starting at a line boundary, so the log stays bounded even with damaged or oversized lines.
        let bytes=fs::read(&file)?;let middle=bytes.len()/2;
        let keep=bytes[middle..].iter().position(|byte|*byte==b'\n').map_or(&[][..],|at|&bytes[middle+at+1..]);
        crate::store::private_write(&file,keep)?;
    }
    let change=Change{at:now(),world:world.into(),kind:kind.into(),summary:summary.chars().take(300).collect()};
    let mut out=fs::OpenOptions::new().create(true).append(true).mode(0o600).open(file)?;
    out.write_all(format!("{}\n",serde_json::to_string(&change)?).as_bytes())?;
    Ok(())
}

pub fn list(store:&Store,world:Option<&str>,limit:usize)->Result<Vec<Change>>{
    let file=path(store);
    if !file.exists(){return Ok(Vec::new())}
    // Skip damaged lines (including torn, non-UTF-8 writes) instead of stopping, so one bad line cannot hide newer changes.
    let mut changes:Vec<Change>=fs::read(file)?.split(|byte|*byte==b'\n').filter_map(|line|serde_json::from_slice::<Change>(line).ok()).filter(|change|world.is_none_or(|id|change.world==id)).collect();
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
    #[test]
    fn damaged_non_utf8_line_does_not_hide_newer_changes(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();
        record(&store,"a","status","before").unwrap();
        fs::OpenOptions::new().append(true).open(path(&store)).unwrap().write_all(b"{\"at\":1,\"summ\xff\xfe\n").unwrap();
        record(&store,"a","status","after").unwrap();
        let changes=list(&store,None,10).unwrap();
        assert_eq!(changes.len(),2);assert_eq!(changes[0].summary,"after");
    }
    #[test]
    fn rotation_shrinks_log_with_oversized_line_and_keeps_newest(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();
        fs::write(path(&store),vec![b'x';LIMIT_BYTES as usize+10]).unwrap();
        record(&store,"a","status","fresh").unwrap();
        assert!(fs::metadata(path(&store)).unwrap().len()<1000);
        assert_eq!(list(&store,None,10).unwrap()[0].summary,"fresh");
        let line=format!("{}\n",serde_json::to_string(&Change{at:1,world:"a".into(),kind:"status".into(),summary:"old".into()}).unwrap());
        fs::write(path(&store),line.repeat(LIMIT_BYTES as usize/line.len()+2)).unwrap();
        record(&store,"a","status","newest").unwrap();
        let kept=list(&store,None,usize::MAX).unwrap();
        assert_eq!(kept[0].summary,"newest");assert!(kept.len()>1&&kept[1..].iter().all(|change|change.summary=="old"));
        assert!(fs::metadata(path(&store)).unwrap().len()<=LIMIT_BYTES/2+line.len() as u64*2);
    }
}
