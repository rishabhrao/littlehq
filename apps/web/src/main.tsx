import React,{useCallback,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Bell,Bot,BriefcaseBusiness,Check,ChevronRight,ClipboardList,Coffee,DoorClosed,DoorOpen,Layers3,Mic2,Plus,RefreshCw,Settings2,UserRoundPlus,X} from 'lucide-react';
import {api,connectToken,token,World,Pane,Snapshot,Attention} from './api';
import {Office} from './Office';
import {Terminal} from './Terminal';
import {Board} from './Board';
import {Worklog} from './Worklog';
import {Assistant} from './Assistant';
import {QuickUpdate} from './QuickUpdate';
import './style.css';

type Session={name:string;running:boolean};
const storageKey='littlehq.world';
function App(){
 const [connected,setConnected]=useState(Boolean(token()));
 const [worlds,setWorlds]=useState<World[]>([]);
 const [worldId,setWorldId]=useState(localStorage.getItem(storageKey)||'');
 const [sessions,setSessions]=useState<Session[]>([]);
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [sceneState,setSceneState]=useState<'loading'|'live'|'disconnected'>('loading');
 const [lastObserved,setLastObserved]=useState<number|null>(null);
 const [attention,setAttention]=useState<Attention[]>([]);
 const [boardCounts,setBoardCounts]=useState<{planned:number;active:number}|null>(null);
 const [attentionDetail,setAttentionDetail]=useState<Attention|null>(null);
 const [resolutionNote,setResolutionNote]=useState('');
 const [selected,setSelected]=useState<Pane|null>(null);
 const [quickPane,setQuickPane]=useState<Pane|null>(null);
 const [editingRoom,setEditingRoom]=useState<string|null>(null);
 const [roomGoal,setRoomGoal]=useState('');
 const [boardOpen,setBoardOpen]=useState(false);
 const [worklogOpen,setWorklogOpen]=useState(false);
 const [assistantOpen,setAssistantOpen]=useState(false);
 const [error,setError]=useState('');
 const [adding,setAdding]=useState(false);
 const [hiring,setHiring]=useState(false);
 const [hireBusy,setHireBusy]=useState(false);
 const [hireRequestId,setHireRequestId]=useState(()=>crypto.randomUUID());
 const [hireWorkspace,setHireWorkspace]=useState('');
 const [hireName,setHireName]=useState('');
 const [hireKind,setHireKind]=useState('codex');
 const [hireCwd,setHireCwd]=useState('');
 const [hireGoal,setHireGoal]=useState('');
 const [hireTask,setHireTask]=useState('');
 const [name,setName]=useState('');
 const [session,setSession]=useState('');
 const [key,setKey]=useState('');
 const world=worlds.find(w=>w.id===worldId);
 const refresh=useCallback(async()=>{
  if(!token())return;
  try{
   const [list,available]=await Promise.all([api<World[]>('/worlds'),api<{sessions:Session[]}>('/sessions')]);
   setWorlds(list);setSessions(available.sessions.filter(s=>s.running));
   setWorldId(current=>{const next=list.some(w=>w.id===current)?current:list[0]?.id||'';if(next)localStorage.setItem(storageKey,next);return next});
   setError('');setConnected(true);
  }catch(e){setError((e as Error).message)}
 },[]);
 useEffect(()=>{refresh()},[refresh,connected]);
 useEffect(()=>{if(!worldId||!connected)return;let active=true;let inFlight=false;
  const poll=async()=>{if(inFlight)return;inFlight=true;try{const [scene,queue]=await Promise.allSettled([api<{world:World;snapshot:Snapshot;observed_at:number}>(`/worlds/${worldId}/snapshot`),api<Attention[]>(`/worlds/${worldId}/attention`)]);if(!active)return;
   if(scene.status==='fulfilled'){setSnapshot(scene.value.snapshot);setWorlds(list=>{const previous=list.find(w=>w.id===worldId);return previous&&JSON.stringify(previous)===JSON.stringify(scene.value.world)?list:list.map(w=>w.id===worldId?scene.value.world:w)});setLastObserved(scene.value.observed_at);setSceneState('live')}else{setSnapshot(null);setSceneState('disconnected')}
   if(queue.status==='fulfilled')setAttention(queue.value);
   const failures=[scene.status==='rejected'&&`Herdr snapshot unavailable: ${scene.reason instanceof Error?scene.reason.message:'Unknown error'}`,queue.status==='rejected'&&`Attention queue unavailable: ${queue.reason instanceof Error?queue.reason.message:'Unknown error'}`].filter(Boolean);
   setError(failures.join(' · '));
  }finally{inFlight=false}};
  poll();const timer=setInterval(poll,2500);return()=>{active=false;clearInterval(timer)}
 },[worldId,connected]);
 useEffect(()=>{if(!worldId||!connected)return;let active=true;const load=async()=>{try{const data=await api<{tasks:{state:string}[]}>(`/worlds/${worldId}/board`);if(active)setBoardCounts({planned:data.tasks.filter(task=>task.state==='planned').length,active:data.tasks.filter(task=>task.state==='in_progress').length})}catch{if(active)setBoardCounts(null)}};load();const timer=setInterval(load,5000);return()=>{active=false;clearInterval(timer)}},[worldId,connected]);
 const switchWorld=(id:string)=>{setSelected(null);setQuickPane(null);setAttentionDetail(null);setResolutionNote('');setEditingRoom(null);setHiring(false);setHireRequestId(crypto.randomUUID());setBoardOpen(false);setWorklogOpen(false);setAssistantOpen(false);setSnapshot(null);setSceneState('loading');setLastObserved(null);setAttention([]);setBoardCounts(null);setWorldId(id);localStorage.setItem(storageKey,id)};
 const create=async()=>{if(!name.trim()||!session)return;try{const created=await api<World>('/worlds','POST',{name,session});setAdding(false);setName('');await refresh();switchWorld(created.id)}catch(e){setError((e as Error).message)}};
 const hire=async()=>{if(!world)return;setHireBusy(true);setError('');try{await api(`/worlds/${world.id}/staff`,'POST',{request_id:hireRequestId,workspace:hireWorkspace||null,name:hireName,kind:hireKind,cwd:hireCwd,goal:hireGoal,task:hireTask});setHiring(false);setHireRequestId(crypto.randomUUID());setHireName('');setHireGoal('');setHireTask('')}catch(e){setError((e as Error).message)}finally{setHireBusy(false)}};
 const dnd=async()=>{if(!world)return;try{const changed=await api<World>(`/worlds/${world.id}/dnd`,'PATCH',{enabled:!world.dnd});setWorlds(list=>list.map(w=>w.id===changed.id?changed:w))}catch(e){setError((e as Error).message)}};
 const saveRoomGoal=async()=>{if(!world||!editingRoom)return;try{const changed=await api<World>(`/worlds/${world.id}/rooms/${encodeURIComponent(editingRoom)}`,'PATCH',{goal:roomGoal});setWorlds(list=>list.map(w=>w.id===changed.id?changed:w));setEditingRoom(null)}catch(e){setError((e as Error).message)}};
 const mark=async(item:Attention,state:'dismissed'|'resolved'|'pending',note?:string)=>{if(!world)return;try{await api(`/worlds/${world.id}/attention/${item.id}`,'PATCH',{state,note});setAttention(items=>state==='resolved'?items.filter(x=>x.id!==item.id):items.map(x=>x.id===item.id?{...x,state}:x))}catch(e){setError((e as Error).message)}};
 const attentionPane=(item:Attention)=>snapshot?.panes.find(p=>p.terminal_id===item.terminal);
 const openAttention=(item:Attention)=>{setResolutionNote('');setAttentionDetail(item)};
 const enterFromAttention=(item:Attention)=>{const pane=attentionPane(item);if(pane)setSelected(pane);else setError('That terminal is no longer open in Herdr.')};
 const attentionLabel=(kind:string)=>({decision:'Decision needed',blocked:'Blocked',review:'Ready for review',fyi:'For your information',done:'Turn finished'} as Record<string,string>)[kind]||'Attention';
 const workspaces=snapshot?.workspaces||[];const panes=snapshot?.panes||[];
 const busy=panes.filter(p=>p.agent_status==='working').length;const ready=panes.filter(p=>p.agent_status==='done').length;const waiting=attention.filter(a=>a.state==='pending');const parked=attention.filter(a=>a.state==='dismissed');
 return <main className="app">
  <aside className="rail"><div className="logo"><span className="logo-mark"><Layers3 size={20}/></span><div><strong>littlehq</strong><small>YOUR LIVING OFFICE</small></div></div>
   <div className="rail-label">YOUR WORLDS</div><nav className="world-list">{worlds.map(w=><button key={w.id} className={'world-link '+(worldId===w.id?'selected':'')} onClick={()=>switchWorld(w.id)}><span className="world-symbol"><BriefcaseBusiness size={16}/></span><span><b>{w.name}</b><small>{w.session}</small></span>{worldId===w.id&&<ChevronRight size={15}/>}</button>)}</nav>
   <button className="new-world" onClick={()=>setAdding(true)}><Plus size={17}/> Add a world</button>
   <div className="rail-bottom"><div className="connection"><span className={'pulse '+(error?'bad':'')}/>{error?'Connection needs attention':'Connected to Herdr'}</div><p>Sessions and agents keep running even when Little HQ closes.</p></div>
  </aside>
  <section className="content"><header className="topbar"><div><div className="eyebrow">THE OFFICE</div><h1>{world?.name||'Welcome to Little HQ'}</h1><p>{world?sceneState==='live'?`${world.session} · ${workspaces.length} departments · ${panes.length} desks`:`${world.session} · ${sceneState==='disconnected'?'Herdr unavailable':'Connecting to Herdr'}`:'Give a running Herdr session a world to step into.'}</p></div><div className="top-actions"><button className="focus-button" onClick={()=>setAssistantOpen(true)}><Bot size={16}/> Assistant</button>{world&&<button className="focus-button" onClick={()=>setHiring(true)}><UserRoundPlus size={16}/> Hire agent</button>}{world&&<button className="focus-button" onClick={()=>setWorklogOpen(true)}><Mic2 size={16}/> Worklog</button>}{world&&<button className="focus-button" onClick={()=>setBoardOpen(true)}><ClipboardList size={16}/> Task board</button>}{world&&<button className={'focus-button '+(world.dnd?'active':'')} onClick={dnd}>{world.dnd?<DoorClosed size={16}/>:<DoorOpen size={16}/>} {world.dnd?'Door closed · DND':'Door open'}</button>}<button className="icon-button" aria-label="Refresh sessions" title="Refresh sessions" onClick={refresh}><RefreshCw size={17}/></button></div></header>
   {error&&<div className="error" role="alert">{error}<button onClick={()=>setError('')} aria-label="Dismiss error"><X size={14}/></button></div>}
   {world?<div className="workspace">
    <div className="office-wrap"><div className="office-toolbar"><span className={'live-dot '+(sceneState==='disconnected'?'offline':'')}/> {sceneState==='live'?'LIVE WORLD':sceneState==='disconnected'?'HERDR DISCONNECTED':'CONNECTING'} <span className="toolbar-hint">{sceneState==='live'?'Drag to orbit · scroll to zoom · click a monitor to work':lastObserved?`Last observed ${new Date(lastObserved).toLocaleTimeString()}`:'Waiting for a Herdr snapshot'}</span></div>{snapshot&&sceneState==='live'?<Office world={world} snapshot={snapshot} attention={attention} boardCounts={boardCounts} onEnter={setSelected} onAttention={openAttention} onBoard={()=>setBoardOpen(true)}/>:<div className="loading">{sceneState==='disconnected'?'The room is unavailable while Herdr reconnects. Your saved attention items remain at the door.':'Opening the office…'}</div>}
     <div className="scene-caption"><span><b>{sceneState==='live'?busy:'—'}</b> at work</span><span><b>{sceneState==='live'?ready:'—'}</b> finished</span><span><b>{attention.length}</b> open attention items</span></div>
    </div>
    <aside className="sidebar"><div className="dashboard-card"><div className="section-title"><span>AT A GLANCE</span><Settings2 size={15}/></div><div className="metrics"><div><strong>{sceneState==='live'?workspaces.length:'—'}</strong><small>departments</small></div><div><strong>{sceneState==='live'?busy:'—'}</strong><small>working</small></div><div><strong>{attention.length}</strong><small>open alerts</small></div></div><div className="status-list">{workspaces.map(space=>{const members=panes.filter(p=>p.workspace_id===space.workspace_id);const goal=world.rooms.find(room=>room.workspace_id===space.workspace_id)?.goal||'';return <div key={space.workspace_id}><span>{space.label||space.workspace_id}</span><small>{goal||`${members.filter(p=>p.agent_status==='working').length} active · ${members.length} desks`}</small><button className="room-goal-button" onClick={()=>{setEditingRoom(space.workspace_id);setRoomGoal(goal)}}>{goal?'Edit goal':'Set room goal'}</button><div className="agent-roster">{members.filter(p=>p.agent).map(p=><div className="agent-row" key={p.terminal_id}><button onClick={()=>setQuickPane(p)} title="Quick update">{p.agent} · {p.agent_status}</button><button onClick={()=>setSelected(p)}>Enter</button></div>)}</div></div>})}</div></div>
     <div className="dashboard-card queue"><div className="section-title"><span><Bell size={14}/> AT YOUR DOOR</span><em>{waiting.length}</em></div>{world.dnd&&<div className="dnd-note"><Coffee size={16}/> Your door is closed. They’ll wait here.</div>}{waiting.length===0?<div className="empty-queue">{sceneState==='live'?'No one is at your door right now.':'No saved attention items.'}<small>{sceneState==='live'?'Your team will come by when a turn finishes or needs help.':'New events will appear after Herdr reconnects.'}</small></div>:waiting.map(item=><div className="attention" key={item.id}><span className={'attention-icon '+item.kind}>{['blocked','decision'].includes(item.kind)?'!':item.kind==='fyi'?'i':'✓'}</span><div><strong>{item.title}</strong><small>{attentionLabel(item.kind)}</small>{item.summary&&<p className="attention-summary">{item.summary}</p>}{(()=>{const pane=attentionPane(item);const room=snapshot?.workspaces.find(space=>space.workspace_id===pane?.workspace_id);const goal=world.rooms.find(entry=>entry.workspace_id===pane?.workspace_id)?.goal;return <small>{room?.label||'Former workspace'}{goal?` · ${goal}`:''}</small>})()}<div className="attention-actions"><button onClick={()=>openAttention(item)}>Details</button>{attentionPane(item)&&<button onClick={()=>enterFromAttention(item)}>Visit desk</button>}{attentionPane(item)&&['idle','done'].includes(attentionPane(item)!.agent_status)&&<button onClick={()=>setQuickPane(attentionPane(item)!)}>Quick update</button>}<button onClick={()=>mark(item,'dismissed')}>Later</button><button onClick={()=>item.summary||item.options.length?openAttention(item):mark(item,'resolved')} aria-label="Resolve"><Check size={14}/></button></div></div></div>)}{parked.length>0&&<div className="parked"><span>WAITING BY THE DOOR · {parked.length}</span>{parked.map(item=><button key={item.id} onClick={()=>openAttention(item)}>{item.title} <ChevronRight size={13}/></button>)}</div>}</div>
    </aside></div>:<div className="welcome"><div className="welcome-art">⌂</div><span className="eyebrow">A HOME FOR YOUR AGENT TEAM</span><h2>Watch the work come alive.</h2><p>Each Herdr session becomes an office. Workspaces become departments, and every pane gets a desk with a live monitor.</p><button className="primary" onClick={()=>setAdding(true)}><Plus size={17}/> Create your first world</button></div>}
   <footer className="app-footer">Little HQ observes your live Herdr session. Your work stays on your machine.</footer>
  </section>
  {selected&&world&&<Terminal world={world.id} pane={selected} onClose={()=>setSelected(null)}/>}
  {attentionDetail&&<div className="modal-shade" onMouseDown={e=>e.target===e.currentTarget&&setAttentionDetail(null)}><div className="modal attention-modal"><button className="modal-close" aria-label="Close" onClick={()=>setAttentionDetail(null)}><X size={18}/></button><span className="eyebrow">{attentionLabel(attentionDetail.kind).toUpperCase()}</span><h2>{attentionDetail.title}</h2><p>{attentionDetail.summary||'This alert came from a Herdr status change. Visit the desk or ask for a quick update to learn more.'}</p>{attentionDetail.options.length>0&&<><strong className="attention-options-title">Options from the agent</strong><ul className="attention-options">{attentionDetail.options.map((option,index)=><li key={index}><button className={resolutionNote===option?'selected':''} onClick={()=>setResolutionNote(option)}>{option}</button></li>)}</ul></>}<label className="resolution-label">Outcome for your assistant<textarea value={resolutionNote} maxLength={2000} onChange={e=>setResolutionNote(e.target.value)} placeholder="Choose an option above or record what you decided. Leave blank if you are only clearing this alert."/></label><small>Reported {new Date(attentionDetail.created).toLocaleString()}</small><div className="attention-detail-actions">{attentionPane(attentionDetail)&&<button className="primary" onClick={()=>{enterFromAttention(attentionDetail);setAttentionDetail(null)}}>Visit desk</button>}{attentionPane(attentionDetail)&&['idle','done'].includes(attentionPane(attentionDetail)!.agent_status)&&<button onClick={()=>{setQuickPane(attentionPane(attentionDetail)!);setAttentionDetail(null)}}>Quick update</button>}<button onClick={()=>{mark(attentionDetail,attentionDetail.state==='dismissed'?'pending':'dismissed');setAttentionDetail(null)}}>{attentionDetail.state==='dismissed'?'Bring to door':'Later'}</button><button onClick={()=>{mark(attentionDetail,'resolved',resolutionNote);setAttentionDetail(null)}}>Resolve</button></div></div></div>}
  {quickPane&&world&&<QuickUpdate world={world.id} pane={snapshot?.panes.find(p=>p.terminal_id===quickPane.terminal_id)||quickPane} onClose={()=>setQuickPane(null)} onEnter={()=>{setSelected(quickPane);setQuickPane(null)}}/>}
  {boardOpen&&world&&<Board world={world.id} panes={panes} onEnter={pane=>{setBoardOpen(false);setSelected(pane)}} onClose={()=>setBoardOpen(false)}/>}
  {worklogOpen&&world&&<Worklog world={world.id} onClose={()=>setWorklogOpen(false)} onAssistant={()=>{setWorklogOpen(false);setAssistantOpen(true)}}/>}
  {assistantOpen&&<Assistant onClose={()=>setAssistantOpen(false)}/>}
  {editingRoom&&world&&<div className="modal-shade" onMouseDown={e=>e.target===e.currentTarget&&setEditingRoom(null)}><div className="modal"><button className="modal-close" aria-label="Close" onClick={()=>setEditingRoom(null)}><X size={18}/></button><span className="eyebrow">DEPARTMENT GOAL</span><h2>{snapshot?.workspaces.find(space=>space.workspace_id===editingRoom)?.label||editingRoom}</h2><p>Keep this room’s goal visible as agents come and go. The label is saved with the world on disk.</p><label>Current goal<input autoFocus placeholder="What is this team working toward?" value={roomGoal} maxLength={240} onChange={e=>setRoomGoal(e.target.value)} onKeyDown={e=>e.key==='Enter'&&saveRoomGoal()}/></label><button className="primary" onClick={saveRoomGoal}>Save goal</button></div></div>}
  {!connected&&<div className="modal-shade"><div className="modal"><span className="eyebrow">PRIVATE LOCAL ACCESS</span><h2>Connect to your office</h2><p>Open Little HQ with its private launch link, or paste its access key here. Find the link with <code>littlehq-service --print-url</code>.</p><input type="password" autoFocus placeholder="Access key" value={key} onChange={e=>setKey(e.target.value)} onKeyDown={e=>e.key==='Enter'&&(connectToken(key),setConnected(true))}/><button className="primary" onClick={()=>{connectToken(key);setConnected(true)}}>Connect</button></div></div>}
  {hiring&&world&&<div className="modal-shade" onMouseDown={e=>e.target===e.currentTarget&&!hireBusy&&setHiring(false)}><div className="modal hire-modal"><button className="modal-close" aria-label="Close" disabled={hireBusy} onClick={()=>setHiring(false)}><X size={18}/></button><span className="eyebrow">STAFF YOUR OFFICE</span><h2>Hire an agent for a task</h2><p>Little HQ creates a Herdr workspace or tab, starts the agent, and sends its first task. The worker keeps running in Herdr when Little HQ closes.</p><label>Department<select value={hireWorkspace} onChange={e=>setHireWorkspace(e.target.value)}><option value="">New department</option>{workspaces.map(space=><option key={space.workspace_id} value={space.workspace_id}>{space.label||space.workspace_id}</option>)}</select></label>{!hireWorkspace&&<label>Department goal<input value={hireGoal} maxLength={100} placeholder="What is this team trying to achieve?" onChange={e=>setHireGoal(e.target.value)}/></label>}<label>Agent name<input value={hireName} maxLength={32} placeholder="engineer" onChange={e=>setHireName(e.target.value)}/></label><label>Agent<select value={hireKind} onChange={e=>setHireKind(e.target.value)}><option value="codex">Codex</option><option value="claude">Claude</option></select></label><label>Working directory<input value={hireCwd} placeholder="/absolute/path/to/project" onChange={e=>setHireCwd(e.target.value)}/></label><label>First task<textarea value={hireTask} maxLength={20000} placeholder="Describe the goal and the first concrete step" onChange={e=>setHireTask(e.target.value)}/></label>{error&&<div className="error" role="alert">{error}</div>}<button className="primary" disabled={hireBusy||!hireName.trim()||!hireCwd.trim()||!hireTask.trim()||(!hireWorkspace&&!hireGoal.trim())} onClick={hire}>{hireBusy?'Starting agent…':'Hire and start task'}</button></div></div>}
  {adding&&<div className="modal-shade" onMouseDown={e=>e.target===e.currentTarget&&setAdding(false)}><div className="modal"><button className="modal-close" aria-label="Close" onClick={()=>setAdding(false)}><X size={18}/></button><span className="eyebrow">NEW WORLD</span><h2>Give your team an office.</h2><p>Choose a running Herdr session. Its workspaces and panes will appear here automatically.</p><label>Office name<input autoFocus placeholder="The studio" value={name} onChange={e=>setName(e.target.value)} onKeyDown={e=>e.key==='Enter'&&create()}/></label><label>Herdr session<select value={session} onChange={e=>setSession(e.target.value)}><option value="">Choose a session…</option>{sessions.filter(s=>!worlds.some(w=>w.session===s.name)).map(s=><option key={s.name} value={s.name}>{s.name}</option>)}</select></label><button className="primary" disabled={!name.trim()||!session} onClick={create}>Open world <ChevronRight size={16}/></button></div></div>}
 </main>
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
