use crate::{herdr::Herdr,store::Store};
use anyhow::{Context,Result};
use serde::{Deserialize,Serialize};
use serde_json::Value;
use std::{path::PathBuf,time::Duration};

#[derive(Deserialize)]
pub struct HireInput {
    pub workspace: Option<String>,
    pub name: String,
    pub kind: String,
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

fn created_id<'a>(value:&'a Value,entity:&str,key:&str)->Result<&'a str>{
    value["result"][entity][key].as_str().with_context(||format!("Herdr did not return the new {entity} {key}"))
}

pub async fn hire(store:&Store,herdr:&Herdr,world_id:&str,input:HireInput)->Result<HireResult>{
    let world=store.world(world_id)?;
    anyhow::ensure!(input.name.len()<=32&&input.name.chars().next().is_some_and(|c|c.is_ascii_lowercase())&&input.name.chars().all(|c|c.is_ascii_lowercase()||c.is_ascii_digit()||c=='_'||c=='-'),"Agent name must be 1–32 lowercase letters, digits, hyphens or underscores, starting with a letter");
    anyhow::ensure!(["codex","claude"].contains(&input.kind.as_str()),"Choose Codex or Claude");
    anyhow::ensure!(!input.task.trim().is_empty()&&input.task.len()<=20_000,"Task must be 1–20,000 characters");
    anyhow::ensure!(input.goal.trim().len()<=240&&!input.goal.contains(['\n','\r']),"Goal must be one line of at most 240 characters");
    let cwd=PathBuf::from(&input.cwd).canonicalize().context("Working directory does not exist")?;
    anyhow::ensure!(cwd.is_dir(),"Working directory must be a directory");
    let cwd=cwd.to_str().context("Working directory must be UTF-8")?;
    let snapshot=herdr.snapshot(&world.session).await?;
    anyhow::ensure!(!snapshot["agents"].as_array().is_some_and(|agents|agents.iter().any(|agent|agent["name"]==input.name)),"Agent name is already in use");

    let new_room=input.workspace.as_deref().is_none_or(str::is_empty);
    let (workspace_id,pane_id)=if let Some(existing)=input.workspace.as_deref().filter(|id|!id.is_empty()) {
        anyhow::ensure!(snapshot["workspaces"].as_array().is_some_and(|spaces|spaces.iter().any(|space|space["workspace_id"]==existing)),"Workspace is not in this Herdr session");
        let result=herdr.json(Some(&world.session),&["tab","create","--workspace",&existing,"--cwd",cwd,"--label",&input.name,"--no-focus"]).await?;
        (existing.to_owned(),created_id(&result,"root_pane","pane_id")?.to_owned())
    }else{
        let label=input.goal.trim();
        anyhow::ensure!(!label.is_empty()&&label.len()<=100,"New department goal must be 1–100 characters");
        let result=herdr.json(Some(&world.session),&["workspace","create","--cwd",cwd,"--label",label,"--no-focus"]).await?;
        (created_id(&result,"workspace","workspace_id")?.to_owned(),created_id(&result,"root_pane","pane_id")?.to_owned())
    };
    store.reconcile_rooms(world_id,&[workspace_id.clone()])?;
    if new_room {store.room_goal(world_id,&workspace_id,&input.goal)?;}
    herdr.json_timeout(Some(&world.session),&["agent","start",&input.name,"--kind",&input.kind,"--pane",&pane_id],Duration::from_secs(90)).await
        .with_context(||format!("Workspace {workspace_id}, pane {pane_id} were created, but the agent did not start; inspect the shell pane before retrying"))?;
    let goal=store.world(world_id)?.rooms.into_iter().find(|room|room.workspace_id==workspace_id).map(|room|room.goal).unwrap_or_default();
    let prompt=if goal.is_empty(){input.task.clone()}else{format!("Department goal: {goal}\n\nFirst task:\n{}",input.task.trim())};
    herdr.json(Some(&world.session),&["agent","prompt",&input.name,&prompt]).await
        .with_context(||format!("Agent {} started in pane {pane_id}, but the task was not submitted; visit the pane to continue",input.name))?;
    Ok(HireResult{workspace_id,pane_id,agent:input.name,task_submitted:true})
}
