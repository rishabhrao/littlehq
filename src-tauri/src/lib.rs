use std::{io::{Read,Write},net::{Ipv4Addr,SocketAddrV4,TcpStream},path::{Path,PathBuf},process::{Command,Stdio},time::Duration};
use tauri::{Manager,WebviewUrl,WebviewWindowBuilder};

fn port_open()->bool {
    TcpStream::connect_timeout(&SocketAddrV4::new(Ipv4Addr::LOCALHOST,43170).into(),Duration::from_millis(150)).is_ok()
}
fn binary_fingerprint(path:&Path)->Result<String,Box<dyn std::error::Error>>{
    let mut file=std::fs::File::open(path)?;let mut buffer=[0u8;8192];let mut value=0xcbf29ce484222325u64;
    loop {let count=file.read(&mut buffer)?;if count==0{break}for byte in &buffer[..count]{value=(value^u64::from(*byte)).wrapping_mul(0x100000001b3)}}
    Ok(format!("{value:016x}"))
}
fn service_response(method:&str,path:&str,token:Option<&str>)->Option<String>{
    let mut stream=TcpStream::connect_timeout(&SocketAddrV4::new(Ipv4Addr::LOCALHOST,43170).into(),Duration::from_millis(200)).ok()?;
    stream.set_read_timeout(Some(Duration::from_millis(500))).ok()?;
    stream.set_write_timeout(Some(Duration::from_millis(500))).ok()?;
    let authorization=token.map(|value|format!("Authorization: Bearer {value}\r\n")).unwrap_or_default();
    write!(stream,"{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:43170\r\n{authorization}Content-Length: 0\r\nConnection: close\r\n\r\n").ok()?;
    let mut response=String::new();stream.read_to_string(&mut response).ok()?;Some(response)
}
// Small HTTP client for the local service; returns (status, body).
fn request(method:&str,path:&str,token:&str,content_type:&str,body:&[u8])->Option<(u16,Vec<u8>)>{
    let mut stream=TcpStream::connect_timeout(&SocketAddrV4::new(Ipv4Addr::LOCALHOST,43170).into(),Duration::from_millis(300)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(3))).ok()?;stream.set_write_timeout(Some(Duration::from_secs(3))).ok()?;
    write!(stream,"{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:43170\r\nAuthorization: Bearer {token}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).ok()?;
    stream.write_all(body).ok()?;
    let mut response=Vec::new();stream.read_to_end(&mut response).ok()?;
    let split=response.windows(4).position(|window|window==b"\r\n\r\n")?;
    let status=std::str::from_utf8(&response[..split]).ok()?.split_whitespace().nth(1)?.parse().ok()?;
    Some((status,response[split+4..].to_vec()))
}
fn post_json(path:&str,token:&str,value:&serde_json::Value){let _=request("POST",path,token,"application/json",value.to_string().as_bytes());}
// Chrome TV relay: this app process owns the Screen Recording permission, so it runs the capture
// helper and forwards window lists and JPEG frames to the local service (memory only).
fn chrome_relay(token:String,helper:PathBuf){
    std::thread::spawn(move||{
        let mut child:Option<(std::process::Child,u32)>=None;let mut failed:Option<u32>=None;let mut trusted_checked=false;
        loop {
            std::thread::sleep(Duration::from_millis(700));
            let Some((200,body))=request("GET","/api/chrome/control",&token,"application/json",&[]) else{continue};
            let Ok(control)=serde_json::from_slice::<serde_json::Value>(&body) else{continue};
            if control["list_requested"]==true{
                match Command::new(&helper).arg("list").output(){
                    Ok(out) if out.status.success()=>{let _=request("POST","/api/chrome/windows",&token,"application/json",&out.stdout);}
                    Ok(out)=>post_json("/api/chrome/status",&token,&serde_json::json!({"state":"error","error":String::from_utf8_lossy(&out.stderr).trim()})),
                    Err(error)=>post_json("/api/chrome/status",&token,&serde_json::json!({"state":"error","error":format!("Capture helper unavailable: {error}")})),
                }
            }
            let wanted=control["wanted"]==true;let window=control["window"].as_u64().map(|id|id as u32);
            if let (true,Some((process,_)))=(wanted,child.as_mut()){
                let mut lines=String::new();
                for event in control["inputs"].as_array().into_iter().flatten(){
                    match event["kind"].as_str(){
                        Some("click")=>lines.push_str(&format!("click {} {}\n",event["u"].as_f64().unwrap_or(0.5),event["v"].as_f64().unwrap_or(0.5))),
                        Some("type")=>lines.push_str(&format!("type {}\n",event["text"].as_str().unwrap_or("").replace(['\n','\r'],"").replace(' ',"\\s"))),
                        Some("key")=>lines.push_str(&format!("key {} {}\n",event["code"].as_u64().unwrap_or(0),event["mods"].as_str().unwrap_or("").replace(' ',""))),
                        _=>{}
                    }
                }
                if !lines.is_empty(){
                    if let Some(stdin)=process.stdin.as_mut(){let _=stdin.write_all(lines.as_bytes());let _=stdin.flush();}
                    if !trusted_checked{trusted_checked=true;if let Ok(out)=Command::new(&helper).arg("trusted").output(){if out.stdout!=b"true"{post_json("/api/chrome/status",&token,&serde_json::json!({"state":"live","error":"To type or click in the mirrored window, allow Little HQ in System Settings → Privacy & Security → Accessibility."}));}}}
                }
            }
            if let Some((process,_))=child.as_mut(){
                if let Ok(Some(status))=process.try_wait(){
                    let mut error=String::new();if let Some(mut stderr)=process.stderr.take(){let _=stderr.read_to_string(&mut error);}
                    let id=child.take().map(|(_,id)|id);
                    if !status.success(){failed=id;post_json("/api/chrome/status",&token,&serde_json::json!({"state":"error","error":if error.trim().is_empty(){"Capture stopped".to_owned()}else{error.trim().to_owned()}}));}
                }
            }
            let current=child.as_ref().map(|(_,id)|*id);
            if !wanted||window!=current{if let Some((mut process,_))=child.take(){let _=process.kill();let _=process.wait();}}
            if !wanted{failed=None;continue}
            if let Some(id)=window.filter(|id|child.is_none()&&failed!=Some(*id)){
                let fps=control["fps"].as_u64().unwrap_or(6).clamp(1,15).to_string();
                match Command::new(&helper).args(["stream",&id.to_string(),&fps,"2560"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn(){
                    Ok(mut process)=>{
                        let mut stdout=process.stdout.take().unwrap();let frame_token=token.clone();
                        std::thread::spawn(move||{let mut header=[0u8;4];loop{if stdout.read_exact(&mut header).is_err(){break}let length=u32::from_be_bytes(header) as usize;if length>8_000_000{break}let mut frame=vec![0u8;length];if stdout.read_exact(&mut frame).is_err(){break}let _=request("POST","/api/chrome/frame",&frame_token,"image/jpeg",&frame);}});
                        post_json("/api/chrome/status",&token,&serde_json::json!({"state":"starting"}));
                        child=Some((process,id));
                    }
                    Err(error)=>{failed=Some(id);post_json("/api/chrome/status",&token,&serde_json::json!({"state":"error","error":format!("Capture helper unavailable: {error}")}));}
                }
            }
        }
    });
}
fn health()->Option<serde_json::Value>{
    let response=service_response("GET","/health",None)?;
    if !response.starts_with("HTTP/1.1 200"){return None}
    serde_json::from_str(response.split_once("\r\n\r\n")?.1).ok()
}
fn service_owned(token:&str)->bool {
    health().is_some_and(|value|value["app"]=="littlehq")
        && service_response("GET","/api/worlds",Some(token)).is_some_and(|response|response.starts_with("HTTP/1.1 200"))
}
fn service_ready(token:&str,expected:&str)->bool {
    health().is_some_and(|value|value["app"]=="littlehq"&&value["binary_fingerprint"]==expected)
        && service_response("GET","/api/worlds",Some(token)).is_some_and(|response|response.starts_with("HTTP/1.1 200"))
}
fn start_office(app:&mut tauri::App)->Result<(),Box<dyn std::error::Error>> {
    let resources=app.path().resource_dir()?;
    let repo=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
    let bundled=resources.join("bin/littlehq-service");
    let service=if bundled.is_file(){bundled}else{repo.join("target/debug/littlehq-service")};
    let expected=binary_fingerprint(&service)?;
    let bundled_herdr=resources.join("bin/herdr");
    let herdr=if bundled_herdr.is_file(){bundled_herdr}else{PathBuf::from("herdr")};
    let bundled_web=resources.join("web");
    let web=if bundled_web.join("index.html").is_file(){bundled_web}else{repo.join("apps/web/dist")};
    let link=Command::new(&service).arg("--print-url").output()?;
    if !link.status.success(){return Err("Could not read Little HQ's private launch link".into())}
    let link=String::from_utf8(link.stdout)?;
    let token=link.trim().split_once("#token=").map(|(_,token)|token).ok_or("Little HQ launch link has no access key")?;
    if port_open()&&!service_owned(token){return Err("Port 43170 is occupied by another service or a Little HQ service using different data".into())}
    if port_open()&&!service_ready(token,&expected){
        let stopped=service_response("POST","/api/service/stop",Some(token)).is_some_and(|response|response.starts_with("HTTP/1.1 200"));
        if !stopped{return Err("An older Little HQ service is running and cannot hand off. Stop that service, then reopen the app".into())}
        for _ in 0..50 {if !port_open(){break}std::thread::sleep(Duration::from_millis(100))}
        if port_open(){return Err("The previous Little HQ service did not stop; Herdr workers are unaffected".into())}
    }
    if !service_ready(token,&expected){
        Command::new(&service)
            .arg("--web-dir").arg(&web)
            .env("LITTLEHQ_HERDR",&herdr)
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn()?;
        for _ in 0..80 {if service_ready(token,&expected){break}std::thread::sleep(Duration::from_millis(100))}
    }
    if !service_ready(token,&expected){return Err("The matching Little HQ service did not start".into())}
    let bundled_capture=resources.join("bin/littlehq-capture");
    let capture=if bundled_capture.is_file(){bundled_capture}else{repo.join("src-tauri/resources/littlehq-capture")};
    chrome_relay(token.to_owned(),capture);
    let url=link.trim().parse()?;
    WebviewWindowBuilder::new(app,"main",WebviewUrl::External(url))
        .title("Little HQ")
        .inner_size(1440.0,900.0)
        .min_inner_size(900.0,650.0)
        .build()?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run(){
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .setup(start_office)
        .run(tauri::generate_context!())
        .expect("Little HQ desktop could not start");
}
