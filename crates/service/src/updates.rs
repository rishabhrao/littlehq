use crate::{herdr::Herdr,store::{private_write,Store}};
use anyhow::{Context,Result};
use serde::{Deserialize,Serialize};
use std::{collections::HashMap,fs,path::{Path,PathBuf},sync::Mutex,time::{SystemTime,UNIX_EPOCH}};
use uuid::Uuid;

#[derive(Clone,Serialize,Deserialize)]
struct Request {id:String,world:String,pane:String,terminal:String,created_at:u128,#[serde(default)]workspace:Option<String>}

#[derive(Deserialize)]
struct Answer {summary:String,#[serde(default)]blockers:Vec<String>,#[serde(default)]next:String,#[serde(default)]needs_owner:bool}

#[derive(Serialize)]
pub struct Update {pub id:String,pub pane:String,pub workspace:Option<String>,pub created_at:u128,pub state:String,pub summary:Option<String>,pub blockers:Vec<String>,pub next:Option<String>,pub needs_owner:Option<bool>,pub error:Option<String>}

pub struct Updates {root:PathBuf,lock:Mutex<()>}

impl Updates {
    pub fn new(store:&Store)->Self{Self{root:store.root.join("worlds"),lock:Mutex::new(())}}
    fn directory(&self,store:&Store,world:&str)->Result<PathBuf>{store.world(world)?;Ok(self.root.join(world).join("updates"))}
    fn request_path(&self,store:&Store,world:&str,id:&str)->Result<PathBuf>{Uuid::parse_str(id).context("Invalid update ID")?;Ok(self.directory(store,world)?.join(format!("{id}.request.json")))}
    fn result_path(&self,store:&Store,world:&str,id:&str)->Result<PathBuf>{Uuid::parse_str(id).context("Invalid update ID")?;Ok(self.directory(store,world)?.join(format!("{id}.result.json")))}
    fn latest_id(&self,dir:&Path,pane:&str)->Result<Option<String>>{
        let path=dir.join("latest.json");if !path.exists(){return Ok(None)}
        let map:HashMap<String,String>=serde_json::from_slice(&fs::read(path)?)?;
        Ok(map.get(pane).cloned())
    }
    fn set_latest(&self,dir:&Path,pane:&str,id:&str)->Result<()> {
        let path=dir.join("latest.json");
        let mut map:HashMap<String,String>=if path.exists(){serde_json::from_slice(&fs::read(&path)?)?}else{HashMap::new()};
        map.insert(pane.into(),id.into());
        private_write(&path,&serde_json::to_vec_pretty(&map)?)
    }
    pub fn latest(&self,store:&Store,world:&str,pane:&str)->Result<Option<Update>>{
        let _guard=self.lock.lock().unwrap();let dir=self.directory(store,world)?;
        match self.latest_id(&dir,pane)?{Some(id)=>Ok(Some(self.read(store,world,&id)?)),None=>Ok(None)}
    }
    pub fn latest_room(&self,store:&Store,world:&str,workspace:&str)->Result<Option<Update>>{
        store.world(world)?;let _guard=self.lock.lock().unwrap();let dir=self.directory(store,world)?;
        match self.latest_id(&dir,&format!("room:{workspace}"))?{Some(id)=>Ok(Some(self.read(store,world,&id)?)),None=>Ok(None)}
    }
    pub fn read(&self,store:&Store,world:&str,id:&str)->Result<Update>{
        let request:Request=serde_json::from_slice(&fs::read(self.request_path(store,world,id)?)?).context("Quick update not found")?;
        anyhow::ensure!(request.world==world&&request.id==id,"Quick update belongs to another world");
        let result=self.result_path(store,world,id)?;
        if result.exists(){
            // The agent writes this file; check its size before reading it into memory.
            anyhow::ensure!(fs::metadata(&result)?.len()<=20_000,"Agent update is too large");let bytes=fs::read(result)?;
            let answer:Answer=serde_json::from_slice(&bytes).context("Agent update is not valid JSON")?;
            anyhow::ensure!(!answer.summary.trim().is_empty()&&answer.summary.len()<=4000&&answer.next.len()<=2000&&answer.blockers.len()<=20&&answer.blockers.iter().all(|s|s.len()<=500),"Agent update is invalid");
            if answer.needs_owner||!answer.blockers.is_empty(){
                let kind=if answer.blockers.is_empty(){"review"}else{"blocked"};
                let title=if request.workspace.is_some(){"Department update needs your attention"}else{"Quick update needs your attention"};
                store.report_attention(world,&request.terminal,&request.pane,kind,title,&answer.summary,&[],id,None)?;
            }
            return Ok(Update{id:id.into(),pane:request.pane,workspace:request.workspace,created_at:request.created_at,state:"ready".into(),summary:Some(answer.summary),blockers:answer.blockers,next:Some(answer.next),needs_owner:Some(answer.needs_owner),error:None})
        }
        let failure=self.directory(store,world)?.join(format!("{id}.error.txt"));
        if failure.exists(){return Ok(Update{id:id.into(),pane:request.pane,workspace:request.workspace,created_at:request.created_at,state:"failed".into(),summary:None,blockers:Vec::new(),next:None,needs_owner:None,error:Some(fs::read_to_string(failure)?)} )}
        let age=now()?.saturating_sub(request.created_at);
        Ok(Update{id:id.into(),pane:request.pane,workspace:request.workspace,created_at:request.created_at,state:if age>300_000{"stale"}else{"waiting"}.into(),summary:None,blockers:Vec::new(),next:None,needs_owner:None,error:None})
    }
    pub async fn request(&self,store:&Store,herdr:&Herdr,world_id:&str,pane_id:&str)->Result<Update>{
        self.request_scoped(store,herdr,world_id,pane_id,None).await
    }
    pub async fn request_room(&self,store:&Store,herdr:&Herdr,world_id:&str,workspace:&str)->Result<Update>{
        let world=store.world(world_id)?;
        let room=world.rooms.iter().find(|room|room.workspace_id==workspace).context("Department not found")?;
        let pane=room.lead_pane.as_deref().context("Choose a department point person first")?;
        self.request_scoped(store,herdr,world_id,pane,Some(workspace)).await
    }
    async fn request_scoped(&self,store:&Store,herdr:&Herdr,world_id:&str,pane_id:&str,workspace:Option<&str>)->Result<Update>{
        let world=store.world(world_id)?;
        let snapshot=herdr.snapshot(&world.session).await?;
        let pane=snapshot["panes"].as_array().and_then(|panes|panes.iter().find(|p|p["pane_id"]==pane_id&&p["agent"].as_str().is_some()&&workspace.is_none_or(|room|p["workspace_id"]==room))).context("Choose a live agent pane in this department")?;
        let status=pane["agent_status"].as_str().unwrap_or("unknown");
        anyhow::ensure!(["idle","done"].contains(&status),"This agent is busy; visit its live pane or ask when it is ready");
        let terminal=pane["terminal_id"].as_str().context("Agent terminal missing")?;
        let latest_key=workspace.map(|room|format!("room:{room}")).unwrap_or_else(||pane_id.into());
        let id;
        {
            let _guard=self.lock.lock().unwrap();let dir=self.directory(store,world_id)?;fs::create_dir_all(&dir)?;
            if let Some(previous)=self.latest_id(&dir,&latest_key)? {
                if let Ok(update)=self.read(store,world_id,&previous) {if update.state=="waiting"&&update.pane==pane_id{return Ok(update)}}
            }
            id=Uuid::new_v4().to_string();
            let request=Request{id:id.clone(),world:world_id.into(),pane:pane_id.into(),terminal:terminal.into(),created_at:now()?,workspace:workspace.map(str::to_owned)};
            private_write(&self.request_path(store,world_id,&id)?,&serde_json::to_vec_pretty(&request)?)?;
            self.set_latest(&dir,&latest_key,&id)?;
        }
        let result=self.result_path(store,world_id,&id)?;
        let subject=if workspace.is_some(){"The Little HQ owner asks for a room-wide update on the department's shared goal. Summarize what you know about the other agents' work and its evidence; say clearly what you cannot verify. Do not interrupt, stop, or alter their work."}else{"The Little HQ owner asks for a quick update on the goal you are working on. Do not stop or alter the work."};
        let prompt=format!("{subject} Write a UTF-8 JSON object to {} with this shape: {{\"summary\":\"what changed and where the goal stands\",\"blockers\":[\"specific blocker\"],\"next\":\"next concrete step\",\"needs_owner\":false}}. Be concise and truthful; say when you do not know. Then briefly answer in this visible pane.",result.display());
        if let Err(error)=herdr.json(Some(&world.session),&["agent","prompt",pane_id,&prompt]).await {
            let failure=self.directory(store,world_id)?.join(format!("{id}.error.txt"));
            private_write(&failure,format!("Herdr did not accept the quick update: {error}").as_bytes())?;
        }
        self.read(store,world_id,&id)
    }
}

fn now()->Result<u128>{Ok(SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis())}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn owner_needed_update_raises_one_durable_attention_item(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();let updates=Updates::new(&store);
        let id=Uuid::new_v4().to_string();let dir=updates.directory(&store,&world.id).unwrap();fs::create_dir_all(&dir).unwrap();
        private_write(&updates.request_path(&store,&world.id,&id).unwrap(),&serde_json::to_vec(&Request{id:id.clone(),world:world.id.clone(),pane:"w1:p1".into(),terminal:"term1".into(),created_at:now().unwrap(),workspace:None}).unwrap()).unwrap();
        private_write(&updates.result_path(&store,&world.id,&id).unwrap(),br#"{"summary":"Need approval for the release","blockers":["Release window undecided"],"next":"Deploy after approval","needs_owner":true}"#).unwrap();
        assert_eq!(updates.read(&store,&world.id,&id).unwrap().state,"ready");
        updates.read(&store,&world.id,&id).unwrap();
        let queue=store.attention(&world.id).unwrap();assert_eq!(queue.len(),1);assert_eq!(queue[0]["kind"],"blocked");assert_eq!(queue[0]["summary"],"Need approval for the release");
    }
    #[test]
    fn department_update_has_separate_history_and_attention(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();let updates=Updates::new(&store);
        let id=Uuid::new_v4().to_string();let dir=updates.directory(&store,&world.id).unwrap();fs::create_dir_all(&dir).unwrap();
        private_write(&updates.request_path(&store,&world.id,&id).unwrap(),&serde_json::to_vec(&Request{id:id.clone(),world:world.id.clone(),pane:"w1:p1".into(),terminal:"term1".into(),created_at:now().unwrap(),workspace:Some("w1".into())}).unwrap()).unwrap();
        private_write(&updates.result_path(&store,&world.id,&id).unwrap(),br#"{"summary":"The team finished two of three tasks","blockers":["Need review"],"next":"Inspect the third task"}"#).unwrap();
        updates.set_latest(&dir,"room:w1",&id).unwrap();
        assert!(updates.latest(&store,&world.id,"w1:p1").unwrap().is_none());
        let result=updates.latest_room(&store,&world.id,"w1").unwrap().unwrap();
        assert_eq!(result.workspace.as_deref(),Some("w1"));assert_eq!(result.state,"ready");
        assert_eq!(store.attention(&world.id).unwrap()[0]["title"],"Department update needs your attention");
    }
    #[test]
    fn oversized_agent_update_is_rejected_without_attention(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();let updates=Updates::new(&store);
        let id=Uuid::new_v4().to_string();fs::create_dir_all(updates.directory(&store,&world.id).unwrap()).unwrap();
        private_write(&updates.request_path(&store,&world.id,&id).unwrap(),&serde_json::to_vec(&Request{id:id.clone(),world:world.id.clone(),pane:"w1:p1".into(),terminal:"term1".into(),created_at:now().unwrap(),workspace:None}).unwrap()).unwrap();
        private_write(&updates.result_path(&store,&world.id,&id).unwrap(),format!(r#"{{"summary":"{}","needs_owner":true}}"#,"x".repeat(30_000)).as_bytes()).unwrap();
        assert!(updates.read(&store,&world.id,&id).err().unwrap().to_string().contains("too large"));
        assert!(store.attention(&world.id).unwrap().is_empty());
    }
}
