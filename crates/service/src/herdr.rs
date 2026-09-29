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
    pub async fn text(&self, session: Option<&str>, args: &[&str]) -> Result<String> {
        let output=tokio::time::timeout(Duration::from_secs(8), self.command(session).args(args).stdin(Stdio::null()).output()).await.context("Herdr command timed out")??;
        anyhow::ensure!(output.status.success(), "Herdr: {}", String::from_utf8_lossy(&output.stderr).chars().take(1200).collect::<String>());
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }
    pub async fn snapshot(&self, session:&str)->Result<Value> {
        let output=self.json(Some(session), &["api","snapshot"]).await?;
        let snapshot=output.get("result").and_then(|r|r.get("snapshot")).cloned().context("Herdr snapshot missing")?;
        Ok(with_pane_display_fields(snapshot))
    }
}

// The last thing an agent said, for the card above its head. Claude-style panes mark messages with "⏺";
// otherwise fall back to the last plain lines. Input boxes, status bars and hook lines are skipped.
// What the agent is doing right now, from the newest tool line Claude Code prints ("⏺ Read(...)", "Ran 3 shell
// commands", "Web Search(...)"), so the office can act it out. None when nothing recognisable is recent.
pub fn pane_tool(text:&str)->Option<&'static str>{
    for line in text.lines().rev().take(60){
        let t=line.trim().trim_start_matches('⏺').trim();let lower=t.to_lowercase();
        if lower.starts_with("web search")||lower.starts_with("fetch(")||lower.starts_with("webfetch")||lower.starts_with("searched the web"){return Some("web")}
        if ["update(","write(","edit(","multiedit(","notebookedit("].iter().any(|p|lower.starts_with(p))||lower.starts_with("updated ")||lower.starts_with("wrote "){return Some("editing")}
        if lower.starts_with("bash(")||lower.starts_with("ran ")||lower.starts_with("running "){
            let busy=["test","build","check","cargo","pytest","jest","vitest","make","tsc","lint","compile"].iter().any(|word|lower.contains(word));
            return Some(if busy{"testing"}else{"shell"})
        }
        if ["read(","search(","grep(","glob(","list(","ls("].iter().any(|p|lower.starts_with(p))||lower.starts_with("read ")||lower.starts_with("searched ")||lower.starts_with("listed "){return Some("reading")}
    }
    None
}
pub fn pane_gist(text:&str)->(String,Option<String>){
    let chrome=|line:&str|{let t=line.trim();t.is_empty()||t.starts_with('─')||t.starts_with('❯')||t.starts_with("⏵")||t.starts_with("⎿")||t.contains("bypass permissions")||t.contains(" │ ")||t.starts_with('>')};
    let lines:Vec<&str>=text.lines().collect();
    let activity=lines.iter().rev().take(12).map(|line|line.trim()).find(|t|t.chars().next().is_some_and(|c|"✽✻✶✢·*".contains(c))&&t.contains('…')).map(|t|t.chars().take(80).collect());
    let message=match lines.iter().rposition(|line|line.trim_start().starts_with('⏺')){
        Some(start)=>lines[start..].iter().take_while(|line|!line.trim_start().starts_with("⎿")&&!line.trim_start().starts_with('✻')&&!line.trim_start().starts_with('─')).map(|line|line.trim().trim_start_matches('⏺').trim()).filter(|t|!t.is_empty()&&!(t.chars().next().is_some_and(|c|"✽✻✶✢·*".contains(c))&&t.contains('…'))).collect::<Vec<_>>().join(" "),
        None=>{let kept:Vec<&str>=lines.iter().map(|line|line.trim()).filter(|t|!chrome(t)).collect();kept[kept.len().saturating_sub(3)..].join(" ")}
    };
    // Many owners ask agents for a closing recap; the card only needs the answer before it.
    let message=message.split(" Recap ").next().unwrap_or_default().trim().to_owned();
    (message.chars().take(280).collect(),activity)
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
        assert_eq!(joined["panes"][0]["agent"],"codex");
        let (message,activity)=pane_gist("⏺ Reading files\n  Ran 2 commands\n⏺ Fixed the bug in store.rs.\n  Tests pass.\n  ⎿  Stop says: done\n✻ Cooked for 4s\n────\n❯ \n────\n  repo │ main\n");
        assert_eq!(message,"Fixed the bug in store.rs. Tests pass.");assert!(activity.is_none());
        assert_eq!(pane_gist("$ cargo test\nok\nall good\n").0,"$ cargo test ok all good");
        assert_eq!(pane_tool("⏺ Read(src/main.rs)\n  ⎿ 40 lines\n"),Some("reading"));
        assert_eq!(pane_tool("⏺ Read(a)\n⏺ Update(src/a.rs)\n"),Some("editing"));
        assert_eq!(pane_tool("⏺ Bash(cargo test -p x)\n"),Some("testing"));
        assert_eq!(pane_tool("⏺ Web Search(\"three.js\")\n"),Some("web"));
        assert_eq!(pane_tool("plain output\n"),None);
        let (said,doing)=pane_gist("⏺ Working\n✽ Thinking… (21s)\n");assert_eq!(said,"Working");assert_eq!(doing.as_deref(),Some("✽ Thinking… (21s)"));assert_eq!(joined["panes"][0]["label"],"Implementation");assert_eq!(joined["panes"][0]["title"],"Working");
        assert!(joined["panes"][1].get("agent").is_none());
    }
}
