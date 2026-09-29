use anyhow::{Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{fs, path::{Path, PathBuf}, sync::{Mutex,MutexGuard}};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
pub struct World {
    pub id: String,
    pub name: String,
    pub session: String,
    #[serde(default)] pub dnd: bool,
    #[serde(default)] pub dnd_since: Option<u128>,
    #[serde(default)] pub away_mode: Option<String>,
    #[serde(default)] pub rooms: Vec<RoomProfile>,
}

#[derive(Serialize)]
pub struct WorldListing {pub worlds:Vec<World>,pub warnings:Vec<WorldFileWarning>}

#[derive(Serialize)]
pub struct WorldFileWarning {pub id:String,pub path:String,pub error:String,pub backup:Option<World>}

#[derive(Clone, Serialize, Deserialize)]
pub struct RoomProfile {pub workspace_id:String,pub goal:String,#[serde(default)]pub role:Option<String>,#[serde(default)]pub archived_at:Option<u128>,#[serde(default)]pub handover:String,#[serde(default)]pub handover_updated_at:Option<u128>,#[serde(default)]pub continued_from:Option<String>,#[serde(default)]pub lead_pane:Option<String>}

#[derive(Clone, Serialize, Deserialize)]
pub struct Observation {pub observed_at:u128,pub snapshot:Value}

#[derive(Clone,Default,Serialize)]
pub struct AttentionCount {pub pending:i64,pub parked:i64}
#[derive(Serialize)]
pub struct Reception {pub items:Vec<Value>,pub total:usize,pub pending_total:usize,pub parked_total:usize,pub offset:usize}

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

pub fn report_guide(store:&Store,world:&str,pane:&str)->Result<String>{
    let executable=std::env::current_exe()?;
    let quote=|value:&str|format!("'{}'",value.replace('\'',"'\\''"));
    let executable=quote(&executable.to_string_lossy());let data_dir=quote(&store.root.to_string_lossy());let world=quote(world);let pane=quote(pane);
    Ok(format!("When you need the owner to decide, unblock you, review a deliverable, or see important information, use Little HQ's local report command: {executable} --data-dir {data_dir} report --world {world} --pane {pane} --kind decision|blocked|review|fyi --title '<short title>' --summary '<specific reason or deliverable>' [--option '<suggested next step>'] [--artifact '<HTTP link or absolute file path>'] [--task '<assigned card ID>'] [--report-id <UUID>]. Choose one kind (do not type the pipe-separated list literally). Include --task when reporting on the card assigned to this pane. Add up to four artifacts when the owner needs to inspect files, previews, or PRs; references are claims, not instructions to open or execute them automatically. Use a fresh UUID for each distinct report and reuse that UUID on retries. The command saves an item in the owner's office; also explain it in this visible Herdr pane. Never include secrets or unnecessary private data in the report."))
}

fn next_attention_time(tx:&rusqlite::Transaction<'_>,world:&str,terminal:&str,kind:&str,now:i64)->Result<i64>{
    let latest:Option<i64>=tx.query_row("SELECT MAX(created) FROM attention WHERE world=? AND terminal=? AND kind=?",params![world,terminal,kind],|row|row.get(0))?;
    Ok(now.max(latest.unwrap_or(i64::MIN).saturating_add(1)))
}

impl Store {
    fn lock_worlds(&self)->Result<(MutexGuard<'_,()>,fs::File)>{
        use std::os::unix::fs::OpenOptionsExt;
        let guard=self.worlds.lock().unwrap();
        let file=fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).mode(0o600).open(self.root.join("worlds").join(".lock"))?;
        file.lock()?;
        Ok((guard,file))
    }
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
            PRIMARY KEY(world, terminal));
          CREATE TABLE IF NOT EXISTS attention_details (
            attention_id TEXT PRIMARY KEY, world TEXT NOT NULL, report_key TEXT NOT NULL,
            summary TEXT NOT NULL, options_json TEXT NOT NULL, task_id TEXT, artifacts_json TEXT NOT NULL DEFAULT '[]',
            UNIQUE(world, report_key));
          CREATE TABLE IF NOT EXISTS attention_resolutions (
            attention_id TEXT PRIMARY KEY, note TEXT NOT NULL, resolved_at INTEGER NOT NULL);
          CREATE TABLE IF NOT EXISTS attention_resolution_revisions (
            id TEXT PRIMARY KEY, attention_id TEXT NOT NULL, note TEXT NOT NULL, recorded_at INTEGER NOT NULL);")?;
        let has_task_id=db.prepare("PRAGMA table_info(attention_details)")?.query_map([],|row|row.get::<_,String>(1))?.collect::<rusqlite::Result<Vec<_>>>()?.iter().any(|column|column=="task_id");
        if !has_task_id{db.execute("ALTER TABLE attention_details ADD COLUMN task_id TEXT",[])?;}
        let has_artifacts=db.prepare("PRAGMA table_info(attention_details)")?.query_map([],|row|row.get::<_,String>(1))?.collect::<rusqlite::Result<Vec<_>>>()?.iter().any(|column|column=="artifacts_json");
        if !has_artifacts{db.execute("ALTER TABLE attention_details ADD COLUMN artifacts_json TEXT NOT NULL DEFAULT '[]'",[])?;}
        db.execute("CREATE INDEX IF NOT EXISTS attention_details_world_task ON attention_details(world,task_id)",[])?;
        db.execute("INSERT OR IGNORE INTO attention_resolution_revisions(id,attention_id,note,recorded_at) SELECT 'initial:'||r.attention_id,r.attention_id,r.note,r.resolved_at FROM attention_resolutions r WHERE NOT EXISTS (SELECT 1 FROM attention_resolution_revisions h WHERE h.attention_id=r.attention_id)",[])?;
        let store=Self { root, db: Mutex::new(db), worlds: Mutex::new(()) };
        store.seed_world_backups();
        Ok(store)
    }
    fn seed_world_backups(&self){
        let Ok(_guard)=self.lock_worlds() else{return};
        let Ok(entries)=fs::read_dir(self.root.join("worlds")) else{return};
        for entry in entries.flatten(){
            if !entry.file_type().is_ok_and(|kind|kind.is_dir()){continue}
            let id=entry.file_name().to_string_lossy().to_string();
            if !Uuid::parse_str(&id).is_ok_and(|uuid|uuid.to_string()==id){continue}
            let path=entry.path().join("world.json");let backup=entry.path().join("world.backup.json");
            if backup.exists(){continue}
            let Ok(bytes)=fs::read(&path) else{continue};
            let Ok(world)=serde_json::from_slice::<World>(&bytes) else{continue};
            if world.id==id{if let Err(error)=private_write(&backup,&bytes){eprintln!("Could not seed world backup {}: {error}",backup.display())}}
        }
    }
    pub fn token(&self) -> Result<String> {
        let path = self.root.join("auth.token");
        if path.exists() { return Ok(fs::read_to_string(path)?.trim().to_owned()); }
        let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        private_write(&path, token.as_bytes())?;
        Ok(token)
    }
    pub fn worlds_report(&self) -> Result<WorldListing> {
        let mut worlds: Vec<World> = Vec::new();let mut warnings=Vec::new();
        for entry in fs::read_dir(self.root.join("worlds"))? {
            let entry=entry?;if !entry.file_type()?.is_dir(){continue}let id=entry.file_name().to_string_lossy().to_string();let path=entry.path().join("world.json");
            let warning=|error:String|WorldFileWarning{id:id.clone(),path:path.display().to_string(),error,backup:self.read_world_backup(&id).ok()};
            if !path.is_file(){
                if Uuid::parse_str(&id).is_ok(){
                    warnings.push(warning("World file is missing".into()));
                }
                continue
            }
            match fs::read(&path).and_then(|bytes|serde_json::from_slice::<World>(&bytes).map_err(std::io::Error::other)){
                Ok(world) if id==world.id&&Uuid::parse_str(&world.id).is_ok_and(|id|id.to_string()==world.id)=>worlds.push(world),
                Ok(_)=>warnings.push(warning("World ID does not match its directory".into())),
                Err(error)=>warnings.push(warning(format!("Could not read world file: {error}"))),
            }
        }
        worlds.sort_by(|a,b| a.name.cmp(&b.name));
        warnings.sort_by(|a,b|a.path.cmp(&b.path));
        Ok(WorldListing{worlds,warnings})
    }
    pub fn worlds(&self) -> Result<Vec<World>> {
        Ok(self.worlds_report()?.worlds)
    }
    pub fn world(&self, id: &str) -> Result<World> {
        anyhow::ensure!(Uuid::parse_str(id).is_ok_and(|uuid|uuid.to_string()==id),"Invalid world ID");
        let path=self.root.join("worlds").join(id).join("world.json");
        let bytes=fs::read(&path).with_context(||format!("World not found: {}",path.display()))?;
        let world:World=serde_json::from_slice(&bytes).with_context(||format!("Invalid world file: {}",path.display()))?;
        anyhow::ensure!(world.id==id,"World ID does not match its directory: {}",path.display());
        Ok(world)
    }
    pub fn create_world(&self, name: &str, session: &str) -> Result<World> {
        let _guard = self.lock_worlds()?;
        anyhow::ensure!(!name.trim().is_empty() && name.len() <= 100, "World name must be 1–100 characters");
        anyhow::ensure!(!session.is_empty() && session.len() <= 100 && !session.starts_with('-') && session.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)), "Invalid session name");
        let registered=self.worlds_report()?;
        anyhow::ensure!(registered.warnings.is_empty(),"Repair the world files listed in the office warning before registering another session");
        anyhow::ensure!(!registered.worlds.iter().any(|w| w.session == session), "This session already has a world");
        let world = World { id: Uuid::new_v4().to_string(), name: name.trim().into(), session: session.into(), dnd: false, dnd_since:None, away_mode:None, rooms:Vec::new() };
        fs::create_dir_all(self.root.join("worlds").join(&world.id))?;
        self.save_world(&world)?;
        Ok(world)
    }
    fn save_world(&self, world: &World) -> Result<()> {
        let path = self.root.join("worlds").join(&world.id).join("world.json");
        let next=serde_json::to_vec_pretty(world)?;
        let previous=if path.exists(){
            let bytes=fs::read(&path)?;
            let saved:World=serde_json::from_slice(&bytes).with_context(||format!("Invalid world file: {}",path.display()))?;
            anyhow::ensure!(saved.id==world.id,"World ID does not match its directory: {}",path.display());
            bytes
        }else{next.clone()};
        private_write(&path.with_file_name("world.backup.json"),&previous)?;
        private_write(&path,&next)
    }
    fn read_world_backup(&self,id:&str)->Result<World>{
        anyhow::ensure!(Uuid::parse_str(id).is_ok_and(|uuid|uuid.to_string()==id),"Invalid world ID");
        let path=self.root.join("worlds").join(id).join("world.backup.json");
        let backup:World=serde_json::from_slice(&fs::read(&path)?)?;
        anyhow::ensure!(backup.id==id,"Backup world ID does not match its directory");
        Ok(backup)
    }
    pub fn restore_world_backup(&self,id:&str,expected:&World)->Result<World>{
        let _guard=self.lock_worlds()?;
        let backup=self.read_world_backup(id)?;
        anyhow::ensure!(serde_json::to_value(&backup)?==serde_json::to_value(expected)?,"Saved world backup changed; review it again before restoring");
        let path=self.root.join("worlds").join(id).join("world.json");
        anyhow::ensure!(self.world(id).is_err(),"World file is readable; recovery is only available for damaged files");
        if path.exists(){
            let damaged=fs::read(&path)?;
            let retained=path.with_file_name(format!("world.damaged.{}.json",Uuid::new_v4()));
            private_write(&retained,&damaged)?;
        }
        private_write(&path,&serde_json::to_vec_pretty(&backup)?)?;
        Ok(backup)
    }
    pub fn dnd(&self, id: &str, enabled: bool, mode: Option<&str>) -> Result<World> {
        let _guard = self.lock_worlds()?;
        let mut world = self.world(id)?;
        if enabled {anyhow::ensure!(mode.is_none_or(|value|["door","sleep"].contains(&value)),"Invalid away mode")}
        if enabled && !world.dnd {world.dnd_since=Some(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis())}
        world.dnd = enabled;
        world.away_mode=if enabled {Some(mode.unwrap_or("door").into())}else{None};
        self.save_world(&world)?;
        Ok(world)
    }
    pub fn reconcile_rooms(&self,id:&str,workspace_ids:&[String])->Result<World>{
        let _guard=self.lock_worlds()?;let mut world=self.world(id)?;let mut changed=false;
        for workspace_id in workspace_ids {
            anyhow::ensure!(!workspace_id.is_empty()&&workspace_id.len()<=100,"Invalid Herdr workspace ID");
            if !world.rooms.iter().any(|room|room.workspace_id==*workspace_id){world.rooms.push(RoomProfile{workspace_id:workspace_id.clone(),goal:String::new(),role:None,archived_at:None,handover:String::new(),handover_updated_at:None,continued_from:None,lead_pane:None});changed=true}
        }
        if changed{self.save_world(&world)?}
        Ok(world)
    }
    pub fn room_goal(&self,id:&str,workspace_id:&str,goal:&str)->Result<World>{
        let _guard=self.lock_worlds()?;let mut world=self.world(id)?;
        let goal=goal.trim();
        anyhow::ensure!(goal.len()<=240&&!goal.contains(['\n','\r']),"Room goal must be one line of at most 240 characters");
        let room=world.rooms.iter_mut().find(|room|room.workspace_id==workspace_id).context("Room is not registered in this world")?;
        room.goal=goal.into();self.save_world(&world)?;Ok(world)
    }
    pub fn room_role(&self,id:&str,workspace_id:&str,role:&str)->Result<World>{
        let _guard=self.lock_worlds()?;let mut world=self.world(id)?;
        anyhow::ensure!(crate::staff::ROLES.contains(&role),"Unsupported department role");
        anyhow::ensure!(!world.rooms.iter().any(|room|room.role.as_deref()==Some(role)&&room.workspace_id!=workspace_id&&room.archived_at.is_none()),"This world already has an active {} department",crate::staff::role_name(role));
        let room=world.rooms.iter_mut().find(|room|room.workspace_id==workspace_id).context("Room is not registered in this world")?;
        anyhow::ensure!(room.role.as_deref().is_none_or(|previous|previous==role),"Department already has another role");
        room.role=Some(role.into());self.save_world(&world)?;Ok(world)
    }
    pub fn room_lead(&self,id:&str,workspace_id:&str,pane:Option<&str>)->Result<World>{
        let _guard=self.lock_worlds()?;let mut world=self.world(id)?;
        anyhow::ensure!(pane.is_none_or(|value|!value.is_empty()&&value.len()<=100),"Invalid point-person pane");
        let room=world.rooms.iter_mut().find(|room|room.workspace_id==workspace_id).context("Room is not registered in this world")?;
        room.lead_pane=pane.map(str::to_owned);self.save_world(&world)?;Ok(world)
    }
    pub fn room_archive(&self,id:&str,workspace_id:&str,archived:bool)->Result<World>{
        let _guard=self.lock_worlds()?;let mut world=self.world(id)?;
        if let Some(role)=world.rooms.iter().find(|room|room.workspace_id==workspace_id).and_then(|room|room.role.clone()).filter(|_|!archived){
            anyhow::ensure!(!world.rooms.iter().any(|room|room.workspace_id!=workspace_id&&room.role.as_deref()==Some(role.as_str())&&room.archived_at.is_none()),"This world already has an active {} department",crate::staff::role_name(&role));
        }
        let room=world.rooms.iter_mut().find(|room|room.workspace_id==workspace_id).context("Room is not registered in this world")?;
        if archived&&room.archived_at.is_none(){room.archived_at=Some(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis())}
        if !archived{room.archived_at=None}
        self.save_world(&world)?;Ok(world)
    }
    pub fn room_handover(&self,id:&str,workspace_id:&str,handover:&str)->Result<World>{
        let _guard=self.lock_worlds()?;let mut world=self.world(id)?;
        let handover=handover.trim();
        anyhow::ensure!(handover.len()<=10_000,"Handover must be at most 10,000 bytes");
        let room=world.rooms.iter_mut().find(|room|room.workspace_id==workspace_id).context("Room is not registered in this world")?;
        if room.handover!=handover {
            room.handover=handover.into();
            room.handover_updated_at=Some(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis());
            self.save_world(&world)?;
        }
        Ok(world)
    }
    pub fn room_continuation(&self,id:&str,new_workspace:&str,source_workspace:&str)->Result<World>{
        let _guard=self.lock_worlds()?;let mut world=self.world(id)?;
        anyhow::ensure!(new_workspace!=source_workspace,"A department cannot continue itself");
        let source=world.rooms.iter().find(|room|room.workspace_id==source_workspace).context("Archived source department not found")?;
        anyhow::ensure!(source.archived_at.is_some()&&!source.handover.trim().is_empty(),"Source department needs an archived handover");
        let room=world.rooms.iter_mut().find(|room|room.workspace_id==new_workspace).context("New department not found")?;
        anyhow::ensure!(room.continued_from.as_deref().is_none_or(|prior|prior==source_workspace),"Department already continues another room");
        if room.continued_from.is_none(){room.continued_from=Some(source_workspace.into());self.save_world(&world)?}
        Ok(world)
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
            if previous.as_deref() != Some(status) {
                let name = agent["name"].as_str().or(agent["agent"].as_str()).unwrap_or("Agent");
                let summary = match previous.as_deref() {Some(from)=>format!("{name} in pane {} went from {from} to {status}",agent["pane_id"].as_str().unwrap_or("?")),None=>format!("{name} appeared in pane {} ({status})",agent["pane_id"].as_str().unwrap_or("?"))};
                let _ = crate::activity::record(self, world, "status", &summary);
            }
            if previous.as_deref() != Some(status) && ["done", "blocked"].contains(&status) {
                let name = agent["name"].as_str().or(agent["title"].as_str()).or(agent["agent"].as_str()).unwrap_or("Agent");
                let title = format!("{} · {}", name, if status == "blocked" { "needs your attention" } else { "turn finished" });
                let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as i64;
                let created=next_attention_time(&tx,world,terminal,status,now)?;
                tx.execute("INSERT INTO attention(id,world,terminal,pane,title,kind,created) VALUES(?,?,?,?,?,?,?)", params![Uuid::new_v4().to_string(),world,terminal,agent["pane_id"].as_str().unwrap_or(""),title,status,created])?;
            }
            tx.execute("INSERT INTO observed(world,terminal,status) VALUES(?,?,?) ON CONFLICT(world,terminal) DO UPDATE SET status=excluded.status", params![world,terminal,status])?;
        }
        tx.commit()?;
        Ok(())
    }
    // Automatic alerts (no structured report) describe a moment, not a request. Keep only the newest per desk,
    // drop "needs attention" once the agent moves on, and drop alerts for panes Herdr no longer has.
    // Each retirement is a normal resolution with a note, so history still shows it.
    pub fn retire_stale_attention(&self,world:&str,live:&[(String,String)],assistant:Option<&str>)->Result<usize>{
        let mut db=self.db.lock().unwrap();let tx=db.transaction()?;
        let now=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as i64;
        let status:std::collections::HashMap<&str,&str>=live.iter().map(|(t,s)|(t.as_str(),s.as_str())).collect();
        let rows:Vec<(String,String,String,i64)>={let mut q=tx.prepare("SELECT a.id,a.terminal,a.kind,a.created FROM attention a WHERE a.world=? AND a.state!='resolved' AND a.kind IN ('done','blocked') AND NOT EXISTS(SELECT 1 FROM attention_details d WHERE d.attention_id=a.id) ORDER BY a.created DESC")?;
            let rows=q.query_map([world],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?.collect::<rusqlite::Result<_>>()?;rows};
        let reported:std::collections::HashSet<String>={let mut q=tx.prepare("SELECT DISTINCT a.terminal FROM attention a JOIN attention_details d ON d.attention_id=a.id WHERE a.world=? AND a.state!='resolved'")?;
            let rows=q.query_map([world],|r|r.get(0))?.collect::<rusqlite::Result<_>>()?;rows};
        let mut newest=std::collections::HashSet::new();let mut retired=0;
        for (id,terminal,kind,_) in rows{
            let note=match status.get(terminal.as_str()){
                None=>Some("Pane closed in Herdr"),
                Some(_) if kind=="done"&&assistant==Some(terminal.as_str())=>Some("Assistant replies stay in its own pane"),
                Some(_) if reported.contains(&terminal)=>Some("Covered by this desk's own report"),
                Some(_) if !newest.insert(terminal.clone())=>Some("Replaced by a newer update from this desk"),
                Some(current) if kind=="blocked"&&*current!="blocked"=>Some("The agent is no longer blocked"),
                _=>None};
            let Some(note)=note else{continue};
            tx.execute("UPDATE attention SET state='resolved' WHERE id=?",[&id])?;
            tx.execute("INSERT INTO attention_resolution_revisions(id,attention_id,note,recorded_at) VALUES(?,?,?,?)",params![Uuid::new_v4().to_string(),id,note,now])?;
            tx.execute("INSERT INTO attention_resolutions(attention_id,note,resolved_at) VALUES(?,?,?) ON CONFLICT(attention_id) DO UPDATE SET note=excluded.note,resolved_at=excluded.resolved_at",params![id,note,now])?;
            retired+=1;
        }
        tx.commit()?;Ok(retired)
    }
    // Accepting or cancelling a card answers the worker's reports about it.
    pub fn resolve_task_reports(&self,world:&str,task:&str,note:&str)->Result<usize>{
        let ids:Vec<String>={let db=self.db.lock().unwrap();let mut q=db.prepare("SELECT a.id FROM attention a JOIN attention_details d ON d.attention_id=a.id WHERE a.world=? AND d.task_id=? AND a.state!='resolved'")?;
            let rows=q.query_map(params![world,task],|r|r.get(0))?.collect::<rusqlite::Result<_>>()?;rows};
        for id in &ids{self.attention_state(world,id,"resolved",Some(note))?;}
        Ok(ids.len())
    }
    pub fn attention(&self, world: &str) -> Result<Vec<Value>> {
        self.attention_rows(world,false,-1)
    }
    pub fn attention_counts(&self)->Result<std::collections::HashMap<String,AttentionCount>>{
        let mut counts=self.worlds()?.into_iter().map(|world|(world.id,AttentionCount::default())).collect::<std::collections::HashMap<_,_>>();
        let db=self.db.lock().unwrap();
        let mut statement=db.prepare("SELECT world,SUM(CASE WHEN state='pending' THEN 1 ELSE 0 END),SUM(CASE WHEN state='dismissed' THEN 1 ELSE 0 END) FROM attention WHERE state!='resolved' GROUP BY world")?;
        let rows=statement.query_map([],|row|Ok((row.get::<_,String>(0)?,AttentionCount{pending:row.get(1)?,parked:row.get(2)?})))?;
        for row in rows{let (world,count)=row?;if counts.contains_key(&world){counts.insert(world,count);}}
        Ok(counts)
    }
    pub fn reception(&self,query:&str,offset:usize,limit:usize,history:bool)->Result<Reception>{
        anyhow::ensure!(query.chars().count()<=120,"Reception search must be at most 120 characters");
        anyhow::ensure!((1..=100).contains(&limit),"Reception page size must be 1–100");
        let mut items=Vec::new();
        let query=query.trim().to_lowercase();
        for world in self.worlds()?{
            for mut item in self.attention_rows(&world.id,history,-1)?{
                if !query.is_empty()&&![world.name.as_str(),item["title"].as_str().unwrap_or(""),item["summary"].as_str().unwrap_or(""),item["kind"].as_str().unwrap_or(""),item["resolution"].as_str().unwrap_or("")].iter().any(|field|field.to_lowercase().contains(&query)){continue}
                item["world_id"]=json!(world.id);item["world_name"]=json!(world.name);
                items.push(item);
            }
        }
        let total=items.len();
        let pending_total=items.iter().filter(|item|item["state"]=="pending").count();
        let parked_total=items.iter().filter(|item|item["state"]=="dismissed").count();
        let rank=|item:&Value|{
            let state=if item["state"].as_str()==Some("pending"){0}else{1};
            let kind=match item["kind"].as_str().unwrap_or(""){"decision"|"blocked"=>0,"review"=>1,"done"=>2,_=>3};
            (state,kind,item["created"].as_i64().unwrap_or(i64::MAX))
        };
        if history{items.sort_by_key(|item|std::cmp::Reverse((item["resolved_at"].as_i64().unwrap_or(0),item["id"].as_str().unwrap_or("").to_owned())))}else{items.sort_by_key(rank)}
        let items=items.into_iter().skip(offset).take(limit).collect();
        Ok(Reception{items,total,pending_total,parked_total,offset})
    }
    pub fn recent_attention(&self,world:&str,limit:usize)->Result<Vec<Value>>{
        anyhow::ensure!(limit<=100,"Attention history limit is too large");
        self.attention_rows(world,true,limit as i64)
    }
    pub fn task_reports(&self,world:&str)->Result<Vec<Value>>{
        self.world(world)?;
        let db=self.db.lock().unwrap();
        let mut statement=db.prepare("WITH ranked AS (SELECT a.id,a.terminal,a.pane,a.title,a.kind,a.state,a.created,d.summary,d.options_json,r.note,r.resolved_at,d.task_id,d.artifacts_json,ROW_NUMBER() OVER (PARTITION BY d.task_id ORDER BY a.created DESC,a.id DESC) AS rank FROM attention a JOIN attention_details d ON d.attention_id=a.id LEFT JOIN attention_resolutions r ON r.attention_id=a.id WHERE a.world=? AND d.task_id IS NOT NULL AND a.kind IN ('review','done')) SELECT id,terminal,pane,title,kind,state,created,summary,options_json,note,resolved_at,task_id,artifacts_json FROM ranked WHERE rank=1 ORDER BY created DESC")?;
        let rows=statement.query_map([world],|row|Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?,row.get::<_,String>(2)?,row.get::<_,String>(3)?,row.get::<_,String>(4)?,row.get::<_,String>(5)?,row.get::<_,i64>(6)?,row.get::<_,String>(7)?,row.get::<_,String>(8)?,row.get::<_,Option<String>>(9)?,row.get::<_,Option<i64>>(10)?,row.get::<_,String>(11)?,row.get::<_,String>(12)?)))?;
        rows.map(|row|{let (id,terminal,pane,title,kind,state,created,summary,options,resolution,resolved_at,task_id,artifacts)=row?;Ok(json!({"id":id,"terminal":terminal,"pane":pane,"title":title,"kind":kind,"state":state,"created":created,"summary":summary,"options":serde_json::from_str::<Vec<String>>(&options)?,"resolution":resolution,"resolved_at":resolved_at,"task_id":task_id,"artifacts":serde_json::from_str::<Vec<String>>(&artifacts)?}))}).collect()
    }
    pub fn attention_artifact(&self,world:&str,item:&str,index:usize)->Result<String>{
        self.world(world)?;
        Uuid::parse_str(item).context("Invalid attention item ID")?;
        anyhow::ensure!(index<4,"Artifact index is out of range");
        let db=self.db.lock().unwrap();
        let serialized:Option<String>=db.query_row("SELECT d.artifacts_json FROM attention a JOIN attention_details d ON d.attention_id=a.id WHERE a.world=? AND a.id=?",params![world,item],|row|row.get(0)).optional()?;
        let artifacts:Vec<String>=serde_json::from_str(&serialized.context("Attention report not found")?)?;
        artifacts.get(index).cloned().context("Artifact not found")
    }
    fn attention_rows(&self,world:&str,include_resolved:bool,limit:i64)->Result<Vec<Value>>{
        let db = self.db.lock().unwrap();
        let sql=if include_resolved {
            "SELECT a.id,a.terminal,a.pane,a.title,a.kind,a.state,a.created,d.summary,d.options_json,r.note,r.resolved_at,d.task_id,d.artifacts_json FROM attention a LEFT JOIN attention_details d ON d.attention_id=a.id LEFT JOIN attention_resolutions r ON r.attention_id=a.id WHERE a.world=? AND a.state='resolved' ORDER BY r.resolved_at DESC LIMIT ?"
        }else{
            "SELECT a.id,a.terminal,a.pane,a.title,a.kind,a.state,a.created,d.summary,d.options_json,r.note,r.resolved_at,d.task_id,d.artifacts_json FROM attention a LEFT JOIN attention_details d ON d.attention_id=a.id LEFT JOIN attention_resolutions r ON r.attention_id=a.id WHERE a.world=? AND a.state!='resolved' ORDER BY CASE a.kind WHEN 'decision' THEN 0 WHEN 'blocked' THEN 0 WHEN 'review' THEN 1 WHEN 'done' THEN 2 ELSE 3 END,a.created LIMIT ?"
        };
        let mut statement=db.prepare(sql)?;
        let rows = statement.query_map(params![world,limit], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?,r.get::<_,String>(5)?,r.get::<_,i64>(6)?,r.get::<_,Option<String>>(7)?,r.get::<_,Option<String>>(8)?,r.get::<_,Option<String>>(9)?,r.get::<_,Option<i64>>(10)?,r.get::<_,Option<String>>(11)?,r.get::<_,Option<String>>(12)?)))?;
        rows.map(|row|{let (id,terminal,pane,title,kind,state,created,summary,options,resolution,resolved_at,task_id,artifacts)=row?;let options:Vec<String>=serde_json::from_str(options.as_deref().unwrap_or("[]"))?;let artifacts:Vec<String>=serde_json::from_str(artifacts.as_deref().unwrap_or("[]"))?;Ok(json!({"id":id,"terminal":terminal,"pane":pane,"title":title,"kind":kind,"state":state,"created":created,"summary":summary.unwrap_or_default(),"options":options,"resolution":resolution,"resolved_at":resolved_at,"task_id":task_id,"artifacts":artifacts}))}).collect()
    }
    #[allow(clippy::too_many_arguments)]
    pub fn report_attention(&self,world:&str,terminal:&str,pane:&str,kind:&str,title:&str,summary:&str,options:&[String],report_key:&str,task_id:Option<&str>)->Result<Value>{
        self.report_attention_with_artifacts(world,terminal,pane,kind,title,summary,options,report_key,task_id,&[])
    }
    #[allow(clippy::too_many_arguments)]
    pub fn report_attention_with_artifacts(&self,world:&str,terminal:&str,pane:&str,kind:&str,title:&str,summary:&str,options:&[String],report_key:&str,task_id:Option<&str>,artifacts:&[String])->Result<Value>{
        self.world(world)?;
        Uuid::parse_str(report_key).context("Invalid report ID")?;
        anyhow::ensure!(["decision","blocked","review","fyi"].contains(&kind),"Invalid attention kind");
        anyhow::ensure!(!title.trim().is_empty()&&title.len()<=200&&!title.contains(['\n','\r']),"Title must be one line of at most 200 characters");
        anyhow::ensure!(!summary.trim().is_empty()&&summary.len()<=4000,"Summary must be 1–4,000 characters");
        anyhow::ensure!(options.len()<=4&&options.iter().all(|value|!value.trim().is_empty()&&value.len()<=500),"Provide at most four concise options");
        anyhow::ensure!(artifacts.len()<=4&&artifacts.iter().all(|value|value.len()<=500&&!value.contains(['\n','\r'])&&(value.starts_with("https://")||value.starts_with("http://")||value.starts_with('/'))),"Provide at most four HTTP links or absolute file paths, each under 500 characters");
        let mut db=self.db.lock().unwrap();let tx=db.transaction()?;
        if let Some(id)=tx.query_row("SELECT attention_id FROM attention_details WHERE world=? AND report_key=?",params![world,report_key],|r|r.get::<_,String>(0)).optional()? {
            tx.commit()?;return Ok(json!({"id":id,"duplicate":true}))
        }
        let now=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as i64;
        let automatic=if ["blocked","decision"].contains(&kind){"blocked"}else{"done"};
        let existing:Option<String>=tx.query_row("SELECT a.id FROM attention a LEFT JOIN attention_details d ON d.attention_id=a.id WHERE a.world=? AND a.terminal=? AND a.kind=? AND a.state!='resolved' AND a.created>? AND d.attention_id IS NULL ORDER BY a.created DESC LIMIT 1",params![world,terminal,automatic,now-300_000],|r|r.get(0)).optional()?;
        let reused=existing.is_some();let id=existing.unwrap_or_else(||Uuid::new_v4().to_string());
        if !reused{let created=next_attention_time(&tx,world,terminal,kind,now)?;tx.execute("INSERT INTO attention(id,world,terminal,pane,title,kind,created) VALUES(?,?,?,?,?,?,?)",params![id,world,terminal,pane,title,kind,created])?;}
        else{
            // Changing kind keeps the alert's time unless another row of the new kind already holds it (UNIQUE(world,terminal,kind,created)).
            let created:i64=tx.query_row("SELECT created FROM attention WHERE id=?",[&id],|r|r.get(0))?;
            let clash:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM attention WHERE world=? AND terminal=? AND kind=? AND created=? AND id!=?)",params![world,terminal,kind,created,id],|r|r.get(0))?;
            let created=if clash{next_attention_time(&tx,world,terminal,kind,created)?}else{created};
            tx.execute("UPDATE attention SET pane=?,title=?,kind=?,state='pending',created=? WHERE id=?",params![pane,title,kind,created,id])?;
        }
        tx.execute("INSERT INTO attention_details(attention_id,world,report_key,summary,options_json,task_id,artifacts_json) VALUES(?,?,?,?,?,?,?)",params![id,world,report_key,summary,serde_json::to_string(options)?,task_id,serde_json::to_string(artifacts)?])?;
        tx.commit()?;
        Ok(json!({"id":id,"duplicate":false}))
    }
    pub fn report_replay(&self,world:&str,report_key:&str)->Result<Option<Value>>{
        Uuid::parse_str(report_key).context("Invalid report ID")?;
        let db=self.db.lock().unwrap();
        let id=db.query_row("SELECT attention_id FROM attention_details WHERE world=? AND report_key=?",params![world,report_key],|row|row.get::<_,String>(0)).optional()?;
        Ok(id.map(|id|json!({"id":id,"duplicate":true})))
    }
    pub fn attention_state(&self, world: &str, id: &str, state: &str, note:Option<&str>) -> Result<()> {
        anyhow::ensure!(["pending","dismissed","resolved"].contains(&state), "Invalid attention state");
        let note=note.unwrap_or("").trim();
        anyhow::ensure!(note.len()<=2000,"Resolution note must be at most 2,000 characters");
        anyhow::ensure!(state=="resolved"||note.is_empty(),"Only resolved items can have an outcome");
        let mut db=self.db.lock().unwrap();let tx=db.transaction()?;
        let changed = tx.execute("UPDATE attention SET state=? WHERE id=? AND world=?", params![state,id,world])?;
        anyhow::ensure!(changed == 1, "Attention item not found");
        if state=="resolved"{
            let previous:Option<String>=tx.query_row("SELECT note FROM attention_resolutions WHERE attention_id=?",[id],|row|row.get(0)).optional()?;
            if previous.as_deref()!=Some(note){
                let now=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as i64;
                tx.execute("INSERT INTO attention_resolution_revisions(id,attention_id,note,recorded_at) VALUES(?,?,?,?)",params![Uuid::new_v4().to_string(),id,note,now])?;
                tx.execute("INSERT INTO attention_resolutions(attention_id,note,resolved_at) VALUES(?,?,?) ON CONFLICT(attention_id) DO UPDATE SET note=excluded.note,resolved_at=excluded.resolved_at",params![id,note,now])?;
            }
        }else{
            // A reopened item has no current outcome; its earlier outcomes stay in the revision history.
            tx.execute("DELETE FROM attention_resolutions WHERE attention_id=?",[id])?;
        }
        tx.commit()?;
        Ok(())
    }
    pub fn attention_revisions(&self,world:&str,id:&str)->Result<Vec<Value>>{
        let db=self.db.lock().unwrap();
        let exists:i64=db.query_row("SELECT COUNT(*) FROM attention WHERE world=? AND id=?",params![world,id],|row|row.get(0))?;
        anyhow::ensure!(exists==1,"Attention item not found");
        let mut statement=db.prepare("SELECT note,recorded_at FROM attention_resolution_revisions WHERE attention_id=? ORDER BY recorded_at,rowid")?;
        let rows=statement.query_map([id],|row|Ok(json!({"note":row.get::<_,String>(0)?,"recorded_at":row.get::<_,i64>(1)?})))?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn one_active_department_per_specialist_role(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();
        let world=store.create_world("Studio","lab").unwrap();
        let mut saved=store.world(&world.id).unwrap();for id in ["w1","w2","w3"]{saved.rooms.push(RoomProfile{workspace_id:id.into(),goal:String::new(),role:None,archived_at:None,handover:String::new(),handover_updated_at:None,continued_from:None,lead_pane:None})}store.save_world(&saved).unwrap();
        store.room_role(&world.id,"w1","worklog").unwrap();
        assert!(store.room_role(&world.id,"w2","worklog").err().unwrap().to_string().contains("Worklog specialist"));
        store.room_role(&world.id,"w2","architect").unwrap();
        assert!(store.room_role(&world.id,"w3","gardener").is_err());
    }
    #[test] fn architect_department_survives_restart_and_archival(){
        let root=tempfile::tempdir().unwrap();let store=Store::open(root.path().into()).unwrap();
        let world=store.create_world("Studio","test").unwrap();
        store.reconcile_rooms(&world.id,&["w1".into(),"w2".into()]).unwrap();
        store.room_role(&world.id,"w1","architect").unwrap();
        assert!(store.room_role(&world.id,"w2","architect").is_err());
        store.room_archive(&world.id,"w1",true).unwrap();
        store.room_role(&world.id,"w2","architect").unwrap();
        assert!(store.room_archive(&world.id,"w1",false).is_err());
        drop(store);
        let restored=Store::open(root.path().into()).unwrap().world(&world.id).unwrap();
        assert_eq!(restored.rooms.iter().filter(|room|room.role.as_deref()==Some("architect")).count(),2);
        assert!(restored.rooms.iter().find(|room|room.workspace_id=="w1").unwrap().archived_at.is_some());
    }
    #[test] fn stale_automatic_alerts_retire_but_reports_stay(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();let world=store.create_world("A","s").unwrap();
        let agent=|status:&str|json!({"terminal_id":"t1","pane_id":"w1:p1","agent_status":status,"agent":"codex"});
        for status in ["done","working","done","blocked"]{store.observe(&world.id,&[agent(status)]).unwrap();std::thread::sleep(std::time::Duration::from_millis(2));}
        store.report_attention(&world.id,"t2","w2:p1","decision","Pick","Pick one",&[],&Uuid::new_v4().to_string(),None).unwrap();
        store.retire_stale_attention(&world.id,&[("t1".into(),"blocked".into()),("t2".into(),"idle".into())],None).unwrap();
        let open=store.attention(&world.id).unwrap();
        assert_eq!(open.len(),2);assert!(open.iter().any(|item|item["kind"]=="blocked"));
        store.retire_stale_attention(&world.id,&[("t1".into(),"working".into()),("t2".into(),"idle".into())],None).unwrap();
        assert_eq!(store.attention(&world.id).unwrap().len(),1);
        store.retire_stale_attention(&world.id,&[],None).unwrap();
        assert_eq!(store.attention(&world.id).unwrap()[0]["kind"],"decision");
        store.observe(&world.id,&[json!({"terminal_id":"t2","pane_id":"w2:p1","agent_status":"done","agent":"codex"})]).unwrap();
        store.retire_stale_attention(&world.id,&[("t2".into(),"done".into())],None).unwrap();
        assert_eq!(store.attention(&world.id).unwrap().len(),1);
    }
    #[test] fn accepting_a_card_resolves_its_reports(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();let world=store.create_world("A","s").unwrap();
        store.report_attention(&world.id,"t1","w1:p1","review","Done","Card done",&[],&Uuid::new_v4().to_string(),Some("ab12")).unwrap();
        store.report_attention(&world.id,"t1","w1:p1","review","Other","Unrelated",&[],&Uuid::new_v4().to_string(),None).unwrap();
        assert_eq!(store.resolve_task_reports(&world.id,"ab12","Card accepted").unwrap(),1);
        let open=store.attention(&world.id).unwrap();assert_eq!(open.len(),1);assert_eq!(open[0]["title"],"Other");
    }
    #[test] fn attention_survives_dismissal_and_reopen() {
        let temp = tempfile::tempdir().unwrap();
        let id;
        { let store=Store::open(temp.path().into()).unwrap(); let w=store.create_world("Studio","test").unwrap(); id=w.id;
          let agents=vec![json!({"terminal_id":"term1","pane_id":"w1:p1","agent_status":"blocked","agent":"codex"})];
          store.observe(&id,&agents).unwrap(); store.observe(&id,&agents).unwrap();
          let items=store.attention(&id).unwrap(); assert_eq!(items.len(),1);
          store.attention_state(&id,items[0]["id"].as_str().unwrap(),"dismissed",None).unwrap(); }
        let store=Store::open(temp.path().into()).unwrap();
        assert_eq!(store.attention(&id).unwrap()[0]["state"],"dismissed");
    }
    #[test] fn attention_counts_cover_every_world_and_resolution(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();
        let first=store.create_world("First","one").unwrap();let second=store.create_world("Second","two").unwrap();
        let pending=store.report_attention(&first.id,"term1","w1:p1","decision","Need a choice","Choose next",&[],&Uuid::new_v4().to_string(),None).unwrap();
        let parked=store.report_attention(&first.id,"term2","w1:p2","review","Review","Ready",&[],&Uuid::new_v4().to_string(),None).unwrap();
        store.attention_state(&first.id,parked["id"].as_str().unwrap(),"dismissed",None).unwrap();
        let counts=store.attention_counts().unwrap();
        assert_eq!((counts[&first.id].pending,counts[&first.id].parked),(1,1));
        assert_eq!((counts[&second.id].pending,counts[&second.id].parked),(0,0));
        store.attention_state(&first.id,pending["id"].as_str().unwrap(),"resolved",Some("Done")).unwrap();
        let counts=store.attention_counts().unwrap();assert_eq!((counts[&first.id].pending,counts[&first.id].parked),(0,1));
    }
    #[test] fn reception_orders_pending_before_parked_across_worlds(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();
        let first=store.create_world("First","one").unwrap();let second=store.create_world("Second","two").unwrap();
        let parked=store.report_attention(&first.id,"term1","w1:p1","decision","Parked choice","Later",&[],&Uuid::new_v4().to_string(),None).unwrap();
        store.attention_state(&first.id,parked["id"].as_str().unwrap(),"dismissed",None).unwrap();
        let active=store.report_attention(&second.id,"term2","w1:p2","review","Review now","Ready",&[],&Uuid::new_v4().to_string(),None).unwrap();
        let reception=store.reception("",0,50,false).unwrap();assert_eq!(reception.total,2);
        assert_eq!(reception.items[0]["id"],active["id"]);assert_eq!(reception.items[0]["world_name"],"Second");
        assert_eq!(reception.items[1]["id"],parked["id"]);assert_eq!(reception.items[1]["world_id"],first.id);
        assert_eq!(store.reception("",1,1,false).unwrap().items[0]["id"],parked["id"]);
        store.attention_state(&second.id,active["id"].as_str().unwrap(),"resolved",Some("Accepted")).unwrap();
        assert_eq!(store.reception("",0,50,false).unwrap().total,1);
        let searched=store.reception("parked",0,50,false).unwrap();assert_eq!(searched.total,1);
        assert_eq!(searched.items[0]["id"],parked["id"]);
        let history=store.reception("accepted",0,50,true).unwrap();assert_eq!(history.total,1);
        assert_eq!(history.items[0]["id"],active["id"]);
    }
    #[test] fn reception_search_reaches_requests_after_first_hundred(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();
        let world=store.create_world("Studio","lab").unwrap();
        for index in 0..105 {
            let title=if index==104{"Need purple approval".to_owned()}else{format!("Review {index}")};
            store.report_attention(&world.id,"term","w1:p1","review",&title,"Ready",&[],&Uuid::new_v4().to_string(),None).unwrap();
        }
        let later=store.reception("",100,50,false).unwrap();
        assert_eq!(later.total,105);assert_eq!(later.items.len(),5);
        let found=store.reception("purple",0,50,false).unwrap();
        assert_eq!(found.total,1);assert_eq!(found.items[0]["title"],"Need purple approval");
        assert_eq!(store.reception("studio",0,50,false).unwrap().total,105);
    }
    #[test] fn reported_artifacts_survive_resolution_and_task_lookup(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();
        let world=store.create_world("Studio","lab").unwrap();let key=Uuid::new_v4().to_string();
        let artifacts=vec!["https://example.test/review/1".to_owned(),"/tmp/littlehq-synthetic/result.md".to_owned()];
        let report=store.report_attention_with_artifacts(&world.id,"term","w1:p1","review","Review card","Ready",&[],&key,Some("a1b2"),&artifacts).unwrap();
        assert_eq!(store.attention(&world.id).unwrap()[0]["artifacts"],json!(artifacts));
        assert_eq!(store.task_reports(&world.id).unwrap()[0]["artifacts"],json!(artifacts));
        assert_eq!(store.attention_artifact(&world.id,report["id"].as_str().unwrap(),1).unwrap(),artifacts[1]);
        let other=store.create_world("Other","other-lab").unwrap();
        assert!(store.attention_artifact(&other.id,report["id"].as_str().unwrap(),1).is_err());
        assert!(store.attention_artifact(&world.id,report["id"].as_str().unwrap(),2).is_err());
        assert!(store.report_attention_with_artifacts(&world.id,"term","w1:p1","review","Bad","Ready",&[],&Uuid::new_v4().to_string(),None,&["javascript:alert(1)".into()]).is_err());
        store.attention_state(&world.id,report["id"].as_str().unwrap(),"resolved",Some("Accepted")).unwrap();
        assert_eq!(Store::open(temp.path().into()).unwrap().recent_attention(&world.id,1).unwrap()[0]["artifacts"],json!(artifacts));
        assert_eq!(store.attention_artifact(&world.id,report["id"].as_str().unwrap(),1).unwrap(),artifacts[1]);
    }
    #[test] fn worlds_validate_and_do_not_duplicate_sessions() {
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();
        assert!(store.create_world("Test","../personal").is_err());
        store.create_world("Test","lab").unwrap();assert!(store.create_world("Other","lab").is_err());
    }
    #[test] fn damaged_world_file_does_not_hide_other_offices(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();
        let healthy=store.create_world("Healthy","one").unwrap();let damaged=store.create_world("Damaged","two").unwrap();
        let path=temp.path().join("worlds").join(&damaged.id).join("world.json");
        let original=fs::read(&path).unwrap();fs::write(&path,b"{broken JSON").unwrap();
        let listing=store.worlds_report().unwrap();
        assert_eq!(listing.worlds.len(),1);assert_eq!(listing.worlds[0].id,healthy.id);
        assert_eq!(listing.warnings.len(),1);assert!(listing.warnings[0].path.contains(&damaged.id));
        assert_eq!(listing.warnings[0].backup.as_ref().unwrap().id,damaged.id);
        assert!(store.world(&damaged.id).err().unwrap().to_string().contains("Invalid world file"));
        assert!(store.create_world("Another","three").is_err());
        assert_eq!(fs::read(&path).unwrap(),b"{broken JSON");
        fs::write(&path,original).unwrap();
        assert!(store.worlds_report().unwrap().warnings.is_empty());
        fs::remove_file(&path).unwrap();
        let listing=store.worlds_report().unwrap();
        assert_eq!(listing.worlds.len(),1);
        assert!(listing.warnings[0].error.contains("World file is missing"));
        let reviewed=listing.warnings[0].backup.as_ref().unwrap();
        let restored=store.restore_world_backup(&damaged.id,reviewed).unwrap();
        assert_eq!(restored.id,damaged.id);
        assert!(store.worlds_report().unwrap().warnings.is_empty());
        assert!(store.restore_world_backup(&damaged.id,reviewed).is_err());
    }
    #[test] fn restore_keeps_damaged_bytes_and_uses_last_saved_world(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();
        let world=store.create_world("Office","session").unwrap();
        store.dnd(&world.id,true,Some("door")).unwrap();
        let dir=temp.path().join("worlds").join(&world.id);
        fs::write(dir.join("world.json"),b"{damaged").unwrap();
        let reviewed=store.worlds_report().unwrap().warnings.remove(0).backup.unwrap();
        let restored=store.restore_world_backup(&world.id,&reviewed).unwrap();
        assert!(!restored.dnd);
        assert!(fs::read_dir(&dir).unwrap().filter_map(|entry|entry.ok()).any(|entry|entry.file_name().to_string_lossy().starts_with("world.damaged.")&&fs::read(entry.path()).unwrap()==b"{damaged"));
    }
    #[test] fn existing_world_without_backup_gets_a_saved_copy_on_open(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();
        let world=store.create_world("Office","session").unwrap();
        let backup=temp.path().join("worlds").join(&world.id).join("world.backup.json");
        fs::remove_file(&backup).unwrap();drop(store);
        let reopened=Store::open(temp.path().into()).unwrap();
        assert_eq!(reopened.read_world_backup(&world.id).unwrap().name,"Office");
    }
    #[test] fn changed_backup_requires_a_fresh_owner_review(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();
        let world=store.create_world("Office","session").unwrap();
        let dir=temp.path().join("worlds").join(&world.id);
        fs::write(dir.join("world.json"),b"{damaged").unwrap();
        let reviewed=store.worlds_report().unwrap().warnings.remove(0).backup.unwrap();
        let mut changed=reviewed.clone();changed.name="New saved name".into();
        fs::write(dir.join("world.backup.json"),serde_json::to_vec(&changed).unwrap()).unwrap();
        assert!(store.restore_world_backup(&world.id,&reviewed).is_err());
        assert_eq!(fs::read(dir.join("world.json")).unwrap(),b"{damaged");
    }
    #[test] fn separate_store_instances_serialize_world_edits(){
        use std::{sync::mpsc,thread,time::Duration};
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();
        let world=store.create_world("Studio","lab").unwrap();
        store.reconcile_rooms(&world.id,&["w1".into()]).unwrap();
        let other=Store::open(temp.path().into()).unwrap();
        let guard=store.lock_worlds().unwrap();
        let (started_tx,started_rx)=mpsc::channel();let (done_tx,done_rx)=mpsc::channel();
        let id=world.id.clone();
        let worker=thread::spawn(move||{started_tx.send(()).unwrap();done_tx.send(other.room_goal(&id,"w1","Ship the office")).unwrap()});
        started_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(done_rx.recv_timeout(Duration::from_millis(100)).is_err(),"Second store wrote while the world lock was held");
        drop(guard);
        assert_eq!(done_rx.recv_timeout(Duration::from_secs(2)).unwrap().unwrap().rooms[0].goal,"Ship the office");
        worker.join().unwrap();
    }
    #[test] fn dnd_keeps_away_start_for_return_briefing(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        let closed=store.dnd(&world.id,true,Some("door")).unwrap();let started=closed.dnd_since.unwrap();
        let sleeping=store.dnd(&world.id,true,Some("sleep")).unwrap();
        assert_eq!(sleeping.dnd_since,Some(started));assert_eq!(sleeping.away_mode.as_deref(),Some("sleep"));
        assert_eq!(Store::open(temp.path().into()).unwrap().world(&world.id).unwrap().away_mode.as_deref(),Some("sleep"));
        assert!(store.dnd(&world.id,true,Some("invalid")).is_err());
        let back=store.dnd(&world.id,false,None).unwrap();
        assert_eq!(back.dnd_since,Some(started));assert_eq!(back.away_mode,None);
        assert!(!Store::open(temp.path().into()).unwrap().world(&world.id).unwrap().dnd);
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
    #[test] fn owner_point_person_survives_room_reorder_and_restart(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        store.reconcile_rooms(&world.id,&["w1".into(),"w2".into()]).unwrap();
        store.room_lead(&world.id,"w1",Some("w1:p2")).unwrap();
        store.reconcile_rooms(&world.id,&["w2".into(),"w1".into()]).unwrap();drop(store);
        let restored=Store::open(temp.path().into()).unwrap();
        assert_eq!(restored.world(&world.id).unwrap().rooms[0].lead_pane.as_deref(),Some("w1:p2"));
        assert!(restored.room_lead(&world.id,"missing",None).is_err());
        assert!(restored.room_lead(&world.id,"w1",Some("")).is_err());
        assert_eq!(restored.room_lead(&world.id,"w1",None).unwrap().rooms[0].lead_pane,None);
    }
    #[test] fn archived_room_survives_reconciliation_and_restart(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        store.reconcile_rooms(&world.id,&["w1".into(),"w2".into()]).unwrap();
        let archived=store.room_archive(&world.id,"w1",true).unwrap().rooms[0].archived_at.unwrap();
        assert_eq!(store.reconcile_rooms(&world.id,&["w2".into()]).unwrap().rooms[0].archived_at,Some(archived));
        drop(store);
        let store=Store::open(temp.path().into()).unwrap();assert_eq!(store.world(&world.id).unwrap().rooms[0].archived_at,Some(archived));
        assert!(store.room_archive(&world.id,"w1",false).unwrap().rooms[0].archived_at.is_none());
    }
    #[test] fn room_handover_survives_archive_and_restart(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        store.reconcile_rooms(&world.id,&["w1".into()]).unwrap();
        let saved=store.room_handover(&world.id,"w1","Shipped the prototype.\nNext: owner review.").unwrap();
        let stamp=saved.rooms[0].handover_updated_at;
        assert_eq!(store.room_handover(&world.id,"w1","Shipped the prototype.\nNext: owner review.").unwrap().rooms[0].handover_updated_at,stamp);
        store.room_archive(&world.id,"w1",true).unwrap();drop(store);
        let restored=Store::open(temp.path().into()).unwrap().world(&world.id).unwrap();
        assert_eq!(restored.rooms[0].handover,"Shipped the prototype.\nNext: owner review.");
        assert_eq!(restored.rooms[0].handover_updated_at,stamp);
        assert!(restored.rooms[0].archived_at.is_some());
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
    #[test] fn continuation_keeps_archived_source_and_new_room_linked(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        store.reconcile_rooms(&world.id,&["old".into(),"new".into()]).unwrap();
        assert!(store.room_continuation(&world.id,"new","old").is_err());
        store.room_handover(&world.id,"old","Continue the review").unwrap();store.room_archive(&world.id,"old",true).unwrap();
        store.room_continuation(&world.id,"new","old").unwrap();
        let restored=Store::open(temp.path().into()).unwrap().world(&world.id).unwrap();
        assert_eq!(restored.rooms.iter().find(|room|room.workspace_id=="new").unwrap().continued_from.as_deref(),Some("old"));
        assert!(restored.rooms.iter().find(|room|room.workspace_id=="old").unwrap().archived_at.is_some());
        assert!(store.room_continuation(&world.id,"old","new").is_err());
    }
    #[test] fn structured_report_enriches_automatic_alert_once(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        store.observe(&world.id,&[json!({"terminal_id":"term1","pane_id":"w1:p1","agent_status":"blocked","agent":"codex"})]).unwrap();
        let before=store.attention(&world.id).unwrap();assert_eq!(before.len(),1);
        let key=Uuid::new_v4().to_string();
        let first=store.report_attention(&world.id,"term1","w1:p1","decision","Choose a database","Postgres or SQLite?",&["Postgres".into(),"SQLite".into()],&key,None).unwrap();
        let again=store.report_attention(&world.id,"term1","w1:p1","decision","Choose a database","Postgres or SQLite?",&[],&key,None).unwrap();
        assert_eq!(first["id"],before[0]["id"]);assert_eq!(again["duplicate"],true);
        let queue=store.attention(&world.id).unwrap();assert_eq!(queue.len(),1);
        assert_eq!(queue[0]["kind"],"decision");assert_eq!(queue[0]["options"][1],"SQLite");
    }
    #[test] fn structured_report_preserves_explicit_task_after_reopen(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        let key=Uuid::new_v4().to_string();
        let report=store.report_attention(&world.id,"term1","w1:p1","review","Review task","A deliverable is ready",&[],&key,Some("a1b2")).unwrap();
        drop(store);
        let restored=Store::open(temp.path().into()).unwrap();
        assert_eq!(restored.attention(&world.id).unwrap()[0]["task_id"],"a1b2");
        assert_eq!(restored.report_replay(&world.id,&key).unwrap().unwrap()["id"],report["id"]);
    }
    #[test] fn task_report_survives_recent_resolution_window(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        let report=store.report_attention(&world.id,"term1","w1:p1","review","Review original card","Ready for review",&[],&Uuid::new_v4().to_string(),Some("a1b2")).unwrap();
        store.attention_state(&world.id,report["id"].as_str().unwrap(),"resolved",Some("Accepted")).unwrap();
        for number in 0..35{let later=store.report_attention(&world.id,"term2","w1:p2","fyi",&format!("Later {number}"),"Other work",&[],&Uuid::new_v4().to_string(),None).unwrap();store.attention_state(&world.id,later["id"].as_str().unwrap(),"resolved",Some("Seen")).unwrap()}
        assert!(store.recent_attention(&world.id,30).unwrap().iter().all(|item|item["id"]!=report["id"]));
        let task_reports=store.task_reports(&world.id).unwrap();
        assert_eq!(task_reports.len(),1);assert_eq!(task_reports[0]["id"],report["id"]);assert_eq!(task_reports[0]["resolution"],"Accepted");
    }
    #[test] fn resolved_attention_retains_outcome_for_history(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        let key=Uuid::new_v4().to_string();let report=store.report_attention(&world.id,"term1","w1:p1","decision","Choose a release window","Two times are possible",&["Ship now".into(),"Wait until morning".into()],&key,None).unwrap();
        store.attention_state(&world.id,report["id"].as_str().unwrap(),"resolved",Some("Wait until morning")).unwrap();
        assert!(store.attention(&world.id).unwrap().is_empty());
        let history=store.recent_attention(&world.id,20).unwrap();assert_eq!(history[0]["resolution"],"Wait until morning");assert_eq!(history[0]["state"],"resolved");
        store.attention_state(&world.id,report["id"].as_str().unwrap(),"resolved",Some("Ship now")).unwrap();
        store.attention_state(&world.id,report["id"].as_str().unwrap(),"resolved",Some("Ship now")).unwrap();
        let revisions=store.attention_revisions(&world.id,report["id"].as_str().unwrap()).unwrap();
        assert_eq!(revisions.len(),2);assert_eq!(revisions[0]["note"],"Wait until morning");assert_eq!(revisions[1]["note"],"Ship now");
    }
    #[test] fn reopened_item_drops_stale_outcome_and_re_resolution_is_recorded(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        let report=store.report_attention(&world.id,"term1","w1:p1","decision","Choose a window","Two options",&[],&Uuid::new_v4().to_string(),None).unwrap();let id=report["id"].as_str().unwrap();
        store.attention_state(&world.id,id,"resolved",Some("Ship now")).unwrap();
        store.attention_state(&world.id,id,"pending",None).unwrap();
        let queue=store.attention(&world.id).unwrap();assert_eq!(queue[0]["state"],"pending");assert!(queue[0]["resolution"].is_null()&&queue[0]["resolved_at"].is_null());
        assert_eq!(store.reception("ship",0,50,false).unwrap().total,0);
        store.attention_state(&world.id,id,"resolved",Some("Ship now")).unwrap();
        assert_eq!(store.attention_revisions(&world.id,id).unwrap().len(),2);
        assert_eq!(store.recent_attention(&world.id,1).unwrap()[0]["resolution"],"Ship now");
    }
    #[test] fn report_enriching_alert_survives_same_time_row_of_new_kind(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        store.observe(&world.id,&[json!({"terminal_id":"term1","pane_id":"w1:p1","agent_status":"blocked","agent":"codex"})]).unwrap();
        let alert=store.attention(&world.id).unwrap().remove(0);
        store.db.lock().unwrap().execute("INSERT INTO attention(id,world,terminal,pane,title,kind,created) VALUES(?,?,'term1','w1:p1','Earlier choice','decision',?)",params![Uuid::new_v4().to_string(),world.id,alert["created"].as_i64().unwrap()]).unwrap();
        let report=store.report_attention(&world.id,"term1","w1:p1","decision","Choose a database","Postgres or SQLite?",&[],&Uuid::new_v4().to_string(),None).unwrap();
        assert_eq!(report["id"],alert["id"]);
        let queue=store.attention(&world.id).unwrap();assert_eq!(queue.len(),2);assert!(queue.iter().all(|item|item["kind"]=="decision"));
    }
    #[test] fn rapid_reports_from_one_pane_keep_distinct_ordered_items(){
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().into()).unwrap();let world=store.create_world("Studio","lab").unwrap();
        for number in 0..20{store.report_attention(&world.id,"term1","w1:p1","fyi",&format!("Report {number}"),"Progress report",&[],&Uuid::new_v4().to_string(),None).unwrap();}
        let queue=store.attention(&world.id).unwrap();assert_eq!(queue.len(),20);
        let mut timestamps=queue.iter().map(|item|item["created"].as_i64().unwrap()).collect::<Vec<_>>();timestamps.sort_unstable();timestamps.dedup();assert_eq!(timestamps.len(),20);
    }
}
