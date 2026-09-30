use crate::{herdr::Herdr,store::{private_write,report_guide,Store}};
use anyhow::{Context,Result};
use serde::{Deserialize,Serialize};
use serde_json::Value;
use std::{fs,path::PathBuf,time::Duration};
use uuid::Uuid;

#[derive(Clone,Deserialize,Serialize,PartialEq)]
pub struct HireInput {
    pub request_id: String,
    pub workspace: Option<String>,
    #[serde(default)] pub continue_from: Option<String>,
    pub name: String,
    pub kind: String,
    #[serde(default)] pub role: Option<String>,
    pub cwd: String,
    pub goal: String,
    pub task: String,
}

#[derive(Serialize)]
pub struct HireResult {
    pub workspace_id: String,
    pub pane_id: String,
    pub agent: String,
    pub task_submitted: bool,
}

#[derive(Deserialize,Serialize)]
struct Receipt {
    input:HireInput,
    state:String,
    workspace_id:Option<String>,
    pane_id:Option<String>,
}

fn receipt_path(store:&Store,world:&str,request_id:&str)->Result<PathBuf>{
    let parsed=Uuid::parse_str(request_id).context("Invalid hire request ID")?;
    anyhow::ensure!(parsed.to_string()==request_id,"Hire request ID must be a canonical lowercase UUID");
    Ok(store.root.join("worlds").join(world).join("hires").join(format!("{request_id}.json")))
}
fn save(path:&PathBuf,receipt:&Receipt)->Result<()>{private_write(path,&serde_json::to_vec_pretty(receipt)?)}

async fn lock_hires(path:&PathBuf)->Result<fs::File>{
    let dir=path.parent().context("Hire receipt has no directory")?;
    fs::create_dir_all(dir)?;
    let lock_path=dir.join(".lock");
    tokio::task::spawn_blocking(move||{
        let file=fs::OpenOptions::new().read(true).write(true).create(true).open(lock_path)?;
        file.lock()?;
        Ok::<_,std::io::Error>(file)
    }).await.context("Hire lock task failed")?.context("Could not lock hire receipts")
}

fn created_id<'a>(value:&'a Value,entity:&str,key:&str)->Result<&'a str>{
    value["result"][entity][key].as_str().with_context(||format!("Herdr did not return the new {entity} {key}"))
}

pub const ROLES:[&str;2]=["architect","worklog"];
pub fn role_name(role:&str)->&'static str{match role{"architect"=>"architect","worklog"=>"Worklog specialist",_=>"specialist"}}

pub async fn hire(store:&Store,herdr:&Herdr,world_id:&str,mut input:HireInput)->Result<HireResult>{
    // Friendly names like "Aria Chen" become the Herdr-safe "aria-chen" instead of an error.
    input.name=input.name.trim().to_lowercase().split_whitespace().collect::<Vec<_>>().join("-");
    let world=store.world(world_id)?;
    let path=receipt_path(store,world_id,&input.request_id)?;
    let _lock=lock_hires(&path).await?;
    if path.exists(){
        let previous:Receipt=serde_json::from_slice(&fs::read(&path)?)?;
        anyhow::ensure!(previous.input==input,"Hire request ID belongs to different details");
        if previous.state=="prompt_submitted" {
            return Ok(HireResult{workspace_id:previous.workspace_id.context("Hire receipt missing workspace")?,pane_id:previous.pane_id.context("Hire receipt missing pane")?,agent:input.name,task_submitted:true})
        }
        if ["layout_created","agent_started"].contains(&previous.state.as_str()) {return resume(store,herdr,world_id,&world.session,&path,previous).await}
        anyhow::bail!("Hire request may have changed Herdr (state: {}{}). Inspect the session before starting another request",previous.state,previous.pane_id.map(|pane|format!(", pane: {pane}")).unwrap_or_default())
    }
    anyhow::ensure!(input.name.len()<=32&&input.name.chars().next().is_some_and(|c|c.is_ascii_lowercase())&&input.name.chars().all(|c|c.is_ascii_lowercase()||c.is_ascii_digit()||c=='_'||c=='-'),"Agent name must be 1–32 lowercase letters, digits, hyphens or underscores, starting with a letter");
    anyhow::ensure!(["codex","claude"].contains(&input.kind.as_str()),"Choose Codex or Claude");
    anyhow::ensure!(input.role.as_deref().is_none_or(|role|ROLES.contains(&role)),"Unsupported agent role");
    anyhow::ensure!(!input.task.trim().is_empty()&&input.task.len()<=20_000,"Task must be 1–20,000 characters");
    anyhow::ensure!(input.goal.trim().len()<=240&&!input.goal.contains(['\n','\r']),"Goal must be one line of at most 240 characters");
    let cwd=PathBuf::from(&input.cwd).canonicalize().context("Working directory does not exist")?;
    anyhow::ensure!(cwd.is_dir(),"Working directory must be a directory");
    let cwd=cwd.to_str().context("Working directory must be UTF-8")?;
    let snapshot=herdr.snapshot(&world.session).await?;
    anyhow::ensure!(!snapshot["agents"].as_array().is_some_and(|agents|agents.iter().any(|agent|agent["name"]==input.name)),"Agent name is already in use");
    let new_room=input.workspace.as_deref().is_none_or(str::is_empty);
    if let Some(role)=input.role.as_deref(){
        anyhow::ensure!(new_room&&input.continue_from.is_none(),"A {} needs a new dedicated department",role_name(role));
        anyhow::ensure!(!world.rooms.iter().any(|room|room.role.as_deref()==Some(role)&&room.archived_at.is_none()),"This world already has an active {} department",role_name(role));
    }
    let continuation=if let Some(source_id)=input.continue_from.as_deref(){
        anyhow::ensure!(new_room,"A continuation needs a new department");
        let source=world.rooms.iter().find(|room|room.workspace_id==source_id).context("Archived source department not found")?;
        anyhow::ensure!(source.archived_at.is_some()&&!source.handover.trim().is_empty(),"Source department needs an archived handover");
        anyhow::ensure!(!snapshot["workspaces"].as_array().is_some_and(|spaces|spaces.iter().any(|space|space["workspace_id"]==source_id)),"Source department is still live; restore it instead of starting a replacement");
        Some(source.clone())
    }else{None};
    if let Some(existing)=input.workspace.as_deref().filter(|id|!id.is_empty()) {
        anyhow::ensure!(snapshot["workspaces"].as_array().is_some_and(|spaces|spaces.iter().any(|space|space["workspace_id"]==existing)),"Workspace is not in this Herdr session");
        anyhow::ensure!(!world.rooms.iter().any(|room|room.workspace_id==existing&&room.archived_at.is_some()),"Restore this department to the office before hiring into it");
    }else{
        anyhow::ensure!(!input.goal.trim().is_empty()&&input.goal.trim().len()<=100,"New department goal must be 1–100 characters");
    }
    let dir=path.parent().unwrap();fs::create_dir_all(dir)?;
    for entry in fs::read_dir(dir)? {
        let file=entry?.path();
        if file.extension().is_some_and(|extension|extension=="json") {
            let previous:Receipt=serde_json::from_slice(&fs::read(file)?)?;
            anyhow::ensure!(previous.input.name!=input.name,"This agent name belongs to a previous hire request; inspect it before choosing a new name");
        }
    }
    let mut receipt=Receipt{input:input.clone(),state:"preparing".into(),workspace_id:None,pane_id:None};
    save(&path,&receipt)?;

    let (workspace_id,pane_id)=if let Some(existing)=input.workspace.as_deref().filter(|id|!id.is_empty()) {
        let result=herdr.json(Some(&world.session),&["tab","create","--workspace",&existing,"--cwd",cwd,"--label",&input.name,"--no-focus"]).await?;
        (existing.to_owned(),created_id(&result,"root_pane","pane_id")?.to_owned())
    }else{
        let label=input.goal.trim();
        let result=herdr.json(Some(&world.session),&["workspace","create","--cwd",cwd,"--label",label,"--no-focus"]).await?;
        (created_id(&result,"workspace","workspace_id")?.to_owned(),created_id(&result,"root_pane","pane_id")?.to_owned())
    };
    receipt.workspace_id=Some(workspace_id.clone());receipt.pane_id=Some(pane_id.clone());receipt.state="layout_created".into();save(&path,&receipt)?;
    store.reconcile_rooms(world_id,&[workspace_id.clone()])?;
    if new_room {store.room_goal(world_id,&workspace_id,&input.goal)?;if let Some(role)=input.role.as_deref(){store.room_role(world_id,&workspace_id,role)?;}if let Some(source)=&continuation{store.room_continuation(world_id,&workspace_id,&source.workspace_id)?;}}
    finish(store,herdr,world_id,&world.session,&path,receipt,continuation,false).await
}

/// Continues a hire that stopped after its pane was created, for example when the
/// provider held the agent on a startup prompt such as a folder trust check.
async fn resume(store:&Store,herdr:&Herdr,world_id:&str,session:&str,path:&PathBuf,receipt:Receipt)->Result<HireResult>{
    let pane_id=receipt.pane_id.clone().context("Hire receipt missing pane")?;
    let snapshot=herdr.snapshot(session).await?;
    anyhow::ensure!(snapshot["panes"].as_array().is_some_and(|panes|panes.iter().any(|pane|pane["pane_id"]==pane_id.as_str())),"Pane {pane_id} from this hire request is gone; start a new hire request with a new request ID and name");
    let agent=snapshot["agents"].as_array().and_then(|agents|agents.iter().find(|agent|agent["pane_id"]==pane_id.as_str()));
    if let Some(agent)=agent {anyhow::ensure!(agent["interactive_ready"]==true,"Agent in pane {pane_id} is still not ready (status: {}); answer any startup prompt in that pane, then rerun this hire request with the same request ID",agent["agent_status"].as_str().unwrap_or("unknown"))}
    let continuation=match receipt.input.continue_from.as_deref(){
        Some(source_id)=>Some(store.world(world_id)?.rooms.into_iter().find(|room|room.workspace_id==source_id).context("Archived source department not found")?),
        None=>None,
    };
    finish(store,herdr,world_id,session,path,receipt,continuation,agent.is_some()).await
}

async fn finish(store:&Store,herdr:&Herdr,world_id:&str,session:&str,path:&PathBuf,mut receipt:Receipt,continuation:Option<crate::store::RoomProfile>,running:bool)->Result<HireResult>{
    let input=receipt.input.clone();
    let workspace_id=receipt.workspace_id.clone().context("Hire receipt missing workspace")?;let pane_id=receipt.pane_id.clone().context("Hire receipt missing pane")?;
    if receipt.state=="layout_created" {
        if !running {
            // A brand-new pane's shell may still be loading (slow shell startup); Herdr then refuses to start the agent.
            // Try again a few times before asking the owner to look.
            let mut attempt=0;
            loop{
                attempt+=1;
                match herdr.json_timeout(Some(session),&["agent","start",&input.name,"--kind",&input.kind,"--pane",&pane_id],Duration::from_secs(90)).await{
                    Ok(_)=>break,
                    Err(_) if attempt<4&&!cfg!(test)=>tokio::time::sleep(Duration::from_millis(1500*attempt)).await,
                    Err(error)=>return Err(error).with_context(||format!("Workspace {workspace_id}, pane {pane_id} were created, but the agent did not start. It may be waiting on a startup prompt such as a folder trust check; answer it in that pane, then rerun this hire request with the same request ID")),
                }
            }
        }
        receipt.state="agent_started".into();save(path,&receipt)?;
    }
    let goal=store.world(world_id)?.rooms.into_iter().find(|room|room.workspace_id==workspace_id).map(|room|room.goal).unwrap_or_default();
    let mut task=if goal.is_empty(){input.task.clone()}else{format!("Department goal: {goal}\n\nFirst task:\n{}",input.task.trim())};
    if let Some(source)=continuation {task=format!("This is a new worker continuing archived Little HQ department {}. Inspect the project before acting; do not assume the previous agent process or conversation was resumed.\n\nOwner handover:\n{}\n\n{task}",source.workspace_id,source.handover)}
    if input.role.as_deref()==Some("architect"){
        let quote=|value:&str|format!("'{}'",value.replace('\'',"'\\''"));
        let executable=quote(&std::env::current_exe()?.to_string_lossy());let data_dir=quote(&store.root.to_string_lossy());
        task.push_str(&format!("\n\nYour Little HQ role is the office architect. You have a visible Herdr pane in a dedicated department. To propose a bounded look for owner preview, run {executable} --data-dir {data_dir} appearance-propose --world {world_id} --pane {pane_id} --id <new-UUID> --label '<short description>' --palette sage|sunset|midnight --greenery calm|lush --view city|mountains|coast [--wall-art /absolute/path/to/art.png] [--room w1:left --room w2:right]. Repeated --room arguments arrange live departments front to back on a left or right wing; omit any room that should keep default placement. The optional wall art must be a local PNG of at most 2 MB and 2048 pixels per side; Little HQ copies it for owner preview. You can also dress each department with repeated --room-style <workspace-id>=<rug>[:decor,decor] (rug: slate|sand|moss|clay|navy|plum; up to four of plants, bookshelf, sofa, lamp, art, trophy, coffee, whiteboard) and give workers a look with repeated --look <terminal-id>=<person> (eng_f2, eng_f3, eng_m2, eng_m4, exec_f1, exec_f4, exec_m1, exec_m3). Read workspace and terminal IDs from the office briefing. Think like an interior designer: each department's dressing should suit its goal, and the whole office should feel coherent. Choose one value for each option, not the pipe-separated lists. Reuse the UUID on retries. This saves a proposal but does not apply it; only the owner can approve it. Keep identities, terminal connections, and boards untouched for cosmetic work. Explain your design in your visible pane."));
    }
    if input.role.as_deref()==Some("worklog"){
        let (binary,library)=crate::worklog::Worklog::new().locations();
        task.push_str(&format!("\n\nYour Little HQ role is the Worklog specialist, in a visible Herdr pane in a dedicated department. The owner's recordings are read through the Worklog CLI at {binary} (library {library}); use it read-only and only for time ranges the owner asks about. Turn what was said into numbered actionables, decisions, suggestions and open questions, each with its time and source, and say plainly when something was ambiguous or missing. Send the result to the owner with the report command below (kind review), never by creating tasks or messaging anyone yourself. The owner selects and edits actionables in Little HQ's Worklog review before anything reaches a board."));
    }
    let prompt=format!("{task}\n\n{}",report_guide(store,world_id,&pane_id)?);
    herdr.json(Some(session),&["agent","prompt",&pane_id,&prompt]).await
        .with_context(||format!("Agent {} started in pane {pane_id}, but the task was not submitted; visit the pane to continue",input.name))?;
    receipt.state="prompt_submitted".into();save(path,&receipt)?;
    Ok(HireResult{workspace_id,pane_id,agent:input.name,task_submitted:true})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn architect_hire_creates_a_tagged_room_and_sends_proposal_guide(){
        use std::os::unix::fs::PermissionsExt;
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();
        let world=store.create_world("Studio","lab").unwrap();let log=temp.path().join("architect-prompt.txt");
        let fake=temp.path().join("fake-herdr");
        let script=format!("#!/bin/sh\nif [ \"$1\" = '--session' ]; then shift 2; fi\ncase \"$1 $2\" in\n 'api snapshot') printf '%s\\n' '{{\"result\":{{\"snapshot\":{{\"agents\":[],\"workspaces\":[],\"panes\":[]}}}}}}';;\n 'workspace create') printf '%s\\n' '{{\"result\":{{\"workspace\":{{\"workspace_id\":\"w2\"}},\"root_pane\":{{\"pane_id\":\"w2:p1\"}}}}}}';;\n 'agent start') printf '%s\\n' '{{}}';;\n 'agent prompt') printf '%s\\n' \"$*\" > '{}'; printf '%s\\n' '{{}}';;\n *) exit 1;;\nesac\n",log.display());
        fs::write(&fake,script).unwrap();fs::set_permissions(&fake,fs::Permissions::from_mode(0o700)).unwrap();
        let herdr=Herdr{binary:fake.to_string_lossy().into(),config:None,state:None};
        let input=HireInput{request_id:Uuid::new_v4().to_string(),workspace:None,continue_from:None,name:"architect".into(),kind:"codex".into(),role:Some("architect".into()),cwd:temp.path().to_string_lossy().into(),goal:"Design this office".into(),task:"Propose a look".into()};
        let result=hire(&store,&herdr,&world.id,input).await.unwrap();
        assert_eq!(result.pane_id,"w2:p1");
        assert_eq!(store.world(&world.id).unwrap().rooms[0].role.as_deref(),Some("architect"));
        let prompt=fs::read_to_string(log).unwrap();
        assert!(prompt.contains("appearance-propose")&&prompt.contains("--pane w2:p1")&&prompt.contains("owner preview"));
    }
    #[tokio::test]
    async fn worklog_hire_creates_a_tagged_room_and_sends_read_only_guide(){
        use std::os::unix::fs::PermissionsExt;
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();
        let world=store.create_world("Studio","lab").unwrap();let log=temp.path().join("worklog-prompt.txt");
        let fake=temp.path().join("fake-herdr");
        let script=format!("#!/bin/sh\nif [ \"$1\" = '--session' ]; then shift 2; fi\ncase \"$1 $2\" in\n 'api snapshot') printf '%s\\n' '{{\"result\":{{\"snapshot\":{{\"agents\":[],\"workspaces\":[],\"panes\":[]}}}}}}';;\n 'workspace create') printf '%s\\n' '{{\"result\":{{\"workspace\":{{\"workspace_id\":\"w2\"}},\"root_pane\":{{\"pane_id\":\"w2:p1\"}}}}}}';;\n 'agent start') printf '%s\\n' '{{}}';;\n 'agent prompt') printf '%s\\n' \"$*\" > '{}'; printf '%s\\n' '{{}}';;\n *) exit 1;;\nesac\n",log.display());
        fs::write(&fake,script).unwrap();fs::set_permissions(&fake,fs::Permissions::from_mode(0o700)).unwrap();
        let herdr=Herdr{binary:fake.to_string_lossy().into(),config:None,state:None};
        let input=HireInput{request_id:Uuid::new_v4().to_string(),workspace:None,continue_from:None,name:"worklog".into(),kind:"codex".into(),role:Some("worklog".into()),cwd:temp.path().to_string_lossy().into(),goal:"Design this office".into(),task:"Propose a look".into()};
        let result=hire(&store,&herdr,&world.id,input).await.unwrap();
        assert_eq!(result.pane_id,"w2:p1");
        assert_eq!(store.world(&world.id).unwrap().rooms[0].role.as_deref(),Some("worklog"));
        let prompt=fs::read_to_string(log).unwrap();
        assert!(prompt.contains("Worklog specialist")&&prompt.contains("read-only")&&prompt.contains("w2:p1"),"{prompt}");
    }
    #[tokio::test]
    async fn completed_hire_replay_does_not_call_herdr(){
        let temp=tempfile::tempdir().unwrap();
        let store=Store::open(temp.path().into()).unwrap();
        let world=store.create_world("Test","lab").unwrap();
        let input=HireInput{request_id:Uuid::new_v4().to_string(),workspace:None,continue_from:None,name:"engineer".into(),kind:"codex".into(),role:None,cwd:"/tmp".into(),goal:"Test goal".into(),task:"Test task".into()};
        let path=receipt_path(&store,&world.id,&input.request_id).unwrap();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        save(&path,&Receipt{input:input.clone(),state:"prompt_submitted".into(),workspace_id:Some("w2".into()),pane_id:Some("w2:p1".into())}).unwrap();
        let missing_herdr=Herdr{binary:"/nonexistent-herdr".into(),config:None,state:None};
        let result=hire(&store,&missing_herdr,&world.id,input.clone()).await.unwrap();
        assert_eq!(result.pane_id,"w2:p1");
        let mut changed=input;changed.task="Different task".into();
        assert!(hire(&store,&missing_herdr,&world.id,changed).await.is_err());
    }
    fn stalled_hire(ready:bool)->(tempfile::TempDir,Store,String,HireInput,Herdr,PathBuf){
        use std::os::unix::fs::PermissionsExt;
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();
        let world=store.create_world("Test","lab").unwrap();let log=temp.path().join("resumed-prompt.txt");
        let input=HireInput{request_id:Uuid::new_v4().to_string(),workspace:None,continue_from:None,name:"greeter".into(),kind:"claude".into(),role:None,cwd:temp.path().to_string_lossy().into(),goal:"Greeting".into(),task:"Say hi".into()};
        let path=receipt_path(&store,&world.id,&input.request_id).unwrap();fs::create_dir_all(path.parent().unwrap()).unwrap();
        save(&path,&Receipt{input:input.clone(),state:"layout_created".into(),workspace_id:Some("w3".into()),pane_id:Some("w3:p1".into())}).unwrap();
        let fake=temp.path().join("fake-herdr");
        let script=format!("#!/bin/sh\nif [ \"$1\" = '--session' ]; then shift 2; fi\ncase \"$1 $2\" in\n 'api snapshot') printf '%s\\n' '{{\"result\":{{\"snapshot\":{{\"agents\":[{{\"name\":\"greeter\",\"pane_id\":\"w3:p1\",\"agent_status\":\"{}\",\"interactive_ready\":{ready}}}],\"workspaces\":[{{\"workspace_id\":\"w3\"}}],\"panes\":[{{\"pane_id\":\"w3:p1\"}}]}}}}}}';;\n 'agent prompt') printf '%s\\n' \"$*\" > '{}'; printf '%s\\n' '{{}}';;\n *) exit 1;;\nesac\n",if ready{"idle"}else{"blocked"},log.display());
        fs::write(&fake,script).unwrap();fs::set_permissions(&fake,fs::Permissions::from_mode(0o700)).unwrap();
        (temp,store,world.id,input,Herdr{binary:fake.to_string_lossy().into(),config:None,state:None},log)
    }
    #[tokio::test]
    async fn retry_finishes_a_hire_once_the_stalled_agent_is_ready(){
        let (_temp,store,world,input,herdr,log)=stalled_hire(true);
        let result=hire(&store,&herdr,&world,input.clone()).await.unwrap();
        assert_eq!(result.pane_id,"w3:p1");
        assert!(fs::read_to_string(log).unwrap().contains("agent prompt w3:p1 Say hi"));
        let receipt:Receipt=serde_json::from_slice(&fs::read(receipt_path(&store,&world,&input.request_id).unwrap()).unwrap()).unwrap();
        assert_eq!(receipt.state,"prompt_submitted");
    }
    #[tokio::test]
    async fn retry_explains_an_agent_still_held_on_a_startup_prompt(){
        let (_temp,store,world,input,herdr,log)=stalled_hire(false);
        let error=hire(&store,&herdr,&world,input).await.err().unwrap().to_string();
        assert!(error.contains("still not ready (status: blocked)")&&error.contains("same request ID"),"{error}");
        assert!(!log.exists());
    }
    #[tokio::test]
    async fn different_request_cannot_reuse_name_when_snapshot_lags(){
        use std::os::unix::fs::PermissionsExt;
        let temp=tempfile::tempdir().unwrap();let store=Store::open(temp.path().join("data")).unwrap();
        let world=store.create_world("Test","lab").unwrap();
        let first=HireInput{request_id:Uuid::new_v4().to_string(),workspace:None,continue_from:None,name:"engineer".into(),kind:"codex".into(),role:None,cwd:temp.path().to_string_lossy().into(),goal:"Test goal".into(),task:"Test task".into()};
        let path=receipt_path(&store,&world.id,&first.request_id).unwrap();fs::create_dir_all(path.parent().unwrap()).unwrap();
        save(&path,&Receipt{input:first.clone(),state:"prompt_submitted".into(),workspace_id:Some("w2".into()),pane_id:Some("w2:p1".into())}).unwrap();
        let fake=temp.path().join("fake-herdr");fs::write(&fake,"#!/bin/sh\nprintf '%s\\n' '{\"result\":{\"snapshot\":{\"agents\":[],\"workspaces\":[]}}}'\n").unwrap();
        fs::set_permissions(&fake,fs::Permissions::from_mode(0o700)).unwrap();
        let herdr=Herdr{binary:fake.to_string_lossy().into(),config:None,state:None};
        let mut second=first;second.request_id=Uuid::new_v4().to_string();
        let error=hire(&store,&herdr,&world.id,second).await.err().unwrap().to_string();
        assert!(error.contains("belongs to a previous hire request"));
    }
}
