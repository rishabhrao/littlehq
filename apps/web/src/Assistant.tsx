import {useEffect,useState} from 'react';
import {ArrowLeft,Bot,ChevronRight,RefreshCw} from 'lucide-react';
import {api,Pane,Snapshot} from './api';
import {Terminal} from './Terminal';
type Config={session:string;pane:string;terminal:string};
type Summary={config:Config|null;briefing_path:string};
type Session={name:string;running:boolean};
export function Assistant({onClose}:{onClose:()=>void}){
 const [summary,setSummary]=useState<Summary|null>(null);const [sessions,setSessions]=useState<Session[]>([]);const [session,setSession]=useState('');const [snapshot,setSnapshot]=useState<Snapshot|null>(null);const [pane,setPane]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [terminalOpen,setTerminalOpen]=useState(false);const [message,setMessage]=useState('');
 const load=async()=>{try{const [info,list]=await Promise.all([api<Summary>('/assistant'),api<{sessions:Session[]}>('/sessions')]);setSummary(info);setSessions(list.sessions.filter(s=>s.running));setSession(current=>current||info.config?.session||'');setPane(current=>current||info.config?.pane||'');setError('')}catch(e){setError((e as Error).message)}};
 useEffect(()=>{load()},[]);
 useEffect(()=>{if(!session)return;let active=true;api<Snapshot>(`/sessions/${encodeURIComponent(session)}/snapshot`).then(scene=>{if(active)setSnapshot(scene)}).catch(e=>{if(active)setError((e as Error).message)});return()=>{active=false}},[session]);
 const save=async()=>{if(!session||!pane)return;setBusy(true);try{const config=await api<Config>('/assistant','PUT',{session,pane});setSummary(s=>({config,briefing_path:s?.briefing_path||''}));setError('')}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const send=async()=>{if(!message.trim())return;setBusy(true);setError('');try{await api('/assistant/message','POST',{text:message});setMessage('');setTerminalOpen(true)}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const config=summary?.config;const terminal:Pane={pane_id:config?.pane||'',terminal_id:config?.terminal||'',workspace_id:'',tab_id:'',agent:'Assistant',agent_status:'unknown'};
 return <section className="assistant-layer" aria-label="Assistant"><header><button className="ghost" onClick={onClose}><ArrowLeft size={17}/> Back to office</button><div><span className="eyebrow">YOUR SECOND BRAIN</span><h2>Assistant</h2></div></header>
  <div className="assistant-content"><div className="assistant-hero"><div className="assistant-avatar"><Bot size={36}/></div><div><h3>{config?'Your assistant is connected':'Choose a Herdr agent as your assistant'}</h3><p>Little HQ refreshes a briefing from all your offices, agent states, attention items, and boards. Your assistant reads it when you ask. Its reasoning and replies stay visible in its own Herdr pane.</p>{config&&<button className="primary" onClick={()=>setTerminalOpen(true)}>Sit with assistant <ChevronRight size={16}/></button>}</div></div>
   {error&&<div className="error" role="alert">{error}</div>}
   <div className="assistant-card"><h3>Assistant pane</h3><p>Pick an existing agent pane in a running Herdr session. A dedicated assistant session works well, but any live agent pane can be used.</p><label>Herdr session<select value={session} onChange={e=>{setSession(e.target.value);setPane('')}}><option value="">Choose a session…</option>{sessions.map(s=><option key={s.name} value={s.name}>{s.name}</option>)}</select></label><label>Agent pane<select value={pane} onChange={e=>setPane(e.target.value)}><option value="">Choose an agent…</option>{snapshot?.panes.filter(p=>p.agent).map(p=><option key={p.pane_id} value={p.pane_id}>{p.agent} · {p.pane_id} · {p.agent_status}</option>)}</select></label><button className="primary" disabled={!session||!pane||busy} onClick={save}>Save assistant</button></div>
   {config&&<div className="assistant-card"><h3>Talk to your assistant</h3><p>Ask for a quick summary, a decision, or a scoped action. Your request goes to the selected Herdr pane and opens the live conversation.</p><div className="assistant-compose"><textarea value={message} onChange={e=>setMessage(e.target.value)} placeholder="What should your assistant do?" rows={3} maxLength={10000}/><button className="primary" disabled={busy||!message.trim()} onClick={send}>Send to assistant <ChevronRight size={16}/></button></div></div>}
   {config&&<div className="assistant-card"><h3>Live context</h3><p>Updated while Little HQ's service runs, even when you interact with agents elsewhere.</p><code>{summary?.briefing_path}</code><button className="subtle" onClick={load}><RefreshCw size={14}/> Refresh connection</button></div>}
  </div>
  {terminalOpen&&config&&<Terminal world="" pane={terminal} assistant backLabel="Back to assistant" onClose={()=>setTerminalOpen(false)}/>}
 </section>
}
