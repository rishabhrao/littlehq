use anyhow::{Context, Result};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{fs, path::{Path, PathBuf}, sync::Mutex};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
pub struct World {
    pub id: String,
    pub name: String,
    pub session: String,
    #[serde(default)] pub dnd: bool,
    #[serde(default)] pub rooms: Vec<RoomProfile>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct RoomProfile {pub workspace_id:String,pub goal:String}

#[derive(Clone, Serialize, Deserialize)]
pub struct Observation {pub observed_at:u128,pub snapshot:Value}

pub struct Store { pub root: PathBuf, db: Mutex<Connection>, worlds: Mutex<()> }

pub fn private_write(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::os::unix::fs::OpenOptionsExt;
    use std::io::Write;
    let temp = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&temp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&temp, path)?;
    Ok(())
}

impl Store {
    pub fn open(root: PathBuf) -> Result<Self> {
        use std::os::unix::fs::PermissionsExt;
        fs::create_dir_all(root.join("worlds"))?;
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700))?;
        let path = root.join("state.sqlite");
        let db = Connection::open(&path)?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
          CREATE TABLE IF NOT EXISTS attention (
            id TEXT PRIMARY KEY, world TEXT NOT NULL, terminal TEXT NOT NULL,
            pane TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL,
            state TEXT NOT NULL DEFAULT 'pending', created INTEGER NOT NULL,
            UNIQUE(world, terminal, kind, created));
          CREATE TABLE IF NOT EXISTS observed (
            world TEXT NOT NULL, terminal TEXT NOT NULL, status TEXT NOT NULL,
            PRIMARY KEY(world, terminal));")?;
        Ok(Self { root, db: Mutex::new(db), worlds: Mutex::new(()) })
    }
    pub fn token(&self) -> Result<String> {
        let path = self.root.join("auth.token");
        if path.exists() { return Ok(fs::read_to_string(path)?.trim().to_owned()); }
        let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        private_write(&path, token.as_bytes())?;
        Ok(token)
    }
    pub fn worlds(&self) -> Result<Vec<World>> {
        let mut worlds: Vec<World> = Vec::new();
        for entry in fs::read_dir(self.root.join("worlds"))? {
            let path = entry?.path().join("world.json");
            if path.is_file() { worlds.push(serde_json::from_slice(&fs::read(&path)?).with_context(|| format!("Invalid world file: {}", path.display()))?); }
        }
        worlds.sort_by(|a,b| a.name.cmp(&b.name));
        Ok(worlds)
    }
    pub fn world(&self, id: &str) -> Result<World> {
        self.worlds()?.into_iter().find(|w| w.id == id).context("World not found")
    }
    pub fn create_world(&self, name: &str, session: &str) -> Result<World> {
        let _guard = self.worlds.lock().unwrap();
        anyhow::ensure!(!name.trim().is_empty() && name.len() <= 100, "World name must be 1–100 characters");
        anyhow::ensure!(!session.is_empty() && session.len() <= 100 && !session.starts_with('-') && session.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)), "Invalid session name");
        anyhow::ensure!(!self.worlds()?.iter().any(|w| w.session == session), "This session already has a world");
        let world = World { id: Uuid::new_v4().to_string(), name: name.trim().into(), session: session.into(), dnd: false, rooms:Vec::new() };
        fs::create_dir_all(self.root.join("worlds").join(&world.id))?;
        self.save_world(&world)?;
        Ok(world)
    }
    fn save_world(&self, world: &World) -> Result<()> {
        let path = self.root.join("worlds").join(&world.id).join("world.json");
        private_write(&path, &serde_json::to_vec_pretty(world)?)
    }
    pub fn dnd(&self, id: &str, enabled: bool) -> Result<World> {
        let _guard = self.worlds.lock().unwrap();
        let mut world = self.world(id)?;
        world.dnd = enabled;
        self.save_world(&world)?;
        Ok(world)
    }
    pub fn reconcile_rooms(&self,id:&str,workspace_ids:&[String])->Result<World>{
        let _guard=self.worlds.lock().unwrap();let mut world=self.world(id)?;let mut changed=false;
        for workspace_id in workspace_ids {
            anyhow::ensure!(!workspace_id.is_empty()&&workspace_id.len()<=100,"Invalid Herdr workspace ID");
            if !world.rooms.iter().any(|room|room.workspace_id==*workspace_id){world.rooms.push(RoomProfile{workspace_id:workspace_id.clone(),goal:String::new()});changed=true}
        }
        if changed{self.save_world(&world)?}
        Ok(world)
    }
    pub fn room_goal(&self,id:&str,workspace_id:&str,goal:&str)->Result<World>{
        let _guard=self.worlds.lock().unwrap();let mut world=self.world(id)?;
        let goal=goal.trim();
        anyhow::ensure!(goal.len()<=240&&!goal.contains(['\n','\r']),"Room goal must be one line of at most 240 characters");
        let room=world.rooms.iter_mut().find(|room|room.workspace_id==workspace_id).context("Room is not registered in this world")?;
        room.goal=goal.into();self.save_world(&world)?;Ok(world)
    }
    fn observation_path(&self,id:&str)->Result<PathBuf>{self.world(id)?;Ok(self.root.join("worlds").join(id).join("observation.json"))}
    pub fn last_observation(&self,id:&str)->Result<Option<Observation>>{
        let path=self.observation_path(id)?;
        if !path.is_file(){return Ok(None)}
        Ok(Some(serde_json::from_slice(&fs::read(path)?)?))
    }
    pub fn save_observation(&self,id:&str,snapshot:&Value)->Result<Observation>{
        let path=self.observation_path(id)?;
        let now=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis();
        if let Ok(Some(previous))=self.last_observation(id) {
            if previous.snapshot==*snapshot&&now.saturating_sub(previous.observed_at)<30_000{return Ok(previous)}
        }
        let observation=Observation{observed_at:now,snapshot:snapshot.clone()};
        private_write(&path,&serde_json::to_vec(&observation)?)?;
        Ok(observation)
    }
    pub fn observe(&self, world: &str, agents: &[Value]) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        for agent in agents {
            let Some(terminal) = agent["terminal_id"].as_str() else { continue };
            let status = agent["agent_status"].as_str().unwrap_or("unknown");
            let previous: Option<String> = tx.query_row("SELECT status FROM observed WHERE world=? AND terminal=?", params![world,terminal], |r| r.get(0)).ok();
            if previous.as_deref() != Some(status) && ["done", "blocked"].contains(&status) {
                let name = agent["name"].as_str().or(agent["title"].as_str()).or(agent["agent"].as_str()).unwrap_or("Agent");
                let title = format!("{} · {}", name, if status == "blocked" { "needs your attention" } else { "turn finished" });
                let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as i64;
                tx.execute("INSERT INTO attention(id,world,terminal,pane,title,kind,created) VALUES(?,?,?,?,?,?,?)", params![Uuid::new_v4().to_string(),world,terminal,agent["pane_id"].as_str().unwrap_or(""),title,status,now])?;
            }
            tx.execute("INSERT INTO observed(world,terminal,status) VALUES(?,?,?) ON CONFLICT(world,terminal) DO UPDATE SET status=excluded.status", params![world,terminal,status])?;
        }
        tx.commit()?;
        Ok(())
    }
    pub fn attention(&self, world: &str) -> Result<Vec<Value>> {
        let db = self.db.lock().unwrap();
        let mut statement = db.prepare("SELECT id,terminal,pane,title,kind,state,created FROM attention WHERE world=? AND state!='resolved' ORDER BY CASE kind WHEN 'blocked' THEN 0 ELSE 1 END,created")?;
        let rows = statement.query_map([world], |r| Ok(json!({"id":r.get::<_,String>(0)?,"terminal":r.get::<_,String>(1)?,"pane":r.get::<_,String>(2)?,"title":r.get::<_,String>(3)?,"kind":r.get::<_,String>(4)?,"state":r.get::<_,String>(5)?,"created":r.get::<_,i64>(6)?})))?;
        Ok(rows.collect::<Result<Vec<_>,_>>()?)
    }
    pub fn attention_state(&self, world: &str, id: &str, state: &str) -> Result<()> {
        anyhow::ensure!(["pending","dismissed","resolved"].contains(&state), "Invalid attention state");
        let changed = self.db.lock().unwrap().execute("UPDATE attention SET state=? WHERE id=? AND world=?", params![state,id,world])?;
        anyhow::ensure!(changed == 1, "Attention item not found");
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn attention_survives_dismissal_and_reopen() {
        let temp = tempfile::tempdir().unwrap();
        let id;
        { let store=Store::open(temp.path().into()).unwrap(); let w=store.create_world("Studio","test").unwrap(); id=w.id;
          let agents=vec![json!({"terminal_id":"term1","pane_id":"w1:p1","agent_status":"blocked","agent":"codex"})];
          store.observe(&id,&agents).unwrap(); store.observe(&id,&agents).unwrap();
          let items=store.attention(&id).unwrap(); assert_eq!(items.len(),1);
          store.attention_state(&id,items[0]["id"].as_str().unwrap(),"dismissed").unwrap(); }
        let store=Store::open(temp.path().into()).unwrap();
        assert_eq!(store.attention(&id).unwrap()[0]["state"],"dismissed");
    }
    #[test] fn worlds_validate_and_do_not_duplicate_sessions() {
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();
        assert!(store.create_world("Test","../personal").is_err());
        store.create_world("Test","lab").unwrap();assert!(store.create_world("Other","lab").is_err());
    }
    #[test] fn rooms_keep_identity_and_goal_when_snapshot_order_changes(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        store.reconcile_rooms(&world.id,&["w2".into(),"w1".into()]).unwrap();
        store.room_goal(&world.id,"w2","Ship the office").unwrap();
        let reordered=store.reconcile_rooms(&world.id,&["w1".into(),"w2".into(),"w3".into()]).unwrap();
        assert_eq!(reordered.rooms.iter().map(|room|room.workspace_id.as_str()).collect::<Vec<_>>(),vec!["w2","w1","w3"]);
        assert_eq!(reordered.rooms[0].goal,"Ship the office");
        drop(store);
        assert_eq!(Store::open(temp.path().into()).unwrap().world(&world.id).unwrap().rooms[0].goal,"Ship the office");
    }
    #[test] fn last_observation_survives_service_restart(){
        let temp=tempfile::tempdir().unwrap();let id;let first;
        {let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();id=world.id;
         first=store.save_observation(&id,&json!({"panes":[{"pane_id":"w1:p1"}]})).unwrap();
         assert_eq!(store.save_observation(&id,&first.snapshot).unwrap().observed_at,first.observed_at);}
        let store=Store::open(temp.path().into()).unwrap();
        let restored=store.last_observation(&id).unwrap().unwrap();
        assert_eq!(restored.snapshot,first.snapshot);
    }
}
