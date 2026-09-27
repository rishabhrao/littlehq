import {useEffect,useState} from 'react';
import {ArrowLeft,MessageCircle,RefreshCw,X} from 'lucide-react';
import {api,Pane} from './api';

type Update={id:string;pane:string;workspace?:string|null;created_at:number;state:'waiting'|'stale'|'ready'|'failed';summary?:string;blockers:string[];next?:string;needs_owner?:boolean;error?:string};
export function QuickUpdate({world,pane,workspace,onClose,onEnter}:{world:string;pane:Pane;workspace?:string|null;onClose:()=>void;onEnter:()=>void}){
 const [update,setUpdate]=useState<Update|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const path=workspace?`/worlds/${world}/rooms/${encodeURIComponent(workspace)}/updates`:`/worlds/${world}/panes/${encodeURIComponent(pane.pane_id)}/updates`;
 useEffect(()=>{let active=true;setUpdate(null);api<Update|null>(`${path}/latest`).then(value=>{if(active)setUpdate(value)}).catch(e=>{if(active)setError((e as Error).message)});return()=>{active=false}},[path]);
 useEffect(()=>{const close=(event:KeyboardEvent)=>{if(event.key==='Escape')onClose()};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close)},[onClose]);
 useEffect(()=>{if(!update||update.state!=='waiting')return;let active=true;const poll=()=>api<Update>(`/worlds/${world}/updates/${update.id}`).then(value=>{if(active)setUpdate(value)}).catch(e=>{if(active)setError((e as Error).message)});const timer=setInterval(poll,2500);return()=>{active=false;clearInterval(timer)}},[update?.id,update?.state,world]);
 const ask=async()=>{setBusy(true);setError('');try{setUpdate(await api<Update>(path,'POST'))}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const ready=['idle','done'].includes(pane.agent_status);
 const [confirmStop,setConfirmStop]=useState(false);const [stopNote,setStopNote]=useState('');
 const interrupt=async()=>{if(!confirmStop){setConfirmStop(true);return}setConfirmStop(false);setBusy(true);setError('');try{await api(`/worlds/${world}/panes/${encodeURIComponent(pane.pane_id)}/interrupt`,'POST');setStopNote('Ctrl-C sent. The agent process keeps running; open the live pane to see where it stopped.')}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 return <section className="quick-layer" role="dialog" aria-modal="true" aria-label={workspace?'Department update':'Agent quick update'}><header><button className="ghost" onClick={onClose}><ArrowLeft size={16}/> Back to office</button><div><span className="eyebrow">AT THE DESK</span><h2>{pane.agent||pane.label||pane.pane_id}</h2><p>Observed Herdr state: {pane.agent_status}</p></div><button className="ghost" onClick={onEnter}><MessageCircle size={16}/> Open live pane</button></header>
  <div className="quick-card"><div className="quick-card-head"><h3>{workspace?'Department update':'Quick update'}</h3><button onClick={ask} disabled={busy||!ready||(update?.state==='waiting'&&(!workspace||update.pane===pane.pane_id))}><RefreshCw size={15}/>{update?.state==='ready'?'Ask again':workspace?'Ask point person':'Ask agent'}</button></div>
   {!workspace&&pane.agent&&<div className="quick-stop"><button className={confirmStop?'danger':'ghost'} onClick={interrupt} disabled={busy}>{confirmStop?'Confirm: send Ctrl-C':'Interrupt agent'}</button>{confirmStop&&<button className="ghost" onClick={()=>setConfirmStop(false)}>Cancel</button>}<small>Stops the current turn like pressing Ctrl-C in its pane. The process is not killed.</small></div>}
   {stopNote&&<p className="quick-hint" role="status">{stopNote}</p>}
   {error&&<div className="error" role="alert">{error}<button onClick={()=>setError('')} aria-label="Dismiss error"><X size={14}/></button></div>}
   {!ready&&<p className="quick-hint">This agent is {pane.agent_status}. Open its live pane now, or ask for an update when Herdr shows it as ready.</p>}
   {!update&&<p className="quick-hint">{workspace?'Ask the point person what they can verify about this department. Their summary is a claim, not a replacement for each agent’s observed state.':'No summary has been requested yet. Agent summaries are interpretations; the observed Herdr state above is separate.'}</p>}
   {update&&<><time>Requested {new Date(update.created_at).toLocaleString()}</time>{workspace&&update.pane!==pane.pane_id&&<p className="quick-hint">This update came from former point-person pane {update.pane}. Ask the current point person for a new update.</p>}{update.state==='waiting'&&<p className="quick-hint">The agent is preparing a summary in its Herdr pane.</p>}{update.state==='stale'&&<p className="quick-hint">No result arrived within five minutes. Open the live pane to check what happened, or request another update.</p>}{update.state==='failed'&&<p className="quick-hint">{update.error||'Herdr did not accept the request.'}</p>}{update.state==='ready'&&<><p>{update.summary}</p>{update.blockers.length>0&&<div><b>Blockers</b><ul>{update.blockers.map((item,i)=><li key={i}>{item}</li>)}</ul></div>}{update.next&&<div><b>Next</b><p>{update.next}</p></div>}{update.needs_owner&&<div className="quick-needs-owner">The agent says it needs your input.</div>}</>}</>}
  </div>
 </section>
}
