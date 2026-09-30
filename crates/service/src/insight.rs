// Read-only views across the office: plan limits, per-worker token use, dev servers workers started, and
// terminal search. None of these send input to a pane or start a model conversation.
use crate::herdr::Herdr;
use anyhow::{Context,Result};
use serde_json::{json,Value};
use std::{collections::HashMap,path::PathBuf,process::Stdio,sync::Mutex,time::{Duration,Instant}};
use tokio::{io::{AsyncReadExt,AsyncWriteExt},process::Command};

// ---------- Plan limits ----------
// Claude Code answers a `get_usage` control request with the numbers its /usage screen shows. No prompt is sent,
// so no model runs and nothing is billed; settings, hooks, MCP servers and session files are all disabled.
static LIMITS:Mutex<Option<(Instant,Value)>>=Mutex::new(None);
pub async fn plan_limits()->Value{
    // Good answers are kept two minutes; a failure only 20 seconds, so a fixed sign-in shows up quickly.
    if let Some((at,value))=LIMITS.lock().unwrap().as_ref(){let keep=if value["available"].as_bool().unwrap_or(false){120}else{20};if at.elapsed()<Duration::from_secs(keep){return value.clone()}}
    let value=ask_usage().await.unwrap_or_else(|error|json!({"available":false,"error":error.to_string()}));
    *LIMITS.lock().unwrap()=Some((Instant::now(),value.clone()));
    value
}
async fn ask_usage()->Result<Value>{
    let mut child=Command::new("claude").args(["-p","--input-format","stream-json","--output-format","stream-json","--verbose","--tools","","--setting-sources","","--strict-mcp-config","--disable-slash-commands","--no-session-persistence"])
        .current_dir(std::env::temp_dir()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true).spawn().context("Claude Code is not installed")?;
    let mut stdin=child.stdin.take().context("no stdin")?;
    stdin.write_all(b"{\"type\":\"control_request\",\"request_id\":\"usage\",\"request\":{\"subtype\":\"get_usage\",\"skip_behaviors\":true}}\n").await?;
    let mut stdout=child.stdout.take().context("no stdout")?;
    let read=async{let mut buffer=Vec::new();let mut chunk=[0u8;8192];loop{
        let count=stdout.read(&mut chunk).await?;if count==0{anyhow::bail!("Claude Code closed without an answer")}
        buffer.extend_from_slice(&chunk[..count]);
        // Parse each complete line once, keeping any partial tail for the next read.
        while let Some(end)=buffer.iter().position(|byte|*byte==b'\n'){
            let line:Vec<u8>=buffer.drain(..=end).collect();
            if let Ok(message)=serde_json::from_slice::<Value>(&line){if message["type"]=="control_response"&&message["response"]["request_id"]=="usage"{return Ok(message["response"]["response"].clone())}}
        }
    }};
    let answer=tokio::time::timeout(Duration::from_secs(30),read).await.context("Claude Code did not answer in time")??;
    drop(stdin);let _=child.kill().await;
    let window=|label:&str,raw:&Value|raw["utilization"].as_f64().map(|pct|json!({"label":label,"pct":pct.clamp(0.0,100.0),"resets_at":raw["resets_at"]}));
    let limits=&answer["rate_limits"];
    let windows:Vec<Value>=[window("5h session",&limits["five_hour"]),window("Week",&limits["seven_day"])].into_iter().flatten().collect();
    Ok(json!({"available":answer["rate_limits_available"].as_bool().unwrap_or(false)&&!windows.is_empty(),"plan":answer["subscription_type"],"windows":windows}))
}

// ---------- Tokens per worker ----------
// Claude Code keeps each session as JSONL under ~/.claude/projects/<cwd with non-alphanumerics as '-'>/<session>.jsonl.
// Herdr reports the session ID for Claude panes; usage is summed once per assistant message ID.
pub fn claude_tokens(cwd:&str,session:&str)->Option<Value>{claude_tokens_in(&PathBuf::from(std::env::var_os("HOME")?),cwd,session)}
fn claude_tokens_in(home:&std::path::Path,cwd:&str,session:&str)->Option<Value>{
    if session.is_empty()||!session.chars().all(|c|c.is_ascii_hexdigit()||c=='-'){return None}
    let folder:String=cwd.chars().map(|c|if c.is_ascii_alphanumeric(){c}else{'-'}).collect();
    let path=home.join(".claude/projects").join(folder).join(format!("{session}.jsonl"));
    let text=std::fs::read_to_string(path).ok()?;
    let mut seen=std::collections::HashSet::new();let (mut input,mut output,mut cached,mut turns)=(0u64,0u64,0u64,0u64);
    for line in text.lines(){
        let Ok(entry)=serde_json::from_str::<Value>(line) else{continue};
        if entry["type"]=="user"&&entry["message"]["content"].is_string(){turns+=1}
        let usage=&entry["message"]["usage"];if !usage.is_object(){continue}
        if let Some(id)=entry["message"]["id"].as_str(){if !seen.insert(id.to_owned()){continue}}
        input+=usage["input_tokens"].as_u64().unwrap_or(0)+usage["cache_creation_input_tokens"].as_u64().unwrap_or(0);
        cached+=usage["cache_read_input_tokens"].as_u64().unwrap_or(0);output+=usage["output_tokens"].as_u64().unwrap_or(0);
    }
    Some(json!({"input":input,"cached":cached,"output":output,"turns":turns}))
}
pub fn world_tokens(snapshot:&Value)->Value{
    let mut out=serde_json::Map::new();
    for agent in snapshot["agents"].as_array().into_iter().flatten(){
        if agent["agent"]!="claude"{continue}
        let (Some(terminal),Some(cwd),Some(session))=(agent["terminal_id"].as_str(),agent["cwd"].as_str(),agent["agent_session"]["value"].as_str()) else{continue};
        if let Some(tokens)=claude_tokens(cwd,session){out.insert(terminal.to_owned(),tokens);}
    }
    Value::Object(out)
}

// ---------- Dev servers ----------
// Listening TCP ports on loopback/any, mapped to the pane whose working directory contains the process's directory.
pub async fn services(snapshot:&Value,own_port:u16)->Result<Vec<Value>>{
    let output=Command::new("lsof").args(["-nP","-iTCP","-sTCP:LISTEN","-Fpcn"]).output().await?;
    let listeners=parse_listeners(&String::from_utf8_lossy(&output.stdout),own_port);
    if listeners.is_empty(){return Ok(Vec::new())}
    let pids=listeners.iter().map(|(pid,_,_)|pid.to_string()).collect::<Vec<_>>().join(",");
    let cwd_out=Command::new("lsof").args(["-a","-p",&pids,"-d","cwd","-Fpn"]).output().await?;
    let mut cwds=HashMap::new();let mut current=0u32;
    for line in String::from_utf8_lossy(&cwd_out.stdout).lines(){match field(line){Some(('p',value))=>current=value.parse().unwrap_or(0),Some(('n',value))=>{cwds.insert(current,value.to_owned());},_=>{}}}
    let home=std::env::var("HOME").unwrap_or_default();
    let panes:Vec<&Value>=snapshot["panes"].as_array().map(|panes|panes.iter().collect()).unwrap_or_default();
    let mut found=Vec::new();
    for (pid,command,port) in listeners{
        let Some(dir)=cwds.get(&pid) else{continue};
        // The longest pane directory that contains the server's directory; a bare home folder claims nothing.
        let owner=panes.iter().filter_map(|pane|{let cwd=pane["foreground_cwd"].as_str().or(pane["cwd"].as_str())?;(cwd!=home&&cwd.len()>1&&(dir==cwd||dir.starts_with(&format!("{cwd}/")))).then_some((cwd.len(),*pane))}).max_by_key(|(len,_)|*len).map(|(_,pane)|pane);
        let Some(pane)=owner else{continue};
        let title=page_title(port).await;
        found.push(json!({"port":port,"url":format!("http://127.0.0.1:{port}"),"command":command,"pid":pid,"cwd":dir,"pane":pane["pane_id"],"terminal":pane["terminal_id"],"name":pane["name"].as_str().or(pane["agent"].as_str()).unwrap_or("shell"),"title":title}));
    }
    found.sort_by_key(|entry|entry["port"].as_u64());
    Ok(found)
}
// lsof -F output: one field per line, a one-character tag then the value. Safe on empty or unexpected lines.
fn field(line:&str)->Option<(char,&str)>{let mut chars=line.chars();let tag=chars.next()?;Some((tag,chars.as_str()))}
fn parse_listeners(text:&str,own_port:u16)->Vec<(u32,String,u16)>{
    let (mut pid,mut command)=(0u32,String::new());let mut listeners:Vec<(u32,String,u16)>=Vec::new();
    for line in text.lines(){match field(line){
        Some(('p',value))=>pid=value.parse().unwrap_or(0),
        Some(('c',value))=>command=value.to_owned(),
        Some(('n',value))=>{if let Some(port)=value.rsplit(':').next().and_then(|p|p.parse::<u16>().ok()){if port!=own_port&&!listeners.iter().any(|(p,_,q)|*p==pid&&*q==port){listeners.push((pid,command.clone(),port))}}},
        _=>{}}}
    listeners
}
// Reads only the page title (one GET of "/", 800 ms limit), so the board can say what each server is.
async fn page_title(port:u16)->Option<String>{
    let fetch=async{
        let mut stream=tokio::net::TcpStream::connect(("127.0.0.1",port)).await.ok()?;
        stream.write_all(format!("GET / HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nAccept: text/html\r\n\r\n").as_bytes()).await.ok()?;
        let mut body=Vec::new();let mut chunk=[0u8;4096];
        while body.len()<65_536{let count=stream.read(&mut chunk).await.ok()?;if count==0{break}body.extend_from_slice(&chunk[..count]);}
        let text=String::from_utf8_lossy(&body).to_string();let lower=text.to_lowercase();
        let start=lower.find("<title")?;let open=lower[start..].find('>')?+start+1;let end=lower[open..].find("</title>")?+open;
        Some(text[open..end].trim().chars().take(80).collect::<String>())
    };
    tokio::time::timeout(Duration::from_millis(800),fetch).await.ok().flatten().filter(|title|!title.is_empty())
}

// ---------- Terminal search ----------
pub async fn search(herdr:&Herdr,worlds:&[(String,String,String)],query:&str)->Result<Vec<Value>>{
    let needle=query.trim().to_lowercase();anyhow::ensure!(needle.chars().count()>=2&&needle.len()<=200,"Search for at least two characters");
    use futures_util::StreamExt;
    // Read every pane of every office concurrently (a few at a time), then keep the newest matching lines.
    let mut jobs=Vec::new();
    for (world,name,session) in worlds{
        let Ok(snapshot)=herdr.snapshot(session).await else{continue};
        for pane in snapshot["panes"].as_array().into_iter().flatten(){if pane["pane_id"].is_string(){jobs.push((world.clone(),name.clone(),session.clone(),pane.clone()))}}
    }
    let reads=futures_util::stream::iter(jobs.into_iter().map(|(world,name,session,pane)|{let herdr=herdr.clone();async move{
        let pane_id=pane["pane_id"].as_str().unwrap_or_default().to_owned();
        let text=herdr.text(Some(&session),&["pane","read",&pane_id,"--source","recent-unwrapped","--lines","3000"]).await.ok();
        (world,name,pane,pane_id,text)}})).buffer_unordered(6).collect::<Vec<_>>().await;
    let mut hits=Vec::new();
    for (world,name,pane,pane_id,text) in reads{
        let Some(text)=text else{continue};let lines:Vec<&str>=text.lines().collect();
        for (index,line) in lines.iter().enumerate().rev(){
            if !line.to_lowercase().contains(&needle){continue}
            hits.push(json!({"world":world,"world_name":name,"pane":pane_id,"terminal":pane["terminal_id"],"name":pane["name"].as_str().or(pane["agent"].as_str()).unwrap_or("shell"),"line":line.trim().chars().take(240).collect::<String>(),"from_end":lines.len()-index}));
        }
    }
    hits.sort_by_key(|hit|hit["from_end"].as_u64().unwrap_or(0));hits.truncate(80);
    Ok(hits)
}


#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn listener_parsing_survives_odd_lines_and_skips_own_port(){
        let text="p42\ncnode\nn127.0.0.1:5173\nn*:5173\n\nédd\np7\nclittlehq-service\nn127.0.0.1:43170\n";
        let found=parse_listeners(text,43170);
        assert_eq!(found,vec![(42,"node".to_owned(),5173)]);
        assert_eq!(field(""),None);assert_eq!(field("é1"),Some(('é',"1")));
    }
    #[test]
    fn claude_tokens_sums_each_message_once(){
        let temp=tempfile::tempdir().unwrap();let cwd="/work/app";
        let dir=temp.path().join(".claude/projects/-work-app");std::fs::create_dir_all(&dir).unwrap();
        let line=|id:&str|format!("{{\"type\":\"assistant\",\"message\":{{\"id\":\"{id}\",\"usage\":{{\"input_tokens\":10,\"cache_read_input_tokens\":100,\"output_tokens\":5}}}}}}\n");
        std::fs::write(dir.join("abc-123.jsonl"),format!("{{\"type\":\"user\",\"message\":{{\"content\":\"hi\"}}}}\n{}{}{}",line("m1"),line("m1"),line("m2"))).unwrap();
        let tokens=claude_tokens_in(temp.path(),cwd,"abc-123").unwrap();
        assert_eq!(tokens["output"],10);assert_eq!(tokens["input"],20);assert_eq!(tokens["cached"],200);assert_eq!(tokens["turns"],1);
        assert!(claude_tokens_in(temp.path(),cwd,"../etc").is_none());
    }
}
