use std::{net::{Ipv4Addr,SocketAddrV4,TcpStream},path::PathBuf,process::{Command,Stdio},time::Duration};
use tauri::{Manager,WebviewUrl,WebviewWindowBuilder};

fn service_ready()->bool {
    TcpStream::connect_timeout(&SocketAddrV4::new(Ipv4Addr::LOCALHOST,43170).into(),Duration::from_millis(150)).is_ok()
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
    if !service_ready(){
        Command::new(&service)
            .arg("--web-dir").arg(&web)
            .env("LITTLEHQ_HERDR",&herdr)
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn()?;
        for _ in 0..80 {if service_ready(){break}std::thread::sleep(Duration::from_millis(100))}
    }
    if !service_ready(){return Err("Little HQ service did not start".into())}
    let link=Command::new(&service).arg("--print-url").output()?;
    if !link.status.success(){return Err("Could not read Little HQ's private launch link".into())}
    let url=String::from_utf8(link.stdout)?.trim().parse()?;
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
