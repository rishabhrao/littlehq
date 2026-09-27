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
        .setup(start_office)
        .run(tauri::generate_context!())
        .expect("Little HQ desktop could not start");
}
