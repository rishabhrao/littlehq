use anyhow::{Context, Result};
use serde_json::Value;
use std::{process::Stdio, time::Duration};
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
    pub async fn snapshot(&self, session:&str)->Result<Value> {
        let output=self.json(Some(session), &["api","snapshot"]).await?;
        output.get("result").and_then(|r|r.get("snapshot")).cloned().context("Herdr snapshot missing")
    }
}
