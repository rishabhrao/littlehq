use std::{io::{Read,Write},net::{Ipv4Addr,SocketAddrV4,TcpStream},path::PathBuf,process::{Command,Stdio},time::Duration};
use tauri::{Manager,WebviewUrl,WebviewWindowBuilder};

fn port_open()->bool {
    TcpStream::connect_timeout(&SocketAddrV4::new(Ipv4Addr::LOCALHOST,43170).into(),Duration::from_millis(150)).is_ok()
}
fn service_response(path:&str,token:Option<&str>)->Option<String>{
    let mut stream=TcpStream::connect_timeout(&SocketAddrV4::new(Ipv4Addr::LOCALHOST,43170).into(),Duration::from_millis(200)).ok()?;
    stream.set_read_timeout(Some(Duration::from_millis(500))).ok()?;
    stream.set_write_timeout(Some(Duration::from_millis(500))).ok()?;
    let authorization=token.map(|value|format!("Authorization: Bearer {value}\r\n")).unwrap_or_default();
    write!(stream,"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:43170\r\n{authorization}Connection: close\r\n\r\n").ok()?;
    let mut response=String::new();stream.read_to_string(&mut response).ok()?;Some(response)
}
fn service_ready(token:&str)->bool {
    let health=service_response("/health",None);
    let worlds=service_response("/api/worlds",Some(token));
    health.as_deref().is_some_and(|response|response.starts_with("HTTP/1.1 200")&&response.contains("\"app\":\"littlehq\""))
        && worlds.as_deref().is_some_and(|response|response.starts_with("HTTP/1.1 200"))
}
fn start_office(app:&mut tauri::App)->Result<(),Box<dyn std::error::Error>> {
    let resources=app.path().resource_dir()?;
    let repo=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
    let bundled=resources.join("bin/littlehq-service");
    let service=if bundled.is_file(){bundled}else{repo.join("target/debug/littlehq-service")};
    let bundled_herdr=resources.join("bin/herdr");
    let herdr=if bundled_herdr.is_file(){bundled_herdr}else{PathBuf::from("herdr")};
    let bundled_web=resources.join("web");
    let web=if bundled_web.join("index.html").is_file(){bundled_web}else{repo.join("apps/web/dist")};
    let link=Command::new(&service).arg("--print-url").output()?;
    if !link.status.success(){return Err("Could not read Little HQ's private launch link".into())}
    let link=String::from_utf8(link.stdout)?;
    let token=link.trim().split_once("#token=").map(|(_,token)|token).ok_or("Little HQ launch link has no access key")?;
    if port_open()&&!service_ready(token){return Err("Port 43170 is occupied by another service or a Little HQ service using different data".into())}
    if !service_ready(token){
        Command::new(&service)
            .arg("--web-dir").arg(&web)
            .env("LITTLEHQ_HERDR",&herdr)
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn()?;
        for _ in 0..80 {if service_ready(token){break}std::thread::sleep(Duration::from_millis(100))}
    }
    if !service_ready(token){return Err("Little HQ service did not start".into())}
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
