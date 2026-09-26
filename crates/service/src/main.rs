mod board;
mod herdr;
mod store;
mod terminal;
use axum::{extract::{Path, Query, State, WebSocketUpgrade, Request}, http::{StatusCode, HeaderMap, HeaderValue, header}, middleware::{self, Next}, response::{IntoResponse, Response}, routing::{get,patch}, Json, Router};
use clap::Parser;
use serde::Deserialize;
use serde_json::{json,Value};
use std::{path::PathBuf, sync::Arc, time::Duration};
use store::{Store,World};
use tower_http::{cors::CorsLayer, services::{ServeDir,ServeFile}};

#[derive(Parser)]
#[command(about="Little HQ local service. Herdr workers remain independent.")]
struct Args {
    #[arg(long,default_value="43170")] port:u16,
    #[arg(long)] data_dir:Option<PathBuf>,
    #[arg(long,default_value="apps/web/dist")] web_dir:PathBuf,
    #[arg(long)] print_url:bool,
}
#[derive(Clone)]
struct App {store:Arc<Store>,boards:Arc<board::Boards>,herdr:herdr::Herdr,token:String,origin:String}
struct ApiError(anyhow::Error);
impl<E:Into<anyhow::Error>> From<E> for ApiError {fn from(e:E)->Self{Self(e.into())}}
impl IntoResponse for ApiError {fn into_response(self)->Response{(StatusCode::BAD_REQUEST,Json(json!({"error":self.0.to_string()}))).into_response()}}
type ApiResult<T> = Result<Json<T>,ApiError>;

#[tokio::main]
async fn main()->anyhow::Result<()> {
    let args=Args::parse();
    let root=args.data_dir.or_else(||std::env::var_os("LITTLEHQ_DATA_DIR").map(PathBuf::from)).unwrap_or_else(||PathBuf::from(std::env::var_os("HOME").expect("HOME is required")).join("littlehq"));
    let store=Arc::new(Store::open(root)?);
    let token=store.token()?;
    if args.print_url {println!("http://127.0.0.1:{}/#token={}",args.port,token);return Ok(())}
    let origin=format!("http://127.0.0.1:{}",args.port);
    let app=App {store,boards:Arc::new(board::Boards::new()),token,origin:origin.clone(),herdr:herdr::Herdr {binary:std::env::var("LITTLEHQ_HERDR").unwrap_or("herdr".into()),config:std::env::var("LITTLEHQ_HERDR_CONFIG").ok(),state:std::env::var("LITTLEHQ_HERDR_STATE").ok()}};
    let api=Router::new()
        .route("/worlds",get(worlds).post(create_world))
        .route("/sessions",get(sessions))
        .route("/worlds/{id}/snapshot",get(snapshot))
        .route("/worlds/{id}/dnd",patch(dnd))
        .route("/worlds/{id}/attention",get(attention))
        .route("/worlds/{id}/attention/{item}",patch(update_attention))
        .route("/worlds/{id}/board",get(board))
        .route("/worlds/{id}/tasks",axum::routing::post(add_task))
        .route("/worlds/{id}/tasks/{task}",patch(move_task))
        .route("/worlds/{id}/terminal/{terminal}",get(terminal_ws))
        .route_layer(middleware::from_fn_with_state(app.clone(),authenticate));
    let cors=CorsLayer::new().allow_origin([origin.parse::<HeaderValue>()?,HeaderValue::from_static("http://127.0.0.1:43171")]).allow_headers([header::AUTHORIZATION,header::CONTENT_TYPE]).allow_methods([axum::http::Method::GET,axum::http::Method::POST,axum::http::Method::PATCH]);
    let router=Router::new().nest("/api",api)
        .route("/health",get(||async{Json(json!({"app":"littlehq","version":env!("CARGO_PKG_VERSION")}))}))
        .fallback_service(ServeDir::new(&args.web_dir).not_found_service(ServeFile::new(args.web_dir.join("index.html"))))
        .layer(cors).with_state(app.clone());
    tokio::spawn(observe_worlds(app));
    let listener=tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST,args.port)).await?;
    eprintln!("Little HQ service listening at {origin}; private data is separate from the application.");
    axum::serve(listener,router).await?;
    Ok(())
}
async fn authenticate(State(app):State<App>,request:Request,next:Next)->Response {
    if let Some(origin)=request.headers().get(header::ORIGIN) {
        if !origin_allowed(origin.to_str().unwrap_or(""),&app.origin) {return StatusCode::FORBIDDEN.into_response()}
    }
    let bearer=request.headers().get(header::AUTHORIZATION).and_then(|h|h.to_str().ok()).and_then(|h|h.strip_prefix("Bearer "));
    let socket_token=request.headers().get(header::SEC_WEBSOCKET_PROTOCOL).and_then(|h|h.to_str().ok()).and_then(|h|h.split(',').map(str::trim).find_map(|v|v.strip_prefix("auth.")));
    if !bearer.or(socket_token).is_some_and(|t|constant_equal(t.as_bytes(),app.token.as_bytes())) {return StatusCode::UNAUTHORIZED.into_response()}
    next.run(request).await
}
fn origin_allowed(value:&str,own:&str)->bool {value==own || value=="http://127.0.0.1:43171"}
fn constant_equal(a:&[u8],b:&[u8])->bool{if a.len()!=b.len(){return false}a.iter().zip(b).fold(0u8,|v,(a,b)|v|(a^b))==0}
async fn worlds(State(app):State<App>)->ApiResult<Vec<World>>{Ok(Json(app.store.worlds()?))}
async fn sessions(State(app):State<App>)->ApiResult<Value>{Ok(Json(app.herdr.json(None,&["session","list","--json"]).await?))}
#[derive(Deserialize)]struct NewWorld{name:String,session:String}
async fn create_world(State(app):State<App>,Json(input):Json<NewWorld>)->ApiResult<World>{
    // Registration only attaches to existing running sessions; it never launches personal work.
    let list=app.herdr.json(None,&["session","list","--json"]).await?;
    if !list["sessions"].as_array().is_some_and(|s|s.iter().any(|s|s["name"]==input.session && s["running"]==true)) {return Err(anyhow::anyhow!("Choose a running Herdr session").into())}
    Ok(Json(app.store.create_world(&input.name,&input.session)?))
}
async fn snapshot(State(app):State<App>,Path(id):Path<String>)->ApiResult<Value>{let world=app.store.world(&id)?;let snapshot=app.herdr.snapshot(&world.session).await?;Ok(Json(json!({"world":world,"snapshot":snapshot,"observed_at":std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis()})))}
#[derive(Deserialize)]struct Dnd{enabled:bool}
async fn dnd(State(app):State<App>,Path(id):Path<String>,Json(input):Json<Dnd>)->ApiResult<World>{Ok(Json(app.store.dnd(&id,input.enabled)?))}
async fn attention(State(app):State<App>,Path(id):Path<String>)->ApiResult<Value>{app.store.world(&id)?;Ok(Json(json!(app.store.attention(&id)?)))}
#[derive(Deserialize)]struct AttentionUpdate{state:String}
async fn update_attention(State(app):State<App>,Path((id,item)):Path<(String,String)>,Json(input):Json<AttentionUpdate>)->ApiResult<Value>{app.store.attention_state(&id,&item,&input.state)?;Ok(Json(json!({"ok":true})))}
async fn board(State(app):State<App>,Path(id):Path<String>)->ApiResult<board::Board>{Ok(Json(app.boards.board(&app.store,&id)?))}
#[derive(Deserialize)]struct NewTask{title:String}
async fn add_task(State(app):State<App>,Path(id):Path<String>,Json(input):Json<NewTask>)->ApiResult<board::Task>{Ok(Json(app.boards.add(&app.store,&id,&input.title)?))}
#[derive(Deserialize)]struct MoveTask{state:String}
async fn move_task(State(app):State<App>,Path((id,task)):Path<(String,String)>,Json(input):Json<MoveTask>)->ApiResult<board::Task>{Ok(Json(app.boards.move_task(&app.store,&id,&task,&input.state)?))}
#[derive(Deserialize)]struct TerminalOptions{#[serde(default)]control:bool}
async fn terminal_ws(State(app):State<App>,Path((id,terminal)):Path<(String,String)>,Query(options):Query<TerminalOptions>,ws:WebSocketUpgrade,_headers:HeaderMap)->Result<Response,ApiError>{
    let world=app.store.world(&id)?;
    let snapshot=app.herdr.snapshot(&world.session).await?;
    if !snapshot["panes"].as_array().is_some_and(|p|p.iter().any(|p|p["terminal_id"]==terminal)) {return Err(anyhow::anyhow!("Terminal is no longer in this world").into())}
    Ok(ws.protocols(["littlehq"]).max_message_size(100000).on_upgrade(move|socket|terminal::bridge(socket,app.herdr,world.session,terminal,options.control)))
}
async fn observe_worlds(app:App){
    let mut interval=tokio::time::interval(Duration::from_secs(2));
    loop {interval.tick().await;if let Ok(worlds)=app.store.worlds(){for world in worlds{if let Ok(snapshot)=app.herdr.snapshot(&world.session).await{if let Some(agents)=snapshot["agents"].as_array(){let _=app.store.observe(&world.id,agents);}}}}}
}
#[cfg(test)]mod tests{use super::*;#[test]fn exact_origins_and_tokens(){assert!(!origin_allowed("https://evil.example","http://127.0.0.1:43170"));assert!(!origin_allowed("http://127.0.0.1:43170.evil.example","http://127.0.0.1:43170"));assert!(constant_equal(b"abc",b"abc"));assert!(!constant_equal(b"abc",b"abd"));}}
