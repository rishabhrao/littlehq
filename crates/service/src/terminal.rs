use crate::herdr::Herdr;
use axum::extract::ws::{Message, WebSocket};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

// Each bridge owns only a CLI connection. Dropping it detaches without killing the terminal.
pub async fn bridge(socket:WebSocket, herdr:Herdr, session:String, terminal:String, control:bool,cols:u16,rows:u16) {
    let (mut sender,mut receiver)=socket.split();
    let mut command=herdr.command(Some(&session));
    let cols=cols.to_string();let rows=rows.to_string();
    command.args(["terminal","session",if control {"control"} else {"observe"},&terminal,"--cols",&cols,"--rows",&rows]);
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child=match command.spawn() {Ok(child)=>child,Err(error)=>{let _=sender.send(Message::Text(json!({"type":"bridge.error","message":error.to_string()}).to_string().into())).await;return}};
    let mut input=child.stdin.take().unwrap();
    let mut output=BufReader::new(child.stdout.take().unwrap()).lines();
    let mut errors=BufReader::new(child.stderr.take().unwrap()).lines();
    let mut stderr_open=true;
    loop {
        tokio::select! {
            line=output.next_line()=>match line {
                Ok(Some(line))=>if sender.send(Message::Text(line.into())).await.is_err(){break},
                _=>{let _=sender.send(Message::Text(json!({"type":"terminal.closed","reason":"Terminal stream ended"}).to_string().into())).await;break}
            },
            error=errors.next_line(), if stderr_open=>match error {
                Ok(Some(message))=>{let _=sender.send(Message::Text(json!({"type":"bridge.error","message":message}).to_string().into())).await;},
                _=>stderr_open=false,
            },
            message=receiver.next()=>match message {
                Some(Ok(Message::Text(text))) if control=>{
                    if let Ok(value)=serde_json::from_str::<Value>(&text) {
                        if valid_command(&value) {
                            let line=format!("{}\n",value);
                            if input.write_all(line.as_bytes()).await.is_err(){break}
                        }
                    }
                },
                Some(Ok(Message::Close(_)))|None|Some(Err(_))=>break,
                _=>{}
            }
        }
    }
    if control{let _=input.write_all(b"{\"type\":\"terminal.release\"}\n").await;}
    drop(input);
    // Killing the connection process is safe: Herdr's server owns worker processes.
    let _=child.kill().await;
    let _=child.wait().await;
}
fn valid_command(v:&Value)->bool {
    match v["type"].as_str() {
        Some("terminal.input")=>v["text"].as_str().is_some_and(|s|s.len()<=65536) && v.get("bytes").is_none(),
        Some("terminal.resize")=>["cols","rows"].iter().all(|k|v[k].as_u64().is_some_and(|n|(2..=500).contains(&n))),
        Some("terminal.scroll")=>["up","down"].contains(&v["direction"].as_str().unwrap_or("")) && v["lines"].as_u64().is_some_and(|n|(1..=100).contains(&n)),
        Some("terminal.release")=>true,
        _=>false,
    }
}
#[cfg(test)]mod tests{use super::*;#[test]fn rejects_oversized_or_unknown_input(){assert!(!valid_command(&json!({"type":"server.stop"})));assert!(!valid_command(&json!({"type":"terminal.resize","cols":0,"rows":30})));assert!(valid_command(&json!({"type":"terminal.input","text":"hello"})));}}
