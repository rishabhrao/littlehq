use anyhow::{Context, Result};
use serde_json::{json,Value};
use std::{collections::HashMap,process::Stdio, time::Duration};
use tokio::process::Command;

#[derive(Clone)]
pub struct Herdr { pub binary: String, pub config: Option<String>, pub state: Option<String> }
impl Herdr {
    pub fn command(&self, session: Option<&str>) -> Command {
        let mut command=Command::new(&self.binary);
        if let Some(session)=session { if session!="default" {command.args(["--session",session]);} }
        // Never inherit another pane's implicit routing context.
        for key in ["HERDR_SOCKET_PATH","HERDR_WORKSPACE_ID","HERDR_TAB_ID","HERDR_PANE_ID","HERDR_ENV"] { command.env_remove(key); }
        if let Some(config)=&self.config {command.env("XDG_CONFIG_HOME",config);}
        if let Some(state)=&self.state {command.env("XDG_STATE_HOME",state);}
        command.kill_on_drop(true);
        command
    }
    pub async fn json(&self, session: Option<&str>, args: &[&str]) -> Result<Value> {
        self.json_timeout(session,args,Duration::from_secs(8)).await
    }
    pub async fn json_timeout(&self, session: Option<&str>, args: &[&str], timeout:Duration) -> Result<Value> {
        let output=tokio::time::timeout(timeout, self.command(session).args(args).stdin(Stdio::null()).output()).await.context("Herdr command timed out")??;
        anyhow::ensure!(output.status.success(), "Herdr: {}", String::from_utf8_lossy(&output.stderr).chars().take(1200).collect::<String>());
        Ok(serde_json::from_slice(&output.stdout).context("Invalid Herdr JSON")?)
    }
    pub async fn run(&self, session: Option<&str>, args: &[&str]) -> Result<()> {
        let output=tokio::time::timeout(Duration::from_secs(8), self.command(session).args(args).stdin(Stdio::null()).output()).await.context("Herdr command timed out")??;
        anyhow::ensure!(output.status.success(), "Herdr: {}", String::from_utf8_lossy(&output.stderr).chars().take(1200).collect::<String>());
        Ok(())
    }
    pub async fn snapshot(&self, session:&str)->Result<Value> {
        let output=self.json(Some(session), &["api","snapshot"]).await?;
        let snapshot=output.get("result").and_then(|r|r.get("snapshot")).cloned().context("Herdr snapshot missing")?;
        Ok(with_pane_display_fields(snapshot))
    }
}

fn with_pane_display_fields(mut snapshot:Value)->Value{
    let agents:HashMap<String,String>=snapshot["agents"].as_array().into_iter().flatten().filter_map(|agent|Some((agent["pane_id"].as_str()?.to_owned(),agent["agent"].as_str()?.to_owned()))).collect();
    let names:HashMap<String,String>=snapshot["agents"].as_array().into_iter().flatten().filter_map(|agent|Some((agent["pane_id"].as_str()?.to_owned(),agent["name"].as_str()?.to_owned()))).collect();
    let tabs:HashMap<String,String>=snapshot["tabs"].as_array().into_iter().flatten().filter_map(|tab|Some((tab["tab_id"].as_str()?.to_owned(),tab["label"].as_str()?.to_owned()))).collect();
    if let Some(panes)=snapshot["panes"].as_array_mut(){for pane in panes{
        if let Some(object)=pane.as_object_mut(){
            if !object.contains_key("agent"){if let Some(name)=object.get("pane_id").and_then(Value::as_str).and_then(|id|agents.get(id)){object.insert("agent".into(),Value::String(name.clone()));}}
            if !object.contains_key("name"){if let Some(name)=object.get("pane_id").and_then(Value::as_str).and_then(|id|names.get(id)){object.insert("name".into(),Value::String(name.clone()));}}
            if !object.contains_key("label"){if let Some(label)=object.get("tab_id").and_then(Value::as_str).and_then(|id|tabs.get(id)){object.insert("label".into(),Value::String(label.clone()));}}
            if !object.contains_key("title"){if let Some(title)=object.get("terminal_title_stripped").and_then(Value::as_str){object.insert("title".into(),Value::String(title.to_owned()));}}
        }
    }}
    // Herdr names a workspace after its folder; a bare home folder shows as "~", which reads as noise on a department sign.
    if let Some(spaces)=snapshot["workspaces"].as_array_mut(){for space in spaces{if space["label"]=="~"{space["label"]=json!("Home");}}}
    snapshot
}

#[cfg(test)]mod tests{
    use super::*;
    use serde_json::json;
    #[test]fn joins_real_herdr_agent_and_tab_rows_into_pane_display_fields(){
        let snapshot=json!({"agents":[{"pane_id":"w1:p1","agent":"codex"}],"tabs":[{"tab_id":"w1:t1","label":"Implementation"}],"panes":[{"pane_id":"w1:p1","tab_id":"w1:t1","terminal_title_stripped":"Working","agent_status":"working"},{"pane_id":"w1:p2","tab_id":"w1:t1","terminal_title_stripped":"Shell","agent_status":"idle"}]});
        let joined=with_pane_display_fields(snapshot);
        assert_eq!(joined["panes"][0]["agent"],"codex");assert_eq!(joined["panes"][0]["label"],"Implementation");assert_eq!(joined["panes"][0]["title"],"Working");
        assert!(joined["panes"][1].get("agent").is_none());
    }
}
