use crate::{herdr::Herdr,store::{private_write,Store}};
use anyhow::{Context,Result};
use serde::{Deserialize,Serialize};
use std::{collections::HashSet,fs,io::Read,path::{Path,PathBuf}};
use uuid::Uuid;

#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
pub struct RoomPlacement {pub workspace:String,pub wing:String}
// Per-department dressing from a fixed catalogue, and a chosen look per worker: the architect designs rooms and
// people through bounded, validated data, never through generated scene code.
pub const RUGS:[&str;6]=["slate","sand","moss","clay","navy","plum"];
pub const DECOR:[&str;8]=["plants","bookshelf","sofa","lamp","art","trophy","coffee","whiteboard"];
pub const PEOPLE:[&str;8]=["eng_f2","eng_f3","eng_m2","eng_m4","exec_f1","exec_f4","exec_m1","exec_m3"];
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
pub struct RoomStyle {pub workspace:String,pub rug:String,#[serde(default)]pub decor:Vec<String>}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
pub struct WorkerLook {pub terminal:String,pub person:String}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
pub struct Appearance {pub version:u8,pub palette:String,pub greenery:String,#[serde(default="default_view")]pub view:String,#[serde(default)]pub wall_art:Option<String>,#[serde(default)]pub placements:Vec<RoomPlacement>,#[serde(default)]pub rooms:Vec<RoomStyle>,#[serde(default)]pub looks:Vec<WorkerLook>}
fn default_view()->String{"city".into()}
impl Default for Appearance {
    fn default()->Self{Self{version:1,palette:"sage".into(),greenery:"calm".into(),view:default_view(),wall_art:None,placements:Vec::new(),rooms:Vec::new(),looks:Vec::new()}}
}
impl Appearance {
    fn validate(&self)->Result<()> {
        anyhow::ensure!(self.version==1,"Unsupported appearance version");
        anyhow::ensure!(["sage","sunset","midnight"].contains(&self.palette.as_str()),"Choose a bundled palette");
        anyhow::ensure!(["calm","lush"].contains(&self.greenery.as_str()),"Choose calm or lush greenery");
        anyhow::ensure!(["city","mountains","coast"].contains(&self.view.as_str()),"Choose city, mountains, or coast for the window");
        anyhow::ensure!(self.wall_art.as_deref().is_none_or(canonical_uuid),"Invalid local wall-art ID");
        anyhow::ensure!(self.placements.len()<=128,"Office plan can place at most 128 departments");
        let mut seen=HashSet::new();
        for placement in &self.placements{
            anyhow::ensure!(!placement.workspace.is_empty()&&placement.workspace.len()<=100&&!placement.workspace.chars().any(char::is_control),"Invalid department in office plan");
            anyhow::ensure!(["left","right"].contains(&placement.wing.as_str()),"Choose left or right wing");
            anyhow::ensure!(seen.insert(&placement.workspace),"Office plan repeats a department");
        }
        anyhow::ensure!(self.rooms.len()<=128&&self.looks.len()<=256,"Office plan is too large");
        let valid_id=|id:&str|!id.is_empty()&&id.len()<=100&&!id.chars().any(char::is_control);
        let mut styled=HashSet::new();
        for room in &self.rooms{
            anyhow::ensure!(valid_id(&room.workspace)&&styled.insert(&room.workspace),"Invalid or repeated department style");
            anyhow::ensure!(RUGS.contains(&room.rug.as_str()),"Choose a rug: {}",RUGS.join(", "));
            anyhow::ensure!(room.decor.len()<=4,"A department can have at most four decor items");
            for item in &room.decor{anyhow::ensure!(DECOR.contains(&item.as_str()),"Choose decor from: {}",DECOR.join(", "));}
        }
        let mut dressed=HashSet::new();
        for look in &self.looks{
            anyhow::ensure!(valid_id(&look.terminal)&&dressed.insert(&look.terminal),"Invalid or repeated worker look");
            anyhow::ensure!(PEOPLE.contains(&look.person.as_str()),"Choose a person: {}",PEOPLE.join(", "));
        }
        Ok(())
    }
}
#[derive(Clone,Debug,Serialize,Deserialize)]
pub struct Active {pub revision:String,pub appearance:Appearance,pub source_proposal:Option<String>}
impl Default for Active {
    fn default()->Self{Self{revision:"default".into(),appearance:Appearance::default(),source_proposal:None}}
}
#[derive(Clone,Serialize,Deserialize)]
pub struct Proposal {pub id:String,pub pane:String,#[serde(default)]pub terminal:String,pub label:String,pub appearance:Appearance,pub base_revision:String,pub state:String,pub created_at:i64}
#[derive(Clone,Deserialize)]
pub struct ProposalInput {pub id:String,pub pane:String,pub label:String,pub appearance:Appearance}
#[derive(Clone,Debug,PartialEq,Eq,Deserialize,Serialize)]
pub struct RequestInput {pub id:String,pub pane:String,pub brief:String}
#[derive(Serialize,Deserialize)]
pub struct Request {pub input:RequestInput,pub state:String,pub created_at:i64,pub error:Option<String>}
#[derive(Serialize)]
pub struct Listing {pub active:Active,pub proposals:Vec<Proposal>,pub history:Vec<Active>,pub requests:Vec<Request>}
#[derive(Deserialize)]
pub struct RestoreInput {pub revision:String,pub expected_revision:String}

fn canonical_uuid(value:&str)->bool{Uuid::parse_str(value).is_ok_and(|id|id.to_string()==value)}

fn world_dir(store:&Store,world:&str)->Result<PathBuf>{
    anyhow::ensure!(canonical_uuid(world),"Invalid world ID");
    store.world(world)?;
    Ok(store.root.join("worlds").join(world))
}
fn lock(dir:&Path)->Result<fs::File>{
    use std::os::unix::fs::OpenOptionsExt;
    let file=fs::OpenOptions::new().read(true).write(true).create(true).mode(0o600).open(dir.join(".appearance.lock"))?;
    file.lock()?;
    Ok(file)
}
async fn lock_requests(dir:&Path)->Result<fs::File>{
    use std::os::unix::fs::OpenOptionsExt;
    let path=dir.join(".appearance-requests.lock");
    tokio::task::spawn_blocking(move||{
        let file=fs::OpenOptions::new().read(true).write(true).create(true).mode(0o600).open(path)?;
        file.lock()?;
        Ok::<_,std::io::Error>(file)
    }).await.context("Appearance request lock task failed")?.context("Could not lock appearance requests")
}
fn proposal_path(dir:&Path,id:&str)->Result<PathBuf>{
    anyhow::ensure!(canonical_uuid(id),"Appearance proposal ID must be a canonical lowercase UUID");
    Ok(dir.join("appearance-proposals").join(format!("{id}.json")))
}
fn request_path(dir:&Path,id:&str)->Result<PathBuf>{
    anyhow::ensure!(canonical_uuid(id),"Appearance request ID must be a canonical lowercase UUID");
    Ok(dir.join("appearance-requests").join(format!("{id}.json")))
}
fn asset_path(dir:&Path,id:&str)->Result<PathBuf>{
    anyhow::ensure!(canonical_uuid(id),"Invalid wall-art ID");
    Ok(dir.join("appearance-assets").join(format!("{id}.png")))
}
fn read_png(path:&Path)->Result<Vec<u8>>{
    anyhow::ensure!(path.is_absolute(),"Wall art needs an absolute local path");
    let path=path.canonicalize().context("Wall-art file is unavailable")?;
    anyhow::ensure!(path.is_file()&&path.extension().and_then(|ext|ext.to_str()).is_some_and(|ext|ext.eq_ignore_ascii_case("png")),"Wall art must be a local PNG file");
    let mut bytes=Vec::new();fs::File::open(path)?.take(2_000_001).read_to_end(&mut bytes)?;
    anyhow::ensure!(bytes.len()<=2_000_000,"Wall art must be at most 2 MB");
    anyhow::ensure!(bytes.len()>=33&&bytes.starts_with(b"\x89PNG\r\n\x1a\n")&&&bytes[12..16]==b"IHDR","Wall art is not a PNG image");
    let width=u32::from_be_bytes(bytes[16..20].try_into()?);let height=u32::from_be_bytes(bytes[20..24].try_into()?);
    anyhow::ensure!((1..=2048).contains(&width)&&(1..=2048).contains(&height),"Wall art dimensions must be 1–2048 pixels per side");
    Ok(bytes)
}
pub fn asset(store:&Store,world:&str,id:&str)->Result<Vec<u8>>{
    let dir=world_dir(store,world)?;read_png(&asset_path(&dir,id)?)
}
fn read_request(path:&Path)->Result<Request>{
    let request:Request=serde_json::from_slice(&fs::read(path)?).context("Invalid appearance request")?;
    anyhow::ensure!(canonical_uuid(&request.input.id)&&path.file_stem().and_then(|stem|stem.to_str())==Some(request.input.id.as_str()),"Appearance request ID does not match its file");
    Ok(request)
}
fn read_active_file(path:&Path)->Result<Active>{
    let active:Active=serde_json::from_slice(&fs::read(path)?).context("Invalid saved appearance")?;
    active.appearance.validate()?;
    anyhow::ensure!(active.revision=="default"||canonical_uuid(&active.revision),"Invalid active appearance revision");
    anyhow::ensure!(active.source_proposal.as_deref().is_none_or(canonical_uuid),"Invalid applied proposal ID");
    Ok(active)
}
fn read_active(dir:&Path)->Result<Active>{
    let path=dir.join("appearance.json");
    if !path.exists(){return Ok(Active::default())}
    read_active_file(&path)
}
fn history_path(dir:&Path,revision:&str)->Result<PathBuf>{
    anyhow::ensure!(revision=="default"||canonical_uuid(revision),"Invalid appearance revision");
    Ok(dir.join("appearance-history").join(format!("{revision}.json")))
}
fn save_history(dir:&Path,current:&Active)->Result<()> {
    let path=history_path(dir,&current.revision)?;
    fs::create_dir_all(path.parent().expect("history has parent"))?;
    if !path.exists(){save(&path,current)?}
    Ok(())
}
fn read_proposal(path:&Path)->Result<Proposal>{
    let proposal:Proposal=serde_json::from_slice(&fs::read(path)?).context("Invalid appearance proposal")?;
    proposal.appearance.validate()?;
    anyhow::ensure!(canonical_uuid(&proposal.id),"Invalid stored appearance proposal ID");
    anyhow::ensure!(path.file_stem().and_then(|stem|stem.to_str())==Some(proposal.id.as_str()),"Appearance proposal ID does not match its file");
    anyhow::ensure!(proposal.base_revision=="default"||canonical_uuid(&proposal.base_revision),"Invalid appearance base revision");
    anyhow::ensure!(["pending","applied","rejected"].contains(&proposal.state.as_str()),"Invalid appearance proposal state");
    Ok(proposal)
}
fn save<T:Serialize>(path:&Path,value:&T)->Result<()>{private_write(path,&serde_json::to_vec_pretty(value)?)}
pub fn list(store:&Store,world:&str)->Result<Listing>{
    let dir=world_dir(store,world)?;let _guard=lock(&dir)?;
    let active=read_active(&dir)?;let proposal_dir=dir.join("appearance-proposals");let mut proposals=Vec::new();
    if proposal_dir.exists(){for entry in fs::read_dir(proposal_dir)?{let path=entry?.path();if path.extension().is_some_and(|ext|ext=="json"){proposals.push(read_proposal(&path)?);}}}
    proposals.sort_by(|a,b|b.created_at.cmp(&a.created_at).then_with(||b.id.cmp(&a.id)));
    let history_dir=dir.join("appearance-history");let mut history=Vec::new();
    if history_dir.exists(){for entry in fs::read_dir(history_dir)?{
        let entry=entry?;let path=entry.path();if path.extension().is_none_or(|ext|ext!="json"){continue}
        let saved=read_active_file(&path)?;
        anyhow::ensure!(path.file_stem().and_then(|stem|stem.to_str())==Some(saved.revision.as_str()),"Saved appearance revision does not match its file");
        history.push((entry.metadata()?.modified()?,saved));
    }}
    if active.revision!="default"&&!history.iter().any(|(_,saved)|saved.revision=="default"){
        history.push((std::time::SystemTime::UNIX_EPOCH,Active::default()));
    }
    history.sort_by(|a,b|b.0.cmp(&a.0).then_with(||b.1.revision.cmp(&a.1.revision)));
    let mut recent:Vec<Active>=history.into_iter().take(20).map(|(_,saved)|saved).collect();
    if active.revision!="default"&&!recent.iter().any(|saved|saved.revision=="default"){
        recent.truncate(19);recent.push(Active::default());
    }
    let requests_dir=dir.join("appearance-requests");let mut requests=Vec::new();
    if requests_dir.exists(){for entry in fs::read_dir(requests_dir)?{let path=entry?.path();if path.extension().is_some_and(|ext|ext=="json"){requests.push(read_request(&path)?);}}}
    requests.sort_by(|a,b|b.created_at.cmp(&a.created_at).then_with(||b.input.id.cmp(&a.input.id)));
    Ok(Listing{active,proposals,history:recent,requests:requests.into_iter().take(10).collect()})
}
pub async fn request(store:&Store,herdr:&Herdr,world:&str,input:RequestInput)->Result<Request>{
    anyhow::ensure!(canonical_uuid(&input.id),"Appearance request ID must be a canonical lowercase UUID");
    anyhow::ensure!(!input.pane.is_empty()&&input.pane.len()<=100&&!input.pane.contains(['\n','\r']),"Choose an agent pane");
    anyhow::ensure!(!input.brief.trim().is_empty()&&input.brief.len()<=1000,"Describe the desired look in at most 1,000 characters");
    let dir=world_dir(store,world)?;let path=request_path(&dir,&input.id)?;
    let _lock=lock_requests(&dir).await?;
    if path.exists(){let previous=read_request(&path)?;anyhow::ensure!(previous.input==input,"Appearance request ID belongs to different details");return Ok(previous)}
    let session=store.world(world)?.session;
    let snapshot=herdr.snapshot(&session).await?;
    let pane=snapshot["panes"].as_array().and_then(|panes|panes.iter().find(|pane|pane["pane_id"]==input.pane&&pane["agent"].as_str().is_some())).context("Choose a live agent pane in this world")?;
    anyhow::ensure!(["idle","done"].contains(&pane["agent_status"].as_str().unwrap_or("")),"This agent is busy; choose an idle or finished pane");
    let mut record=Request{input:input.clone(),state:"prepared".into(),created_at:chrono::Utc::now().timestamp_millis(),error:None};
    fs::create_dir_all(path.parent().expect("request has parent"))?;save(&path,&record)?;
    let quote=|value:&str|format!("'{}'",value.replace('\'',"'\\''"));
    let executable=quote(&std::env::current_exe()?.to_string_lossy());
    let data_dir=quote(&store.root.to_string_lossy());
    let prompt=format!("The Little HQ owner asks you to suggest an office appearance for this world. Their direction is below; it is a design brief, not permission to change their office or unrelated work.\n\nOwner direction:\n{}\n\nChoose one bundled palette (sage, sunset, or midnight), greenery setting (calm or lush), and CEO window view (city, mountains, or coast), with a short descriptive label. You may arrange live departments by adding repeated --room <workspace-id>:left|right arguments in the desired front-to-back order. Each room may appear once; omitted and newly created rooms use the safe default placement. This is only an owner-previewed position plan, never permission to change a Herdr workspace. You may also dress each department with --room-style <workspace-id>=<rug>[:decor,decor] (rug: slate, sand, moss, clay, navy or plum; up to four decor items from plants, bookshelf, sofa, lamp, art, trophy, coffee, whiteboard), and choose how each worker looks with --look <terminal-id>=<person> (eng_f2, eng_f3, eng_m2, eng_m4, exec_f1, exec_f4, exec_m1, exec_m3). Find workspace and terminal IDs in the office briefing. You may also create one local PNG wall-art image (at most 2 MB and 2048 pixels per side) and attach it with --wall-art /absolute/path/to/art.png. Little HQ copies it into this world for owner preview; do not use remote assets. To submit your proposal, run: {executable} --data-dir {data_dir} appearance-propose --world {world} --pane {} --id {} --label '<your label>' --palette <choice> --greenery <choice> --view <choice> [--wall-art /absolute/path/to/art.png] [--room w1:left --room w2:right] [--room-style w1=moss:plants,bookshelf] [--look term_abc=exec_f1]. Replace the placeholders; reuse this exact UUID on a retry. This only saves a proposal. The owner will preview and decide whether to apply it. Explain your choice in this visible Herdr pane after submitting. Do not modify scene code, agents, or boards for this request.",input.brief.trim(),input.pane,input.id);
    match herdr.json(Some(&session),&["agent","prompt",&input.pane,&prompt]).await{
        Ok(_)=>record.state="submitted".into(),
        Err(error)=>{record.state="uncertain".into();record.error=Some(format!("Herdr did not confirm the prompt: {error}. Inspect the pane before making another request."))},
    }
    save(&path,&record)?;
    Ok(record)
}
#[cfg(test)]
pub fn propose(store:&Store,world:&str,input:ProposalInput,terminal:Option<&str>)->Result<Proposal>{
    propose_with_art(store,world,input,terminal,None)
}
pub fn propose_with_art(store:&Store,world:&str,input:ProposalInput,terminal:Option<&str>,art_path:Option<&Path>)->Result<Proposal>{
    input.appearance.validate()?;
    anyhow::ensure!(!input.pane.is_empty()&&input.pane.len()<=100&&!input.pane.contains(['\n','\r']),"Invalid architect pane");
    anyhow::ensure!(!input.label.trim().is_empty()&&input.label.len()<=120&&!input.label.contains(['\n','\r']),"Proposal label must be one line of at most 120 characters");
    let dir=world_dir(store,world)?;let _guard=lock(&dir)?;let path=proposal_path(&dir,&input.id)?;
    if path.exists(){let previous=read_proposal(&path)?;anyhow::ensure!(previous.pane==input.pane&&previous.label==input.label&&previous.appearance==input.appearance,"Proposal ID belongs to different details");if let Some(art)=&previous.appearance.wall_art{asset(store,world,art)?;}return Ok(previous)}
    let known=store.world(world)?;
    anyhow::ensure!(input.appearance.placements.iter().all(|placement|known.rooms.iter().any(|room|room.workspace_id==placement.workspace&&room.archived_at.is_none())),"Office plan references a department that is not active in this world");
    anyhow::ensure!(input.appearance.wall_art.is_some()==art_path.is_some(),"A wall-art proposal needs a PNG path");
    if let Some(id)=input.appearance.wall_art.as_deref(){
        anyhow::ensure!(id==input.id,"Wall art must belong to this proposal");
        let bytes=read_png(art_path.expect("checked wall-art path"))?;
        let target=asset_path(&dir,id)?;fs::create_dir_all(target.parent().expect("asset has parent"))?;private_write(&target,&bytes)?;
    }
    let proposal=Proposal{id:input.id,pane:input.pane,terminal:terminal.unwrap_or("").into(),label:input.label,appearance:input.appearance,base_revision:read_active(&dir)?.revision,state:"pending".into(),created_at:chrono::Utc::now().timestamp_millis()};
    fs::create_dir_all(path.parent().expect("proposal has parent"))?;
    save(&path,&proposal)?;
    Ok(proposal)
}
pub fn apply(store:&Store,world:&str,id:&str)->Result<Active>{
    let dir=world_dir(store,world)?;let _guard=lock(&dir)?;let path=proposal_path(&dir,id)?;
    let mut proposal=read_proposal(&path)?;let current=read_active(&dir)?;
    if current.source_proposal.as_deref()==Some(id){if proposal.state!="applied"{proposal.state="applied".into();save(&path,&proposal)?}return Ok(current)}
    anyhow::ensure!(proposal.state=="pending","Proposal is no longer pending");
    if let Some(art)=&proposal.appearance.wall_art{asset(store,world,art)?;}
    anyhow::ensure!(proposal.base_revision==current.revision,"Office appearance changed since this proposal was created; review a new proposal");
    save_history(&dir,&current)?;
    let active=Active{revision:Uuid::new_v4().to_string(),appearance:proposal.appearance.clone(),source_proposal:Some(id.into())};
    save(&dir.join("appearance.json"),&active)?;
    proposal.state="applied".into();save(&path,&proposal)?;
    Ok(active)
}
pub fn restore(store:&Store,world:&str,input:RestoreInput)->Result<Active>{
    let dir=world_dir(store,world)?;let _guard=lock(&dir)?;
    let current=read_active(&dir)?;
    anyhow::ensure!(current.revision==input.expected_revision,"Office appearance changed; refresh before restoring");
    anyhow::ensure!(current.revision!=input.revision,"That appearance is already active");
    let path=history_path(&dir,&input.revision)?;
    let previous=if input.revision=="default"&&!path.exists(){Active::default()}else{read_active_file(&path).context("Saved appearance revision is unavailable")?};
    if let Some(art)=&previous.appearance.wall_art{asset(store,world,art)?;}
    anyhow::ensure!(previous.revision==input.revision,"Saved appearance revision does not match its file");
    save_history(&dir,&current)?;
    let restored=Active{revision:Uuid::new_v4().to_string(),appearance:previous.appearance,source_proposal:None};
    save(&dir.join("appearance.json"),&restored)?;
    Ok(restored)
}
pub fn reject(store:&Store,world:&str,id:&str)->Result<Proposal>{
    let dir=world_dir(store,world)?;let _guard=lock(&dir)?;let path=proposal_path(&dir,id)?;
    let mut proposal=read_proposal(&path)?;
    anyhow::ensure!(proposal.state!="applied","An applied proposal cannot be rejected");
    if proposal.state=="pending"{proposal.state="rejected".into();save(&path,&proposal)?}
    Ok(proposal)
}

#[cfg(test)]mod tests{
    #[test]
    fn room_styles_and_looks_stay_inside_the_catalogue(){
        let mut plan=Appearance{rooms:vec![RoomStyle{workspace:"w1".into(),rug:"moss".into(),decor:vec!["sofa".into()]}],looks:vec![WorkerLook{terminal:"t1".into(),person:"exec_f1".into()}],..Appearance::default()};
        assert!(plan.validate().is_ok());
        plan.rooms[0].decor.push("spaceship".into());assert!(plan.validate().is_err());
        plan.rooms[0].decor.pop();plan.looks[0].person="robot".into();assert!(plan.validate().is_err());
        plan.looks[0].person="exec_f1".into();plan.rooms.push(plan.rooms[0].clone());assert!(plan.validate().is_err());
    }

    use super::*;
    #[test]fn bounded_room_plan_keeps_existing_departments_and_rejects_unknown_ones(){
        let root=tempfile::tempdir().unwrap();let store=Store::open(root.path().join("littlehq")).unwrap();let world=store.create_world("Sample","sample").unwrap();
        store.reconcile_rooms(&world.id,&["w1".into(),"w2".into()]).unwrap();
        let id=Uuid::new_v4().to_string();
        let placements=vec![RoomPlacement{workspace:"w2".into(),wing:"left".into()},RoomPlacement{workspace:"w1".into(),wing:"right".into()}];
        let proposal=ProposalInput{id:id.clone(),pane:"w1:p1".into(),label:"Rearranged".into(),appearance:Appearance{placements:placements.clone(),..Appearance::default()}};
        propose(&store,&world.id,proposal,None).unwrap();
        assert_eq!(apply(&store,&world.id,&id).unwrap().appearance.placements,placements);
        let invalid=Appearance{placements:vec![RoomPlacement{workspace:"w9".into(),wing:"left".into()}],..Appearance::default()};
        assert!(propose(&store,&world.id,ProposalInput{id:Uuid::new_v4().to_string(),pane:"w1:p1".into(),label:"Unknown".into(),appearance:invalid},None).is_err());
        let repeated=Appearance{placements:vec![placements[0].clone(),placements[0].clone()],..Appearance::default()};
        assert!(repeated.validate().is_err());
    }
    #[test]fn local_wall_art_is_copied_for_preview_and_approval(){
        let root=tempfile::tempdir().unwrap();let store=Store::open(root.path().join("littlehq")).unwrap();let world=store.create_world("Sample","sample").unwrap();
        let id=Uuid::new_v4().to_string();let source=root.path().join("art.png");
        let mut png=b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();png.extend_from_slice(&320u32.to_be_bytes());png.extend_from_slice(&240u32.to_be_bytes());png.extend_from_slice(&[8,2,0,0,0,0,0,0,0]);
        fs::write(&source,&png).unwrap();
        let proposal=ProposalInput{id:id.clone(),pane:"w1:p1".into(),label:"Custom art".into(),appearance:Appearance{wall_art:Some(id.clone()),..Appearance::default()}};
        propose_with_art(&store,&world.id,proposal.clone(),None,Some(&source)).unwrap();
        fs::remove_file(&source).unwrap();
        assert_eq!(asset(&store,&world.id,&id).unwrap(),png);
        assert_eq!(propose_with_art(&store,&world.id,proposal,None,Some(&source)).unwrap().id,id);
        assert_eq!(apply(&store,&world.id,&id).unwrap().appearance.wall_art.as_deref(),Some(id.as_str()));
        assert!(asset(&store,&world.id,"../elsewhere").is_err());
    }
    #[test]fn older_appearance_keeps_city_view(){
        let old:Appearance=serde_json::from_str(r#"{"version":1,"palette":"sage","greenery":"calm"}"#).unwrap();
        assert_eq!(old.view,"city");old.validate().unwrap();
        assert!(Appearance{view:"outside".into(),..old}.validate().is_err());
    }
    #[test]fn proposal_requires_review_and_refuses_stale_apply(){
        let root=tempfile::tempdir().unwrap();let store=Store::open(root.path().join("littlehq")).unwrap();
        let world=store.create_world("Sample","sample").unwrap();
        let first=ProposalInput{id:Uuid::new_v4().to_string(),pane:"w1:p1".into(),label:"Warm office".into(),appearance:Appearance{version:1,palette:"sunset".into(),greenery:"lush".into(),view:"coast".into(),wall_art:None,placements:Vec::new(),rooms:vec![RoomStyle{workspace:"w1".into(),rug:"moss".into(),decor:vec!["plants".into(),"bookshelf".into()]}],looks:vec![WorkerLook{terminal:"t1".into(),person:"eng_f2".into()}]}};
        let first_id=first.id.clone();let saved=propose(&store,&world.id,first,None).unwrap();
        assert_eq!(saved.base_revision,"default");assert_eq!(list(&store,&world.id).unwrap().active.appearance.palette,"sage");
        let active=apply(&store,&world.id,&first_id).unwrap();assert_eq!(active.appearance.palette,"sunset");assert_eq!(active.appearance.view,"coast");
        assert_eq!(apply(&store,&world.id,&first_id).unwrap().revision,active.revision);
        assert_eq!(list(&store,&world.id).unwrap().history[0].revision,"default");
        fs::remove_file(root.path().join("littlehq/worlds").join(&world.id).join("appearance-history/default.json")).unwrap();
        assert_eq!(list(&store,&world.id).unwrap().history[0].revision,"default");
        let old=ProposalInput{id:Uuid::new_v4().to_string(),pane:"w1:p1".into(),label:"Old version".into(),appearance:Appearance::default()};
        let old_id=old.id.clone();propose(&store,&world.id,old,None).unwrap();
        let newer=ProposalInput{id:Uuid::new_v4().to_string(),pane:"w1:p1".into(),label:"Night office".into(),appearance:Appearance{version:1,palette:"midnight".into(),greenery:"calm".into(),view:"mountains".into(),wall_art:None,placements:Vec::new(),rooms:Vec::new(),looks:Vec::new()}};
        let newer_id=newer.id.clone();propose(&store,&world.id,newer,None).unwrap();apply(&store,&world.id,&newer_id).unwrap();
        assert!(apply(&store,&world.id,&old_id).unwrap_err().to_string().contains("changed"));
        assert!(root.path().join("littlehq/worlds").join(&world.id).join("appearance-history").join(format!("{}.json",active.revision)).exists());
        assert_eq!(reject(&store,&world.id,&old_id).unwrap().state,"rejected");
        let latest=list(&store,&world.id).unwrap().active;
        assert!(restore(&store,&world.id,RestoreInput{revision:"default".into(),expected_revision:active.revision.clone()}).unwrap_err().to_string().contains("changed"));
        let restored=restore(&store,&world.id,RestoreInput{revision:"default".into(),expected_revision:latest.revision.clone()}).unwrap();
        assert_eq!(restored.appearance,Appearance::default());
        assert_eq!(list(&store,&world.id).unwrap().history.iter().find(|item|item.revision==active.revision).unwrap().appearance.view,"coast");
        assert_eq!(restored.source_proposal,None);
        assert_eq!(list(&store,&world.id).unwrap().history.len(),3);
    }
    #[tokio::test]async fn owner_request_is_submitted_once_to_a_ready_herdr_pane(){
        use std::os::unix::fs::PermissionsExt;
        let root=tempfile::tempdir().unwrap();let store=Store::open(root.path().join("littlehq")).unwrap();let world=store.create_world("Sample","sample").unwrap();
        let log=root.path().join("prompts.txt");let fake=root.path().join("fake-herdr");
        let script=format!("#!/bin/sh\nif [ \"$1\" = '--session' ]; then shift 2; fi\nif [ \"$1\" = 'api' ]; then printf '%s\\n' '{{\"result\":{{\"snapshot\":{{\"panes\":[{{\"pane_id\":\"w1:p1\",\"agent\":\"codex\",\"agent_status\":\"done\"}}]}}}}}}'; else printf '%s\\n' \"$*\" >> '{}'; printf '%s\\n' '{{}}'; fi\n",log.display());
        fs::write(&fake,script).unwrap();fs::set_permissions(&fake,fs::Permissions::from_mode(0o700)).unwrap();
        let herdr=Herdr{binary:fake.to_string_lossy().into(),config:None,state:None};
        let input=RequestInput{id:Uuid::new_v4().to_string(),pane:"w1:p1".into(),brief:"Warm studio".into()};
        assert_eq!(request(&store,&herdr,&world.id,input.clone()).await.unwrap().state,"submitted");
        assert_eq!(request(&store,&herdr,&world.id,input.clone()).await.unwrap().state,"submitted");
        assert_eq!(fs::read_to_string(log).unwrap().matches("agent prompt").count(),1);
        assert_eq!(list(&store,&world.id).unwrap().requests[0].input,input);
        let concurrent=RequestInput{id:Uuid::new_v4().to_string(),pane:"w1:p1".into(),brief:"Calm studio".into()};
        let (left,right)=tokio::join!(request(&store,&herdr,&world.id,concurrent.clone()),request(&store,&herdr,&world.id,concurrent));
        assert_eq!(left.unwrap().state,"submitted");assert_eq!(right.unwrap().state,"submitted");
        assert_eq!(fs::read_to_string(root.path().join("prompts.txt")).unwrap().matches("agent prompt").count(),2);
    }
}
