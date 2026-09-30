mod activity;
mod assistant;
mod chrome;
mod appearance;
mod assignments;
mod board;
mod herdr;
mod insight;
mod ledger;
mod staff;
mod store;
mod terminal;
mod updates;
mod worklog;
use axum::{extract::{Path, Query, State, WebSocketUpgrade, Request}, http::{StatusCode, HeaderMap, HeaderValue, header}, middleware::{self, Next}, response::{IntoResponse, Response}, routing::{get,patch}, Json, Router};
use clap::{Parser,Subcommand};
use futures_util::{stream,StreamExt};
use serde::Deserialize;
use serde_json::{json,Value};
use std::{io::Read,path::{Path as FilePath,PathBuf}, sync::Arc, time::Duration};
use store::{Store,World};
use tower_http::{cors::CorsLayer, services::{ServeDir,ServeFile}};

#[derive(Parser)]
#[command(about="Little HQ local service. Herdr workers remain independent.")]
struct Args {
    #[arg(long,default_value="43170")] port:u16,
    #[arg(long)] data_dir:Option<PathBuf>,
    #[arg(long,default_value="apps/web/dist")] web_dir:PathBuf,
    #[arg(long)] print_url:bool,
    #[command(subcommand)] command:Option<CliCommand>,
}
#[derive(Subcommand)]enum CliCommand {
    /// Send an attributed attention item from a local Herdr agent pane.
    Report {#[arg(long)] world:String,#[arg(long)] pane:String,#[arg(long)] kind:String,#[arg(long)] title:String,#[arg(long)] summary:String,#[arg(long="option")] options:Vec<String>,#[arg(long="artifact")] artifacts:Vec<String>,#[arg(long)] task:Option<String>,#[arg(long)] report_id:Option<String>},
    /// Hire a worker for a direct owner request, with a reusable request ID.
    Hire {#[arg(long)] world:String,#[arg(long)] request_id:String,#[arg(long)] workspace:Option<String>,#[arg(long)] continue_from:Option<String>,#[arg(long)] name:String,#[arg(long,default_value="codex")] kind:String,#[arg(long)] role:Option<String>,#[arg(long)] cwd:String,#[arg(long,default_value="")] goal:String,#[arg(long)] task:String},
    /// Send a planned Markdown task to an idle or finished agent pane.
    Assign {#[arg(long)] world:String,#[arg(long)] task:String,#[arg(long)] pane:String},
    /// Submit a bounded office appearance proposal from a visible Herdr pane.
    /// Add a planned card to a world's Markdown board (used by the board clerk and other agents on request)
    AddTask {#[arg(long)] world:String,#[arg(long)] title:String,#[arg(long,default_value="")] notes:String,#[arg(long)] priority:Option<String>,#[arg(long)] group:Option<String>},
    AppearancePropose {#[arg(long)] world:String,#[arg(long)] pane:String,#[arg(long)] id:String,#[arg(long)] label:String,#[arg(long)] palette:String,#[arg(long)] greenery:String,#[arg(long,default_value="city")] view:String,#[arg(long)] wall_art:Option<PathBuf>,#[arg(long="room")] rooms:Vec<String>,#[arg(long="room-style")] room_styles:Vec<String>,#[arg(long="look")] looks:Vec<String>},
}
#[derive(Clone)]
struct App {port:u16,store:Arc<Store>,boards:Arc<board::Boards>,assistant:Arc<assistant::Assistant>,updates:Arc<updates::Updates>,agent_action_lock:Arc<tokio::sync::Mutex<()>>,herdr:herdr::Herdr,worklog:worklog::Worklog,token:String,origin:String,shutdown:tokio::sync::watch::Sender<bool>,chrome:Arc<chrome::Relay>}
struct ApiError(anyhow::Error);
impl<E:Into<anyhow::Error>> From<E> for ApiError {fn from(e:E)->Self{Self(e.into())}}
impl IntoResponse for ApiError {fn into_response(self)->Response{(StatusCode::BAD_REQUEST,Json(json!({"error":self.0.to_string()}))).into_response()}}
type ApiResult<T> = Result<Json<T>,ApiError>;

fn binary_fingerprint(path:&FilePath)->anyhow::Result<String>{
    let mut file=std::fs::File::open(path)?;let mut buffer=[0u8;8192];let mut value=0xcbf29ce484222325u64;
    loop {let count=file.read(&mut buffer)?;if count==0{break}for byte in &buffer[..count]{value=(value^u64::from(*byte)).wrapping_mul(0x100000001b3)}}
    Ok(format!("{value:016x}"))
}

#[tokio::main]
async fn main()->anyhow::Result<()> {
    let args=Args::parse();
    let root=args.data_dir.or_else(||std::env::var_os("LITTLEHQ_DATA_DIR").map(PathBuf::from)).unwrap_or_else(||PathBuf::from(std::env::var_os("HOME").expect("HOME is required")).join("littlehq"));
    let store=Arc::new(Store::open(root)?);
    let sibling_herdr=std::env::current_exe()?.with_file_name("herdr");
    let herdr_binary=std::env::var("LITTLEHQ_HERDR").unwrap_or_else(|_|if sibling_herdr.is_file(){sibling_herdr.to_string_lossy().into_owned()}else{"herdr".into()});
    let herdr=herdr::Herdr {binary:herdr_binary,config:std::env::var("LITTLEHQ_HERDR_CONFIG").ok(),state:std::env::var("LITTLEHQ_HERDR_STATE").ok()};
    if let Some(command)=args.command {
        match command {
            CliCommand::Report{world,pane,kind,title,summary,options,artifacts,task,report_id}=>{
                let report_id=report_id.unwrap_or_else(||uuid::Uuid::new_v4().to_string());
                let result=verified_report(&store,&herdr,&world,&AttentionReport{report_id,pane,kind,title,summary,options,artifacts,task}).await?;
                println!("{}",serde_json::to_string(&result)?);
            },
            CliCommand::Hire{world,request_id,workspace,continue_from,name,kind,role,cwd,goal,task}=>{
                let summary=format!("Hire {name} ({kind}) for: {goal}");
                ledger::require(&store,"hire",&world,&summary)?;
                let result=staff::hire(&store,&herdr,&world,staff::HireInput{request_id,workspace,continue_from,name,kind,role,cwd,goal,task}).await;
                ledger::record(&store,"assistant","hire",&world,&summary,match &result{Ok(done)=>if done.task_submitted{"submitted"}else{"uncertain"},Err(_)=>"failed"})?;
                let result=result?;
                println!("{}",serde_json::to_string(&result)?);
            },
            CliCommand::Assign{world,task,pane}=>{
                let summary=format!("Assign card {task} to pane {pane}");
                ledger::require(&store,"assign",&world,&summary)?;
                let result=assignments::assign(&store,&board::Boards::new(),&herdr,&world,&task,&pane).await;
                ledger::record(&store,"assistant","assign",&world,&summary,match &result{Ok(done)=>done.state.as_str(),Err(_)=>"failed"})?;
                let result=result?;
                println!("{}",serde_json::to_string(&result)?);
            },
            CliCommand::AddTask{world,title,notes,priority,group}=>{
                store.world(&world)?;
                let task=board::Boards::new().add_with_details(&store,&world,&title,&notes,group.as_deref(),priority.as_deref())?;
                let _=activity::record(&store,&world,"board",&format!("Card #{} added by an agent: {}",task.id,task.title));
                println!("{}",serde_json::to_string(&task)?);
            },
            CliCommand::AppearancePropose{world,pane,id,label,palette,greenery,view,wall_art,rooms,room_styles,looks}=>{
                // --room-style <workspace-id>=<rug>[:decor,decor]   --look <terminal-id>=<person>
                let room_styles=room_styles.into_iter().map(|entry|{let (workspace,rest)=entry.split_once('=').ok_or_else(||anyhow::anyhow!("Use --room-style <workspace-id>=<rug>[:decor,...]"))?;let (rug,decor)=rest.split_once(':').unwrap_or((rest,""));Ok(appearance::RoomStyle{workspace:workspace.into(),rug:rug.into(),decor:decor.split(',').filter(|item|!item.is_empty()).map(str::to_owned).collect()})}).collect::<anyhow::Result<Vec<_>>>()?;
                let looks=looks.into_iter().map(|entry|{let (terminal,person)=entry.split_once('=').ok_or_else(||anyhow::anyhow!("Use --look <terminal-id>=<person>"))?;Ok(appearance::WorkerLook{terminal:terminal.into(),person:person.into()})}).collect::<anyhow::Result<Vec<_>>>()?;
                let placements=rooms.into_iter().map(|room|{let (workspace,wing)=room.rsplit_once(':').ok_or_else(||anyhow::anyhow!("Use --room <workspace-id>:left|right"))?;Ok(appearance::RoomPlacement{workspace:workspace.into(),wing:wing.into()})}).collect::<anyhow::Result<Vec<_>>>()?;
                let input=appearance::ProposalInput{id:id.clone(),pane,label,appearance:appearance::Appearance{version:1,palette,greenery,view,wall_art:wall_art.as_ref().map(|_|id),placements,rooms:room_styles,looks}};
                let result=verified_appearance_proposal(&store,&herdr,&world,input,wall_art.as_deref()).await?;
                println!("{}",serde_json::to_string(&result)?);
            },
        }
        return Ok(())
    }
    let token=store.token()?;
    if args.print_url {println!("http://127.0.0.1:{}/#token={}",args.port,token);return Ok(())}
    let fingerprint=binary_fingerprint(&std::env::current_exe()?)?;
    let (shutdown,mut shutdown_rx)=tokio::sync::watch::channel(false);
    let origin=format!("http://127.0.0.1:{}",args.port);
    let assistant=Arc::new(assistant::Assistant::new(&store)?);
    let updates=Arc::new(updates::Updates::new(&store));
    let app=App {port:args.port,store,boards:Arc::new(board::Boards::new()),assistant,updates,agent_action_lock:Arc::new(tokio::sync::Mutex::new(())),token,origin:origin.clone(),worklog:worklog::Worklog::new(),herdr,shutdown,chrome:Arc::new(chrome::Relay::default())};
    let api=Router::new()
        .route("/worlds",get(worlds).post(create_world))
        .route("/worlds/warnings",get(world_warnings))
        .route("/worlds/{id}/restore-backup",axum::routing::post(restore_world_backup))
        .route("/sessions",get(sessions))
        .route("/desktop/chrome",axum::routing::post(open_chrome))
        .route("/chrome",get(chrome_view))
        .route("/chrome/list",axum::routing::post(chrome_list))
        .route("/chrome/start",axum::routing::post(chrome_start))
        .route("/chrome/stop",axum::routing::post(chrome_stop))
        .route("/chrome/frame.jpg",get(chrome_latest))
        .route("/chrome/control",get(chrome_control))
        .route("/chrome/windows",axum::routing::post(chrome_windows))
        .route("/chrome/status",axum::routing::post(chrome_status))
        .route("/chrome/frame",axum::routing::post(chrome_frame))
        .route("/chrome/input",axum::routing::post(chrome_input))
        .route("/sessions/{name}/snapshot",get(session_snapshot))
        .route("/worlds/{id}/snapshot",get(snapshot))
        .route("/worlds/{id}/appearance",get(appearance_listing))
        .route("/worlds/{id}/appearance/assets/{asset}",get(appearance_asset))
        .route("/worlds/{id}/appearance/requests",axum::routing::post(appearance_request))
        .route("/worlds/{id}/appearance/restore",axum::routing::post(appearance_restore))
        .route("/worlds/{id}/appearance/proposals/{proposal}/apply",axum::routing::post(appearance_apply))
        .route("/worlds/{id}/appearance/proposals/{proposal}/reject",axum::routing::post(appearance_reject))
        .route("/worlds/{id}/observation",get(observation))
        .route("/worlds/{id}/dnd",patch(dnd))
        .route("/worlds/{id}/rooms/{workspace}",patch(room_goal))
        .route("/worlds/{id}/rooms/{workspace}/lead",patch(room_lead))
        .route("/worlds/{id}/rooms/{workspace}/handover",patch(room_handover))
        .route("/worlds/{id}/rooms/{workspace}/archive",patch(room_archive))
        .route("/worlds/{id}/staff",axum::routing::post(hire_agent))
        .route("/worlds/{id}/attention",get(attention))
        .route("/attention/world-counts",get(attention_counts))
        .route("/attention/reception",get(reception))
        .route("/worlds/{id}/attention/history",get(attention_history))
        .route("/worlds/{id}/attention/task-reports",get(task_reports))
        .route("/worlds/{id}/attention/reports",axum::routing::post(report_attention))
        .route("/worlds/{id}/attention/{item}/revisions",get(attention_revisions))
        .route("/worlds/{id}/attention/{item}/artifacts/{index}",get(attention_artifact_preview))
        .route("/worlds/{id}/attention/{item}/artifacts/{index}/image",get(attention_artifact_image))
        .route("/worlds/{id}/attention/{item}",patch(update_attention))
        .route("/worlds/{id}/attention/{item}/reply",axum::routing::post(reply_attention))
        .route("/worlds/{id}/panes/{pane}/gist",get(pane_gist))
        .route("/usage/limits",get(plan_limits))
        .route("/machine",get(machine_status))
        .route("/resources",get(shared_resources))
        .route("/shipped",get(shipped_today))
        .route("/notes",get(list_notes).post(add_note))
        .route("/worlds/{id}/tokens",get(world_tokens))
        .route("/worlds/{id}/services",get(world_services))
        .route("/search",get(search_terminals))
        .route("/open-local",axum::routing::post(open_local))
        .route("/worlds/{id}/board",get(board))
        .route("/worlds/{id}/board/paths",get(board_paths))
        .route("/worlds/{id}/groups",axum::routing::post(add_group))
        .route("/worlds/{id}/tasks",axum::routing::post(add_task))
        .route("/worlds/{id}/intakes/{intake}/tasks",axum::routing::post(add_intake_tasks))
        .route("/worlds/{id}/intakes/{intake}/review",get(intake_review).put(save_intake_review))
        .route("/worlds/{id}/intakes/{intake}/drafts/{draft}/link",axum::routing::post(link_intake_draft))
        .route("/worlds/{id}/tasks/{task}",patch(move_task))
        .route("/worlds/{id}/tasks/{task}/metadata",patch(task_metadata))
        .route("/worlds/{id}/tasks/{task}/title",patch(task_title))
        .route("/worlds/{id}/tasks/{task}/notes",axum::routing::post(task_note))
        .route("/worlds/{id}/tasks/{task}/assign",axum::routing::post(assign_task))
        .route("/worlds/{id}/assignments",get(assignments))
        .route("/worlds/{id}/terminal/{terminal}",get(terminal_ws))
        .route("/worlds/{id}/panes/{pane}/updates",axum::routing::post(request_update))
        .route("/worlds/{id}/panes/{pane}/updates/latest",get(latest_update))
        .route("/worlds/{id}/rooms/{workspace}/updates",axum::routing::post(request_room_update))
        .route("/worlds/{id}/rooms/{workspace}/updates/latest",get(latest_room_update))
        .route("/worlds/{id}/updates/{update}",get(update_status))
        .route("/worklog/preview",axum::routing::post(worklog_preview))
        .route("/worklog/clip",axum::routing::post(worklog_clip))
        .route("/worklog/clips/recent",get(recent_worklog_clips))
        .route("/worklog/jobs/{id}",get(worklog_job))
        .route("/worklog/screenshot",get(worklog_screenshot))
        .route("/assistant",get(assistant_summary).put(configure_assistant))
        .route("/assistant/briefing",get(assistant_briefing))
        .route("/assistant/authority",get(assistant_authority).put(save_assistant_authority))
        .route("/assistant/ledger",get(assistant_ledger))
        .route("/activity",get(activity_list))
        .route("/worlds/{id}/panes/{pane}/interrupt",axum::routing::post(interrupt_pane))
        .route("/assistant/memory",get(assistant_memory).put(save_assistant_memory))
        .route("/assistant/message",axum::routing::post(assistant_message))
        .route("/assistant/intakes",axum::routing::post(assistant_intake))
        .route("/assistant/intakes/recent",get(recent_intakes))
        .route("/assistant/intakes/{id}",get(assistant_intake_status))
        .route("/assistant/intakes/{id}/source",get(assistant_intake_source))
        .route("/assistant/terminal",get(assistant_terminal))
        .route("/service/stop",axum::routing::post(stop_service))
        .route_layer(middleware::from_fn_with_state(app.clone(),authenticate));
    let cors=CorsLayer::new().allow_origin([origin.parse::<HeaderValue>()?,HeaderValue::from_static("http://127.0.0.1:43171")]).allow_headers([header::AUTHORIZATION,header::CONTENT_TYPE]).allow_methods([axum::http::Method::GET,axum::http::Method::POST,axum::http::Method::PATCH,axum::http::Method::PUT]);
    let router=Router::new().nest("/api",api)
        .route("/health",get(move||{let fingerprint=fingerprint.clone();async move{Json(json!({"app":"littlehq","version":env!("CARGO_PKG_VERSION"),"binary_fingerprint":fingerprint}))}}))
        .fallback_service(ServeDir::new(&args.web_dir).not_found_service(ServeFile::new(args.web_dir.join("index.html"))))
        // The desktop WebView otherwise keeps an old index.html and shows a stale UI after an update.
        .layer(tower_http::set_header::SetResponseHeaderLayer::if_not_present(axum::http::header::CACHE_CONTROL,axum::http::HeaderValue::from_static("no-cache")))
        .layer(cors).with_state(app.clone());
    tokio::spawn(observe_worlds(app));
    let listener=tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST,args.port)).await?;
    eprintln!("Little HQ service listening at {origin}; private data is separate from the application.");
    axum::serve(listener,router).with_graceful_shutdown(async move {let _=shutdown_rx.changed().await;}).await?;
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
async fn stop_service(State(app):State<App>)->ApiResult<Value>{
    app.shutdown.send(true).map_err(|_|anyhow::anyhow!("Service shutdown channel is closed"))?;
    Ok(Json(json!({"stopping":true,"workers":"unaffected"})))
}
fn origin_allowed(value:&str,own:&str)->bool {value==own || value=="http://127.0.0.1:43171"}
fn constant_equal(a:&[u8],b:&[u8])->bool{if a.len()!=b.len(){return false}a.iter().zip(b).fold(0u8,|v,(a,b)|v|(a^b))==0}
async fn worlds(State(app):State<App>)->ApiResult<Vec<World>>{Ok(Json(app.store.worlds()?))}
async fn world_warnings(State(app):State<App>)->ApiResult<Vec<store::WorldFileWarning>>{Ok(Json(app.store.worlds_report()?.warnings))}
async fn restore_world_backup(State(app):State<App>,Path(id):Path<String>,Json(reviewed):Json<World>)->ApiResult<World>{Ok(Json(app.store.restore_world_backup(&id,&reviewed)?))}
async fn sessions(State(app):State<App>)->ApiResult<Value>{Ok(Json(app.herdr.json(None,&["session","list","--json"]).await?))}
async fn chrome_view(State(app):State<App>)->ApiResult<Value>{Ok(Json(app.chrome.view()))}
async fn chrome_list(State(app):State<App>)->ApiResult<Value>{app.chrome.request_list();Ok(Json(app.chrome.view()))}
#[derive(Deserialize)]struct ChromeStart{window:u32}
async fn chrome_start(State(app):State<App>,Json(input):Json<ChromeStart>)->ApiResult<Value>{app.chrome.start(input.window);Ok(Json(app.chrome.view()))}
async fn chrome_stop(State(app):State<App>)->ApiResult<Value>{app.chrome.stop();Ok(Json(app.chrome.view()))}
async fn chrome_latest(State(app):State<App>)->Response{match app.chrome.latest(){Some(bytes)=>([(header::CONTENT_TYPE,"image/jpeg"),(header::CACHE_CONTROL,"no-store")],bytes).into_response(),None=>StatusCode::NO_CONTENT.into_response()}}
async fn chrome_control(State(app):State<App>)->ApiResult<chrome::Control>{Ok(Json(app.chrome.control()))}
async fn chrome_windows(State(app):State<App>,Json(input):Json<Value>)->ApiResult<Value>{if !input.is_array(){return Err(anyhow::anyhow!("Window list must be an array").into())}app.chrome.windows(input);Ok(Json(json!({"ok":true})))}
#[derive(Deserialize)]struct ChromeStatus{state:String,#[serde(default)]error:Option<String>}
async fn chrome_status(State(app):State<App>,Json(input):Json<ChromeStatus>)->ApiResult<Value>{app.chrome.status(&input.state,input.error);Ok(Json(json!({"ok":true})))}
async fn chrome_frame(State(app):State<App>,body:axum::body::Bytes)->ApiResult<Value>{if body.len()>=4_000_000||!body.starts_with(&[0xff,0xd8]){return Err(anyhow::anyhow!("Frame must be a JPEG under 4 MB").into())}app.chrome.frame(body.to_vec());Ok(Json(json!({"ok":true})))}
async fn chrome_input(State(app):State<App>,Json(input):Json<Value>)->ApiResult<Value>{
    let valid=match input["kind"].as_str(){Some("click")=>input["u"].is_number()&&input["v"].is_number(),Some("type")=>input["text"].as_str().is_some_and(|text|!text.is_empty()&&text.chars().count()<=200),Some("key")=>input["code"].as_u64().is_some_and(|code|code<128),_=>false};
    if !valid{return Err(anyhow::anyhow!("Unsupported Chrome input").into())}
    Ok(Json(json!({"queued":app.chrome.input(input)})))
}
async fn open_chrome()->ApiResult<Value>{
    if std::env::var("LITTLEHQ_DEMO").as_deref()==Ok("1") {return Err(anyhow::anyhow!("Chrome handoff is unavailable in the synthetic demo").into())}
    #[cfg(target_os="macos")]
    {
        let status=tokio::process::Command::new("/usr/bin/open").args(["-a","Google Chrome"]).status().await?;
        if !status.success(){return Err(anyhow::anyhow!("Google Chrome could not be opened on this Mac").into())}
        Ok(Json(json!({"opened":true,"mode":"external_handoff"})))
    }
    #[cfg(not(target_os="macos"))]
    {Err(anyhow::anyhow!("Chrome handoff is available on macOS only").into())}
}
async fn session_snapshot(State(app):State<App>,Path(name):Path<String>)->ApiResult<Value>{
    let list=app.herdr.json(None,&["session","list","--json"]).await?;
    if !list["sessions"].as_array().is_some_and(|s|s.iter().any(|s|s["name"]==name&&s["running"]==true)){return Err(anyhow::anyhow!("Session is not running").into())}
    Ok(Json(app.herdr.snapshot(&name).await?))
}
#[derive(Deserialize)]struct NewWorld{name:String,session:String}
async fn create_world(State(app):State<App>,Json(input):Json<NewWorld>)->ApiResult<World>{
    // Registration only attaches to existing running sessions; it never launches personal work.
    let list=app.herdr.json(None,&["session","list","--json"]).await?;
    if !list["sessions"].as_array().is_some_and(|s|s.iter().any(|s|s["name"]==input.session && s["running"]==true)) {return Err(anyhow::anyhow!("Choose a running Herdr session").into())}
    Ok(Json(app.store.create_world(&input.name,&input.session)?))
}
async fn snapshot(State(app):State<App>,Path(id):Path<String>)->ApiResult<Value>{let world=app.store.world(&id)?;let snapshot=app.herdr.snapshot(&world.session).await?;let world=app.store.reconcile_rooms(&id,&workspace_ids(&snapshot))?;app.store.save_observation(&id,&snapshot)?;Ok(Json(json!({"world":world,"snapshot":snapshot,"observed_at":std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis()})))}
async fn appearance_listing(State(app):State<App>,Path(id):Path<String>)->ApiResult<appearance::Listing>{Ok(Json(appearance::list(&app.store,&id)?))}
async fn appearance_asset(State(app):State<App>,Path((id,asset)):Path<(String,String)>)->Result<Response,ApiError>{
    let store=app.store.clone();let bytes=tokio::task::spawn_blocking(move||appearance::asset(&store,&id,&asset)).await??;
    Ok(([(header::CONTENT_TYPE,"image/png"),(header::CACHE_CONTROL,"no-store"),(header::X_CONTENT_TYPE_OPTIONS,"nosniff")],bytes).into_response())
}
async fn appearance_request(State(app):State<App>,Path(id):Path<String>,Json(input):Json<appearance::RequestInput>)->ApiResult<appearance::Request>{let _guard=app.agent_action_lock.lock().await;Ok(Json(appearance::request(&app.store,&app.herdr,&id,input).await?))}
async fn appearance_restore(State(app):State<App>,Path(id):Path<String>,Json(input):Json<appearance::RestoreInput>)->ApiResult<appearance::Active>{Ok(Json(appearance::restore(&app.store,&id,input)?))}
async fn appearance_apply(State(app):State<App>,Path((id,proposal)):Path<(String,String)>)->ApiResult<appearance::Active>{let active=appearance::apply(&app.store,&id,&proposal)?;close_appearance_attention(&app.store,&id,&proposal,"Applied office look")?;Ok(Json(active))}
async fn appearance_reject(State(app):State<App>,Path((id,proposal)):Path<(String,String)>)->ApiResult<appearance::Proposal>{let rejected=appearance::reject(&app.store,&id,&proposal)?;close_appearance_attention(&app.store,&id,&proposal,"Rejected office look")?;Ok(Json(rejected))}
fn close_appearance_attention(store:&Store,world:&str,proposal:&str,outcome:&str)->anyhow::Result<()> {
    if let Some(report)=store.report_replay(world,proposal)?{if let Some(id)=report["id"].as_str(){
        if store.attention(world)?.iter().any(|item|item["id"]==id){store.attention_state(world,id,"resolved",Some(outcome))?}
    }}
    Ok(())
}
async fn verified_appearance_proposal(store:&Store,herdr:&herdr::Herdr,id:&str,input:appearance::ProposalInput,art_path:Option<&FilePath>)->anyhow::Result<appearance::Proposal>{
    let saved=if appearance::list(store,id)?.proposals.iter().any(|proposal|proposal.id==input.id){appearance::propose_with_art(store,id,input,None,art_path)?}else{
        let world=store.world(id)?;let snapshot=herdr.snapshot(&world.session).await?;
        let pane=snapshot["panes"].as_array().and_then(|panes|panes.iter().find(|pane|pane["pane_id"]==input.pane&&pane["agent"].as_str().is_some())).ok_or_else(||anyhow::anyhow!("Choose a live architect pane in this world"))?;
        let terminal=pane["terminal_id"].as_str().ok_or_else(||anyhow::anyhow!("Architect terminal missing"))?;
        anyhow::ensure!(input.appearance.placements.iter().all(|placement|snapshot["workspaces"].as_array().is_some_and(|spaces|spaces.iter().any(|space|space["workspace_id"]==placement.workspace))),"Office plan references a department that is not live in this Herdr session");
        store.reconcile_rooms(id,&workspace_ids(&snapshot))?;
        appearance::propose_with_art(store,id,input,Some(terminal),art_path)?
    };
    if saved.state=="pending"&&!saved.terminal.is_empty(){
        store.report_attention(id,&saved.terminal,&saved.pane,"review","Office appearance ready for review",&format!("{}: {} palette, {} greenery, {} window. Open World style to preview proposal {}.",saved.label,saved.appearance.palette,saved.appearance.greenery,saved.appearance.view,saved.id),&[],&saved.id,None)?;
    }
    Ok(saved)
}
async fn observation(State(app):State<App>,Path(id):Path<String>)->ApiResult<Option<store::Observation>>{app.store.world(&id)?;Ok(Json(app.store.last_observation(&id)?))}
fn workspace_ids(snapshot:&Value)->Vec<String>{snapshot["workspaces"].as_array().map(|spaces|spaces.iter().filter_map(|space|space["workspace_id"].as_str().map(str::to_owned)).collect()).unwrap_or_default()}
#[derive(Deserialize)]struct Dnd{enabled:bool,mode:Option<String>}
async fn dnd(State(app):State<App>,Path(id):Path<String>,Json(input):Json<Dnd>)->ApiResult<World>{Ok(Json(app.store.dnd(&id,input.enabled,input.mode.as_deref())?))}
#[derive(Deserialize)]struct RoomGoal{goal:String}
async fn room_goal(State(app):State<App>,Path((id,workspace)):Path<(String,String)>,Json(input):Json<RoomGoal>)->ApiResult<World>{Ok(Json(app.store.room_goal(&id,&workspace,&input.goal)?))}
#[derive(Deserialize)]struct RoomLead{pane:Option<String>}
async fn room_lead(State(app):State<App>,Path((id,workspace)):Path<(String,String)>,Json(input):Json<RoomLead>)->ApiResult<World>{
    if let Some(pane_id)=input.pane.as_deref(){
        let world=app.store.world(&id)?;let snapshot=app.herdr.snapshot(&world.session).await?;
        if !snapshot["panes"].as_array().is_some_and(|panes|panes.iter().any(|pane|pane["pane_id"]==pane_id&&pane["workspace_id"]==workspace&&pane["agent"].as_str().is_some())){return Err(anyhow::anyhow!("Choose a live agent pane in this department").into())}
    }
    Ok(Json(app.store.room_lead(&id,&workspace,input.pane.as_deref())?))
}
#[derive(Deserialize)]struct RoomHandover{handover:String}
async fn room_handover(State(app):State<App>,Path((id,workspace)):Path<(String,String)>,Json(input):Json<RoomHandover>)->ApiResult<World>{Ok(Json(app.store.room_handover(&id,&workspace,&input.handover)?))}
#[derive(Deserialize)]struct ArchiveRoom{archived:bool}
async fn room_archive(State(app):State<App>,Path((id,workspace)):Path<(String,String)>,Json(input):Json<ArchiveRoom>)->ApiResult<World>{let _guard=app.agent_action_lock.lock().await;Ok(Json(app.store.room_archive(&id,&workspace,input.archived)?))}
async fn hire_agent(State(app):State<App>,Path(id):Path<String>,Json(input):Json<staff::HireInput>)->ApiResult<staff::HireResult>{let _guard=app.agent_action_lock.lock().await;let summary=format!("Hire {} ({}) for: {}",input.name,input.kind,input.goal);let result=staff::hire(&app.store,&app.herdr,&id,input).await;let _=ledger::record(&app.store,"owner","hire",&id,&summary,match &result{Ok(done)=>if done.task_submitted{"submitted"}else{"uncertain"},Err(_)=>"failed"});Ok(Json(result?))}
async fn attention(State(app):State<App>,Path(id):Path<String>)->ApiResult<Value>{app.store.world(&id)?;Ok(Json(json!(app.store.attention(&id)?)))}
async fn attention_counts(State(app):State<App>)->ApiResult<Value>{Ok(Json(json!(app.store.attention_counts()?)))}
#[derive(Deserialize)]struct ReceptionQuery {#[serde(default)] q:String,#[serde(default)] offset:usize,#[serde(default)] history:bool}
async fn reception(State(app):State<App>,Query(input):Query<ReceptionQuery>)->ApiResult<store::Reception>{Ok(Json(app.store.reception(&input.q,input.offset,50,input.history)?))}
async fn attention_history(State(app):State<App>,Path(id):Path<String>)->ApiResult<Value>{app.store.world(&id)?;Ok(Json(json!(app.store.recent_attention(&id,30)?)))}
fn read_text_artifact(path:&str)->anyhow::Result<Value>{
    anyhow::ensure!(path.starts_with('/'),"Only local file artifacts can be previewed");
    let path=FilePath::new(path).canonicalize()?;
    anyhow::ensure!(path.is_file(),"Artifact is not a regular file");
    let file=std::fs::File::open(&path)?;
    let mut bytes=Vec::new();file.take(200_001).read_to_end(&mut bytes)?;
    anyhow::ensure!(bytes.len()<=200_000,"Artifact is too large for an office preview (200 KB maximum)");
    let text=String::from_utf8(bytes)?;
    anyhow::ensure!(!text.contains('\0'),"Artifact is not a text file");
    Ok(json!({"path":path,"text":text}))
}
async fn attention_artifact_preview(State(app):State<App>,Path((id,item,index)):Path<(String,String,usize)>)->Result<Response,ApiError>{
    let path=app.store.attention_artifact(&id,&item,index)?;
    let preview=tokio::task::spawn_blocking(move||read_text_artifact(&path)).await??;
    Ok(([(header::CACHE_CONTROL,"no-store")],Json(preview)).into_response())
}
fn read_image_artifact(path:&str)->anyhow::Result<(Vec<u8>,&'static str)>{
    anyhow::ensure!(path.starts_with('/'),"Only local file artifacts can be previewed");
    let path=FilePath::new(path).canonicalize()?;
    anyhow::ensure!(path.is_file(),"Artifact is not a regular file");
    let mime=match path.extension().and_then(|value|value.to_str()).unwrap_or("").to_ascii_lowercase().as_str(){
        "png"=>"image/png","jpg"|"jpeg"=>"image/jpeg","webp"=>"image/webp",_=>anyhow::bail!("Preview supports PNG, JPEG, or WebP images"),
    };
    let file=std::fs::File::open(&path)?;let mut bytes=Vec::new();file.take(15_000_001).read_to_end(&mut bytes)?;
    anyhow::ensure!(bytes.len()<=15_000_000,"Image is too large for an office preview (15 MB maximum)");
    let matches=match mime{
        "image/png"=>bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg"=>bytes.starts_with(b"\xff\xd8\xff"),
        _=>bytes.len()>=12 && bytes.starts_with(b"RIFF") && &bytes[8..12]==b"WEBP",
    };
    anyhow::ensure!(matches,"Artifact contents do not match its image format");
    Ok((bytes,mime))
}
async fn attention_artifact_image(State(app):State<App>,Path((id,item,index)):Path<(String,String,usize)>)->Result<Response,ApiError>{
    let path=app.store.attention_artifact(&id,&item,index)?;
    let (bytes,mime)=tokio::task::spawn_blocking(move||read_image_artifact(&path)).await??;
    Ok(([(header::CONTENT_TYPE,mime),(header::CACHE_CONTROL,"no-store"),(header::X_CONTENT_TYPE_OPTIONS,"nosniff")],bytes).into_response())
}
async fn task_reports(State(app):State<App>,Path(id):Path<String>)->ApiResult<Value>{Ok(Json(json!(app.store.task_reports(&id)?)))}
async fn attention_revisions(State(app):State<App>,Path((id,item)):Path<(String,String)>)->ApiResult<Value>{Ok(Json(json!(app.store.attention_revisions(&id,&item)?)))}
#[derive(Deserialize)]struct AttentionReport{report_id:String,pane:String,kind:String,title:String,summary:String,#[serde(default)]options:Vec<String>,#[serde(default)]artifacts:Vec<String>,#[serde(default)]task:Option<String>}
async fn report_attention(State(app):State<App>,Path(id):Path<String>,Json(input):Json<AttentionReport>)->ApiResult<Value>{
    Ok(Json(verified_report(&app.store,&app.herdr,&id,&input).await?))
}
async fn verified_report(store:&Store,herdr:&herdr::Herdr,id:&str,input:&AttentionReport)->anyhow::Result<Value>{
    let world=store.world(id)?;
    if let Some(previous)=store.report_replay(id,&input.report_id)?{return Ok(previous)}
    let snapshot=herdr.snapshot(&world.session).await?;
    let pane=snapshot["panes"].as_array().and_then(|panes|panes.iter().find(|pane|pane["pane_id"]==input.pane&&pane["agent"].as_str().is_some())).ok_or_else(||anyhow::anyhow!("Choose a live agent pane in this world"))?;
    let terminal=pane["terminal_id"].as_str().ok_or_else(||anyhow::anyhow!("Agent terminal missing"))?;
    if let Some(task_id)=input.task.as_deref(){
        let board=board::Boards::new().board(store,id)?;
        anyhow::ensure!(board.tasks.iter().any(|task|task.id==task_id&&task.state=="in_progress"),"Task must be In Progress in this world's board");
        anyhow::ensure!(assignments::list(store,id)?.iter().any(|assignment|assignment.task_id==task_id&&assignment.pane_id==input.pane&&["submitted","recorded"].contains(&assignment.state.as_str())),"Task is not assigned to this pane");
    }
    store.report_attention_with_artifacts(id,terminal,&input.pane,&input.kind,&input.title,&input.summary,&input.options,&input.report_id,input.task.as_deref(),&input.artifacts)
}
#[derive(Deserialize)]struct AttentionUpdate{state:String,#[serde(default)]note:Option<String>}
async fn update_attention(State(app):State<App>,Path((id,item)):Path<(String,String)>,Json(input):Json<AttentionUpdate>)->ApiResult<Value>{app.store.attention_state(&id,&item,&input.state,input.note.as_deref())?;Ok(Json(json!({"ok":true})))}
async fn plan_limits()->ApiResult<Value>{Ok(Json(insight::plan_limits().await))}
async fn world_tokens(State(app):State<App>,Path(id):Path<String>)->ApiResult<Value>{let world=app.store.world(&id)?;let snapshot=app.herdr.snapshot(&world.session).await?;Ok(Json(insight::world_tokens(&snapshot)))}
async fn world_services(State(app):State<App>,Path(id):Path<String>)->ApiResult<Value>{let world=app.store.world(&id)?;let snapshot=app.herdr.snapshot(&world.session).await?;Ok(Json(json!(insight::services(&snapshot,&world.session,app.port).await?)))}
async fn all_snapshots(app:&App)->Vec<(String,String,Value)>{let mut out=Vec::new();for world in app.store.worlds().unwrap_or_default(){if let Ok(snapshot)=app.herdr.snapshot(&world.session).await{out.push((world.id,world.session,snapshot))}}out}
async fn machine_status()->ApiResult<Value>{Ok(Json(insight::machine().await))}
async fn shared_resources(State(app):State<App>)->ApiResult<Value>{let worlds=all_snapshots(&app).await;Ok(Json(json!(insight::resources(&worlds).await)))}
async fn shipped_today(State(app):State<App>)->ApiResult<Value>{
    let worlds=all_snapshots(&app).await;
    let mut dirs:Vec<String>=worlds.iter().flat_map(|(_,_,snapshot)|snapshot["panes"].as_array().cloned().unwrap_or_default()).filter_map(|pane|pane["foreground_cwd"].as_str().or(pane["cwd"].as_str()).map(str::to_owned)).collect();
    dirs.sort();dirs.dedup();
    Ok(Json(insight::shipped(dirs).await))
}
// Braindump: a thought typed in the office, kept as a timestamped line the assistant reads with its briefing.
#[derive(Deserialize)]struct NoteInput{text:String}
async fn list_notes(State(app):State<App>)->ApiResult<Value>{let path=app.store.root.join("assistant/notes.md");let text=std::fs::read_to_string(&path).unwrap_or_default();Ok(Json(json!({"path":path,"notes":text.lines().rev().take(50).collect::<Vec<_>>()})))}
async fn add_note(State(app):State<App>,Json(input):Json<NoteInput>)->ApiResult<Value>{
    use std::io::Write;use std::os::unix::fs::OpenOptionsExt;
    let text=input.text.trim().replace('\n'," ");
    if text.is_empty()||text.len()>2000{return Err(anyhow::anyhow!("Write a note of 1–2,000 characters").into())}
    let dir=app.store.root.join("assistant");std::fs::create_dir_all(&dir).map_err(anyhow::Error::from)?;
    let line=format!("- {} · {}\n",chrono::Local::now().format("%Y-%m-%d %H:%M"),text);
    std::fs::OpenOptions::new().create(true).append(true).mode(0o600).open(dir.join("notes.md")).and_then(|mut file|file.write_all(line.as_bytes())).map_err(anyhow::Error::from)?;
    Ok(Json(json!({"saved":line.trim()})))
}
// Owner-clicked: open a worker's local dev server in the default browser. Only loopback http URLs are allowed.
#[derive(Deserialize)]struct OpenLocal{url:String}
async fn open_local(Json(input):Json<OpenLocal>)->ApiResult<Value>{
    let url=input.url.trim();
    let rest=url.strip_prefix("http://127.0.0.1:").or_else(||url.strip_prefix("http://localhost:")).ok_or_else(||anyhow::anyhow!("Only local http://127.0.0.1 or localhost addresses can be opened"))?;
    let port=rest.split(['/','?','#']).next().unwrap_or("");
    if port.is_empty()||!port.chars().all(|c|c.is_ascii_digit())||url.len()>500||url.chars().any(|c|c.is_whitespace()||c.is_control()){return Err(anyhow::anyhow!("That is not a local address").into())}
    tokio::process::Command::new("open").arg(url).status().await?;
    Ok(Json(json!({"opened":true})))
}
#[derive(Deserialize)]struct SearchQuery{q:String}
async fn search_terminals(State(app):State<App>,axum::extract::Query(query):axum::extract::Query<SearchQuery>)->ApiResult<Value>{
    let worlds:Vec<(String,String,String)>=app.store.worlds()?.into_iter().map(|world|(world.id,world.name,world.session)).collect();
    Ok(Json(json!(insight::search(&app.herdr,&worlds,&query.q).await?)))
}
// Read-only gist of a pane's latest output for the in-world status card; never sends input.
async fn pane_gist(State(app):State<App>,Path((id,pane)):Path<(String,String)>)->ApiResult<Value>{
    let world=app.store.world(&id)?;
    let text=app.herdr.text(Some(&world.session),&["pane","read",&pane,"--source","recent","--lines","60"]).await?;
    let (message,activity)=herdr::pane_gist(&text);
    Ok(Json(json!({"message":message,"activity":activity,"tool":herdr::pane_tool(&text)})))
}
#[derive(Deserialize)]struct AttentionReply{text:String}
// Owner-clicked answer at the door: send it to the worker's live pane as a visible prompt, then resolve with the same text.
// A working agent is never interrupted, and a failed send leaves the item open.
async fn reply_attention(State(app):State<App>,Path((id,item)):Path<(String,String)>,Json(input):Json<AttentionReply>)->ApiResult<Value>{
    let text=input.text.trim();
    if text.is_empty()||text.len()>2000{return Err(anyhow::anyhow!("Write an answer of 1–2,000 characters").into())}
    let world=app.store.world(&id)?;
    let found=app.store.attention(&id)?.into_iter().find(|entry|entry["id"]==item.as_str()).ok_or_else(||anyhow::anyhow!("That request is already resolved or gone"))?;
    let snapshot=app.herdr.snapshot(&world.session).await?;
    let pane=snapshot["panes"].as_array().and_then(|panes|panes.iter().find(|pane|pane["terminal_id"]==found["terminal"])).cloned().ok_or_else(||anyhow::anyhow!("That worker's pane is closed, so the answer cannot be delivered. Resolve it instead"))?;
    let pane_id=pane["pane_id"].as_str().unwrap_or_default().to_owned();
    if pane["agent_status"]=="working"{return Err(anyhow::anyhow!("The worker is busy right now. Try again when it stops, or open its desk").into())}
    let prompt=format!("The owner answered your Little HQ request \"{}\":\n\n{text}\n\nContinue with this answer. Report to Little HQ again if you need the owner.",found["title"].as_str().unwrap_or("request"));
    let _guard=app.agent_action_lock.lock().await;
    let sent=app.herdr.json(Some(&world.session),&["agent","prompt",&pane_id,&prompt]).await;
    let _=ledger::record(&app.store,"owner","reply",&id,&format!("Answered \"{}\" in pane {pane_id}",found["title"].as_str().unwrap_or("")),if sent.is_ok(){"sent"}else{"failed"});
    sent.map_err(|error|anyhow::anyhow!("Herdr did not accept the answer: {error}"))?;
    app.store.attention_state(&id,&item,"resolved",Some(&format!("{text} (sent to the worker)")))?;
    Ok(Json(json!({"sent":true,"pane":pane_id})))
}
async fn board(State(app):State<App>,Path(id):Path<String>)->ApiResult<board::Board>{Ok(Json(app.boards.board(&app.store,&id)?))}
async fn board_paths(State(app):State<App>,Path(id):Path<String>)->ApiResult<board::BoardPaths>{Ok(Json(board::Boards::paths(&app.store,&id)?))}
#[derive(Deserialize)]struct NewTask{title:String,#[serde(default)]notes:String,group:Option<String>,priority:Option<String>}
async fn add_task(State(app):State<App>,Path(id):Path<String>,Json(input):Json<NewTask>)->ApiResult<board::Task>{Ok(Json(app.boards.add_with_details(&app.store,&id,&input.title,&input.notes,input.group.as_deref(),input.priority.as_deref())?))}
#[derive(Deserialize)]struct NewGroup{name:String}
async fn add_group(State(app):State<App>,Path(id):Path<String>,Json(input):Json<NewGroup>)->ApiResult<board::Group>{Ok(Json(app.boards.add_group(&app.store,&id,&input.name)?))}
#[derive(Deserialize)]struct TaskMetadata{group:String,priority:Option<String>}
async fn task_metadata(State(app):State<App>,Path((id,task)):Path<(String,String)>,Json(input):Json<TaskMetadata>)->ApiResult<board::Task>{Ok(Json(app.boards.set_metadata(&app.store,&id,&task,&input.group,input.priority.as_deref())?))}
#[derive(Deserialize)]struct TaskTitle{expected:String,title:String}
async fn task_title(State(app):State<App>,Path((id,task)):Path<(String,String)>,Json(input):Json<TaskTitle>)->ApiResult<board::Task>{Ok(Json(app.boards.set_title(&app.store,&id,&task,&input.expected,&input.title)?))}
#[derive(Deserialize)]struct TaskNote{note:String}
async fn task_note(State(app):State<App>,Path((id,task)):Path<(String,String)>,Json(input):Json<TaskNote>)->ApiResult<board::Task>{Ok(Json(app.boards.append_note(&app.store,&id,&task,&input.note)?))}
#[derive(Deserialize)]struct CuratedAction{number:u32,title:String,details:String}
#[derive(Deserialize)]struct DraftAction{draft_id:String,numbers:Vec<u32>,title:String,details:String}
#[derive(Deserialize)]struct IntakeSelection{#[serde(default)]numbers:Vec<u32>,#[serde(default)]edits:Vec<CuratedAction>,#[serde(default)]drafts:Vec<DraftAction>}
async fn add_intake_tasks(State(app):State<App>,Path((world,intake)):Path<(String,String)>,Json(input):Json<IntakeSelection>)->ApiResult<Vec<board::Task>>{
    let _guard=app.agent_action_lock.lock().await;
    let result=app.assistant.intake(&intake)?;
    if result.state!="ready"{return Err(anyhow::anyhow!("Assistant actionables are not ready").into())}
    app.assistant.intake_source(&intake)?;
    if !input.drafts.is_empty(){
        if !input.numbers.is_empty()||!input.edits.is_empty(){return Err(anyhow::anyhow!("Submit drafts or numbered actionables, not both").into())}
        if input.drafts.len()>100{return Err(anyhow::anyhow!("Choose at most 100 draft tasks").into())}
        let existing_review=app.assistant.review(&app.store,&app.boards,&world,&intake)?;
        let mut ids=std::collections::HashSet::new();
        for draft in &input.drafts{
            let Ok(draft_id)=uuid::Uuid::parse_str(&draft.draft_id) else{return Err(anyhow::anyhow!("Invalid draft ID").into())};
            if !ids.insert(draft_id){return Err(anyhow::anyhow!("Duplicate draft ID").into())}
            if existing_review.drafts.iter().any(|item|uuid::Uuid::parse_str(&item.draft_id).ok()==Some(draft_id)&&item.linked_task_id.is_some()){return Err(anyhow::anyhow!("Draft is linked to an existing board task").into())}
            if draft.numbers.is_empty()||draft.numbers.len()>100{return Err(anyhow::anyhow!("Draft needs 1–100 source numbers").into())}
            let mut sources=std::collections::HashSet::new();
            if draft.numbers.iter().any(|number|!sources.insert(*number)||!result.actionables.iter().any(|a|a.number==*number)){return Err(anyhow::anyhow!("Draft has a duplicate or unknown source number").into())}
            if draft.title.trim().is_empty()||draft.title.len()>240||draft.title.contains(['\n','\r']){return Err(anyhow::anyhow!("Draft title must be one line of at most 240 characters").into())}
            if draft.details.len()>4000{return Err(anyhow::anyhow!("Draft details must be at most 4,000 characters").into())}
        }
        let mut added=Vec::new();
        for draft in input.drafts{
            let mut numbers=draft.numbers;numbers.sort_unstable();
            let labels=numbers.iter().map(|number|format!("#{number}")).collect::<Vec<_>>().join(", ");
            let draft_id=uuid::Uuid::parse_str(&draft.draft_id).expect("validated draft UUID");
            let source=assistant::draft_source(&intake,draft_id);
            let notes=if draft.details.trim().is_empty(){format!("{source}\nProposals: {labels}")}else{format!("{source}\nProposals: {labels}\n\n{}",draft.details.trim())};
            added.push(app.boards.add_with_notes(&app.store,&world,&draft.title,&notes,Some(&source))?);
        }
        return Ok(Json(added))
    }
    if input.numbers.is_empty()||input.numbers.len()>100{return Err(anyhow::anyhow!("Choose 1–100 actionables").into())}
    let mut numbers=std::collections::HashSet::new();let mut selected=Vec::new();
    for number in input.numbers {
        if !numbers.insert(number){return Err(anyhow::anyhow!("Duplicate actionable number").into())}
        selected.push((number,result.actionables.iter().find(|a|a.number==number).ok_or_else(||anyhow::anyhow!("Actionable number not found"))?));
    }
    if input.edits.len()>100{return Err(anyhow::anyhow!("Too many edited actionables").into())}
    let mut edits=std::collections::HashMap::new();
    for edit in input.edits{
        if !numbers.contains(&edit.number){return Err(anyhow::anyhow!("Edited actionable is not selected").into())}
        if edit.title.trim().is_empty()||edit.title.len()>240||edit.title.contains(['\n','\r']){return Err(anyhow::anyhow!("Edited title must be one line of at most 240 characters").into())}
        if edit.details.len()>4000{return Err(anyhow::anyhow!("Edited details must be at most 4,000 characters").into())}
        if edits.insert(edit.number,edit).is_some(){return Err(anyhow::anyhow!("Duplicate actionable edit").into())}
    }
    let mut added=Vec::new();
    for (number,action) in selected {
        let source=format!("Source: [Worklog intake #{number}](../../assistant/intakes/{intake}/source.md)");
        let edited=edits.get(&number);let title=edited.map(|edit|edit.title.trim()).unwrap_or(&action.title);let details=edited.map(|edit|edit.details.trim()).unwrap_or(&action.details);
        let notes=if details.is_empty(){source.clone()}else{format!("{source}\n\n{details}")};
        added.push(app.boards.add_with_notes(&app.store,&world,title,&notes,Some(&source))?);
    }
    Ok(Json(added))
}
async fn intake_review(State(app):State<App>,Path((world,intake)):Path<(String,String)>)->ApiResult<assistant::Review>{Ok(Json(app.assistant.review(&app.store,&app.boards,&world,&intake)?))}
async fn save_intake_review(State(app):State<App>,Path((world,intake)):Path<(String,String)>,Json(review):Json<assistant::Review>)->ApiResult<assistant::Review>{Ok(Json(app.assistant.save_review(&app.store,&app.boards,&world,&intake,review)?))}
#[derive(Deserialize)]struct LinkDraft{task_id:String}
async fn link_intake_draft(State(app):State<App>,Path((world,intake,draft)):Path<(String,String,String)>,Json(input):Json<LinkDraft>)->ApiResult<assistant::Review>{
    let _guard=app.agent_action_lock.lock().await;
    let id=uuid::Uuid::parse_str(&draft).map_err(|_|anyhow::anyhow!("Invalid draft ID"))?;
    let review=app.assistant.review(&app.store,&app.boards,&world,&intake)?;
    let item=review.drafts.iter().find(|item|uuid::Uuid::parse_str(&item.draft_id).ok()==Some(id)).ok_or_else(||anyhow::anyhow!("Draft not found in review"))?;
    if item.added{return Err(anyhow::anyhow!("Draft already created a board task").into())}
    if item.linked_task_id.as_deref().is_some_and(|existing|existing!=input.task_id){return Err(anyhow::anyhow!("Draft is already linked to another task").into())}
    let mut numbers=item.numbers.clone();numbers.sort_unstable();
    let labels=numbers.iter().map(|number|format!("#{number}")).collect::<Vec<_>>().join(", ");
    app.boards.link_source(&app.store,&world,&input.task_id,&assistant::draft_source(&intake,id),&labels)?;
    Ok(Json(app.assistant.review(&app.store,&app.boards,&world,&intake)?))
}
#[derive(Deserialize)]struct MoveTask{state:String,expected_state:Option<String>}
async fn move_task(State(app):State<App>,Path((id,task)):Path<(String,String)>,Json(input):Json<MoveTask>)->ApiResult<board::Task>{
    let changed=if let Some(expected)=input.expected_state.as_deref(){app.boards.move_task_if_state(&app.store,&id,&task,expected,&input.state)?}else{app.boards.move_task(&app.store,&id,&task,&input.state)?};
    let note=match input.state.as_str(){"completed"=>Some("Owner accepted the card as completed"),"cancelled"=>Some("Owner cancelled the card"),_=>None};
    if let Some(note)=note{let _=app.store.resolve_task_reports(&id,&task,note);}
    Ok(Json(changed))
}
#[derive(Deserialize)]struct AssignTask{pane:String}
async fn assign_task(State(app):State<App>,Path((id,task)):Path<(String,String)>,Json(input):Json<AssignTask>)->ApiResult<assignments::Assignment>{let _guard=app.agent_action_lock.lock().await;let summary=format!("Assign card {task} to pane {}",input.pane);let result=assignments::assign(&app.store,&app.boards,&app.herdr,&id,&task,&input.pane).await;let _=ledger::record(&app.store,"owner","assign",&id,&summary,match &result{Ok(done)=>done.state.as_str(),Err(_)=>"failed"});Ok(Json(result?))}
async fn assignments(State(app):State<App>,Path(id):Path<String>)->ApiResult<Vec<assignments::Assignment>>{Ok(Json(assignments::list(&app.store,&id)?))}
#[derive(Deserialize)]struct WorklogRange{minutes:i64}
async fn worklog_preview(State(app):State<App>,Json(input):Json<WorklogRange>)->ApiResult<worklog::Preview>{Ok(Json(app.worklog.preview(input.minutes).await?))}
async fn worklog_clip(State(app):State<App>,Json(input):Json<worklog::ClipRequest>)->ApiResult<worklog::ClipJob>{let _guard=app.agent_action_lock.lock().await;Ok(Json(app.worklog.start_clip(&app.store,input).await?))}
async fn recent_worklog_clips(State(app):State<App>)->ApiResult<Vec<worklog::RecentClipRequest>>{Ok(Json(worklog::Worklog::recent_clips(&app.store)?))}
async fn worklog_job(State(app):State<App>,Path(id):Path<String>)->ApiResult<worklog::JobStatus>{Ok(Json(app.worklog.job(&id).await?))}
#[derive(Deserialize)]struct ScreenshotTime{at:String}
async fn worklog_screenshot(State(app):State<App>,Query(input):Query<ScreenshotTime>)->Result<Response,ApiError>{
    let (bytes,mime)=app.worklog.screenshot(&input.at).await?;
    Ok(([(header::CONTENT_TYPE,mime),(header::CACHE_CONTROL,"no-store")],bytes).into_response())
}
async fn assistant_summary(State(app):State<App>)->ApiResult<Value>{let mut summary=app.assistant.summary()?;summary["live"]=json!(app.assistant.live(&app.herdr).await);Ok(Json(summary))}
async fn assistant_briefing(State(app):State<App>)->ApiResult<Value>{Ok(Json(json!({"path":app.store.root.join("assistant/briefing.md"),"text":app.assistant.briefing_text()?})))}
// Owner-clicked Ctrl-C to a live agent pane: stops the current turn, never kills the process.
async fn interrupt_pane(State(app):State<App>,Path((id,pane)):Path<(String,String)>)->ApiResult<Value>{
    let world=app.store.world(&id)?;let snapshot=app.herdr.snapshot(&world.session).await?;
    let found=snapshot["panes"].as_array().and_then(|panes|panes.iter().find(|item|item["pane_id"]==pane.as_str())).cloned().ok_or_else(||anyhow::anyhow!("That pane is not live in this office"))?;
    let name=found["agent"].as_str().unwrap_or("terminal").to_owned();
    let result=app.herdr.run(Some(&world.session),&["pane","send-keys",&pane,"C-c"]).await;
    let _=ledger::record(&app.store,"owner","interrupt",&id,&format!("Sent Ctrl-C to {name} in pane {pane}"),if result.is_ok(){"sent"}else{"failed"});
    result?;Ok(Json(json!({"sent":true})))
}
async fn activity_list(State(app):State<App>)->ApiResult<Vec<activity::Change>>{Ok(Json(activity::list(&app.store,None,100)?))}
async fn assistant_authority(State(app):State<App>)->ApiResult<ledger::Authority>{Ok(Json(ledger::authority(&app.store)?))}
async fn save_assistant_authority(State(app):State<App>,Json(input):Json<ledger::Authority>)->ApiResult<ledger::Authority>{Ok(Json(ledger::set_authority(&app.store,input)?))}
async fn assistant_ledger(State(app):State<App>)->ApiResult<Vec<ledger::Entry>>{Ok(Json(ledger::list(&app.store,200)?))}
async fn assistant_memory(State(app):State<App>)->ApiResult<Value>{Ok(Json(json!({"path":app.store.root.join("assistant/memory.md"),"text":app.assistant.memory()?})))}
#[derive(Deserialize)]struct AssistantMemoryUpdate{expected:String,text:String}
async fn save_assistant_memory(State(app):State<App>,Json(input):Json<AssistantMemoryUpdate>)->ApiResult<Value>{Ok(Json(json!({"path":app.store.root.join("assistant/memory.md"),"text":app.assistant.save_memory(&input.expected,&input.text)?})))}
#[derive(Deserialize)]struct AssistantMessage{text:String}
async fn assistant_message(State(app):State<App>,Json(input):Json<AssistantMessage>)->ApiResult<Value>{app.assistant.message(&app.herdr,&input.text).await?;Ok(Json(json!({"submitted":true})))}
#[derive(Deserialize)]struct AssistantChoice{session:String,pane:String}
async fn configure_assistant(State(app):State<App>,Json(input):Json<AssistantChoice>)->ApiResult<assistant::AssistantConfig>{Ok(Json(app.assistant.configure(&app.herdr,&input.session,&input.pane).await?))}
#[derive(Deserialize)]struct IntakeRequest{request_id:String,from:String,to:String,transcript:String,#[serde(default)]screenshot_times:Vec<String>,#[serde(default)]clip_job_id:Option<String>}
async fn assistant_intake(State(app):State<App>,Json(input):Json<IntakeRequest>)->ApiResult<assistant::Intake>{
    let _guard=app.agent_action_lock.lock().await;
    let clip_id=if let Some(job_id)=input.clip_job_id.as_deref(){Some(app.worklog.verified_clip(&app.store,job_id,&input.from,&input.to).await?)}else{None};
    let screenshots=app.worklog.review_screenshots(&input.from,&input.to,&input.screenshot_times).await?;
    Ok(Json(app.assistant.request_actionables(&app.herdr,&input.request_id,&input.from,&input.to,&input.transcript,&screenshots,clip_id.as_deref()).await?))
}
async fn assistant_intake_status(State(app):State<App>,Path(id):Path<String>)->ApiResult<assistant::Intake>{Ok(Json(app.assistant.intake(&id)?))}
async fn recent_intakes(State(app):State<App>)->ApiResult<Vec<assistant::RecentIntake>>{Ok(Json(app.assistant.recent_intakes()?))}
async fn assistant_intake_source(State(app):State<App>,Path(id):Path<String>)->ApiResult<Value>{Ok(Json(json!({"source":app.assistant.intake_source_text(&id)?})))}
async fn assistant_terminal(State(app):State<App>,ws:WebSocketUpgrade)->Result<Response,ApiError>{
    let config=app.assistant.config()?.ok_or_else(||anyhow::anyhow!("Choose an assistant agent first"))?;
    let snapshot=app.herdr.snapshot(&config.session).await?;
    if !snapshot["panes"].as_array().is_some_and(|panes|panes.iter().any(|p|p["pane_id"]==config.pane&&p["terminal_id"]==config.terminal)){return Err(anyhow::anyhow!("Assistant terminal is no longer open").into())}
    Ok(ws.protocols(["littlehq"]).max_message_size(100000).on_upgrade(move|socket|terminal::bridge(socket,app.herdr,config.session,config.terminal,true,120,36)))
}
#[derive(Deserialize)]struct TerminalOptions{#[serde(default)]control:bool,cols:Option<u16>,rows:Option<u16>}
async fn terminal_ws(State(app):State<App>,Path((id,terminal)):Path<(String,String)>,Query(options):Query<TerminalOptions>,ws:WebSocketUpgrade,_headers:HeaderMap)->Result<Response,ApiError>{
    let cols=options.cols.unwrap_or(120);let rows=options.rows.unwrap_or(36);
    if !(2..=500).contains(&cols)||!(2..=500).contains(&rows){return Err(anyhow::anyhow!("Invalid terminal dimensions").into())}
    let world=app.store.world(&id)?;
    let snapshot=app.herdr.snapshot(&world.session).await?;
    if !snapshot["panes"].as_array().is_some_and(|p|p.iter().any(|p|p["terminal_id"]==terminal)) {return Err(anyhow::anyhow!("Terminal is no longer in this world").into())}
    Ok(ws.protocols(["littlehq"]).max_message_size(100000).on_upgrade(move|socket|terminal::bridge(socket,app.herdr,world.session,terminal,options.control,cols,rows)))
}
async fn request_update(State(app):State<App>,Path((id,pane)):Path<(String,String)>)->ApiResult<updates::Update>{Ok(Json(app.updates.request(&app.store,&app.herdr,&id,&pane).await?))}
async fn latest_update(State(app):State<App>,Path((id,pane)):Path<(String,String)>)->ApiResult<Option<updates::Update>>{Ok(Json(app.updates.latest(&app.store,&id,&pane)?))}
async fn request_room_update(State(app):State<App>,Path((id,workspace)):Path<(String,String)>)->ApiResult<updates::Update>{Ok(Json(app.updates.request_room(&app.store,&app.herdr,&id,&workspace).await?))}
async fn latest_room_update(State(app):State<App>,Path((id,workspace)):Path<(String,String)>)->ApiResult<Option<updates::Update>>{Ok(Json(app.updates.latest_room(&app.store,&id,&workspace)?))}
async fn update_status(State(app):State<App>,Path((id,update)):Path<(String,String)>)->ApiResult<updates::Update>{Ok(Json(app.updates.read(&app.store,&id,&update)?))}
// While the owner's door is closed and they opted in, send new door items to the assistant for triage (never action).
async fn triage_while_away(app:&App)->anyhow::Result<()>{
    let authority=ledger::authority(&app.store)?;
    if !authority.triage_when_away||app.assistant.config()?.is_none(){return Ok(())}
    let state_path=app.store.root.join("assistant/triaged.json");
    let mut state:Value=std::fs::read(&state_path).ok().and_then(|bytes|serde_json::from_slice(&bytes).ok()).unwrap_or_else(||json!({"ids":[],"last_sent":0}));
    let now=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as u64;
    if now.saturating_sub(state["last_sent"].as_u64().unwrap_or(0))<120_000{return Ok(())}
    let seen:std::collections::HashSet<String>=state["ids"].as_array().into_iter().flatten().filter_map(|id|id.as_str().map(str::to_owned)).collect();
    let mut fresh=Vec::new();
    for world in app.store.worlds()?.into_iter().filter(|world|world.dnd){
        for item in app.store.attention(&world.id)?{
            let Some(id)=item["id"].as_str() else{continue};
            if item["state"]=="pending"&&!seen.contains(id){fresh.push((world.name.clone(),world.id.clone(),item.clone()))}
        }
    }
    if fresh.is_empty(){return Ok(())}
    let mut text=format!("The owner's door is closed and they asked you to triage new items while away. {} new item(s):\n",fresh.len());
    for (name,_,item) in fresh.iter().take(12){text.push_str(&format!("- [{}] {} ({}): {}\n",name,item["title"].as_str().unwrap_or(""),item["kind"].as_str().unwrap_or(""),item["summary"].as_str().unwrap_or("").chars().take(300).collect::<String>()))}
    text.push_str("For each: say what it needs, how urgent it is, and your recommended response, ready for the owner's return. Do not resolve, hire, assign or reply to workers unless the owner directly asks.");
    let result=app.assistant.message(&app.herdr,&text).await;
    let _=ledger::record(&app.store,"little-hq","triage","",&format!("Sent {} door item(s) to the assistant while the door was closed",fresh.len()),if result.is_ok(){"sent"}else{"failed"});
    if result.is_ok(){
        let mut ids:Vec<Value>=state["ids"].as_array().cloned().unwrap_or_default();ids.extend(fresh.iter().filter_map(|(_,_,item)|item["id"].as_str().map(|id|json!(id))));
        let keep=ids.len().saturating_sub(2000);state=json!({"ids":ids[keep..],"last_sent":now});
        crate::store::private_write(&state_path,&serde_json::to_vec(&state)?)?;
    }
    Ok(())
}
async fn observe_worlds(app:App){
    let mut interval=tokio::time::interval(Duration::from_secs(2));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut departments:std::collections::HashMap<String,std::collections::BTreeSet<String>>=std::collections::HashMap::new();
    loop {
        interval.tick().await;
        if let Ok(worlds)=app.store.worlds(){
            let mut snapshots=Vec::new();
            let mut pending=stream::iter(worlds.into_iter().map(|world|{
                let herdr=app.herdr.clone();
                async move {let result=herdr.snapshot(&world.session).await;(world,result)}
            })).buffer_unordered(4);
            while let Some((world,result))=pending.next().await {
                if let Ok(snapshot)=result {
                    let ids=workspace_ids(&snapshot);
                    let now:std::collections::BTreeSet<String>=ids.iter().cloned().collect();
                    if let Some(before)=departments.get(&world.id){
                        for id in now.difference(before){let _=activity::record(&app.store,&world.id,"department",&format!("Department {id} opened in Herdr"));dress_new_department(&app,&world,&snapshot,id).await;}
                        for id in before.difference(&now){let _=activity::record(&app.store,&world.id,"department",&format!("Department {id} closed in Herdr (saved profile kept)"));}
                    }
                    departments.insert(world.id.clone(),now);
                    let _=app.store.reconcile_rooms(&world.id,&ids);
                    let _=app.store.save_observation(&world.id,&snapshot);
                    if let Some(agents)=snapshot["agents"].as_array(){let _=app.store.observe(&world.id,agents);}
                    let live:Vec<(String,String)>=snapshot["panes"].as_array().into_iter().flatten().filter_map(|pane|Some((pane["terminal_id"].as_str()?.to_owned(),pane["agent_status"].as_str().unwrap_or("unknown").to_owned()))).collect();
                    if let Ok(count@1..)=app.store.retire_stale_attention(&world.id,&live,app.assistant.config().ok().flatten().filter(|config|config.session==world.session).map(|config|config.terminal).as_deref()){let _=activity::record(&app.store,&world.id,"attention",&format!("{count} outdated alerts closed automatically"));}
                    snapshots.push((world.id,snapshot));
                }
            }
            let _=app.assistant.briefing(&app.store,&app.boards,&snapshots);
            let _=triage_while_away(&app).await;
        }
    }
}
// The office grows with the work: when a department opens and this world has an architect that is free, ask it once
// (a deterministic request ID per department) to propose dressing for the new room. The owner still previews and applies.
async fn dress_new_department(app:&App,world:&store::World,snapshot:&Value,workspace:&str){
    let Some(studio)=world.rooms.iter().find(|room|room.role.as_deref()==Some("architect")&&room.archived_at.is_none()) else{return};
    if studio.workspace_id==workspace{return}
    let Some(pane)=snapshot["panes"].as_array().and_then(|panes|panes.iter().find(|pane|pane["workspace_id"]==studio.workspace_id.as_str()&&pane["agent"].is_string()&&["idle","done"].contains(&pane["agent_status"].as_str().unwrap_or("")))) else{return};
    let label=snapshot["workspaces"].as_array().and_then(|spaces|spaces.iter().find(|space|space["workspace_id"]==workspace)).and_then(|space|space["label"].as_str()).unwrap_or(workspace).to_owned();
    let id=uuid::Uuid::new_v5(&uuid::Uuid::NAMESPACE_OID,format!("{}:{workspace}:dress",world.id).as_bytes()).to_string();
    let brief=format!("A new department opened: \"{label}\" (workspace {workspace}). Keep the current office look and propose dressing for this room only: a rug and decor that suit its goal, plus looks for its workers. Keep every other room's style as it is.");
    let _guard=app.agent_action_lock.lock().await;
    let _=appearance::request(&app.store,&app.herdr,&world.id,appearance::RequestInput{id,pane:pane["pane_id"].as_str().unwrap_or_default().to_owned(),brief}).await;
}
#[cfg(test)]mod tests{
    use super::*;
    #[test]fn exact_origins_and_tokens(){assert!(!origin_allowed("https://evil.example","http://127.0.0.1:43170"));assert!(!origin_allowed("http://127.0.0.1:43170.evil.example","http://127.0.0.1:43170"));assert!(constant_equal(b"abc",b"abc"));assert!(!constant_equal(b"abc",b"abd"));}
    #[test]fn text_artifact_preview_is_bounded_and_read_only(){
        let temp=tempfile::tempdir().unwrap();let note=temp.path().join("deliverable.md");
        std::fs::write(&note,"# Result\n\nReviewed.\n").unwrap();
        assert_eq!(read_text_artifact(note.to_str().unwrap()).unwrap()["text"],"# Result\n\nReviewed.\n");
        assert!(read_text_artifact("https://example.test/result.md").is_err());
        assert!(read_text_artifact(temp.path().to_str().unwrap()).is_err());
        std::fs::write(&note,vec![b'x';200_001]).unwrap();assert!(read_text_artifact(note.to_str().unwrap()).is_err());
        std::fs::write(&note,[b'a',0,b'b']).unwrap();assert!(read_text_artifact(note.to_str().unwrap()).is_err());
    }
    #[test]fn image_artifact_preview_checks_format_and_size(){
        let temp=tempfile::tempdir().unwrap();let image=temp.path().join("sample.png");
        std::fs::write(&image,b"\x89PNG\r\n\x1a\nexample").unwrap();
        assert_eq!(read_image_artifact(image.to_str().unwrap()).unwrap().1,"image/png");
        std::fs::write(&image,b"<script>not a PNG</script>").unwrap();assert!(read_image_artifact(image.to_str().unwrap()).is_err());
        std::fs::write(&image,vec![b'x';15_000_001]).unwrap();assert!(read_image_artifact(image.to_str().unwrap()).is_err());
        let svg=temp.path().join("sample.svg");std::fs::write(&svg,"<svg/>").unwrap();assert!(read_image_artifact(svg.to_str().unwrap()).is_err());
    }
}
