import {useState} from 'react';
import {ArrowLeft,ChevronLeft,ChevronRight} from 'lucide-react';
import {Pane,Workspace} from './api';
import {Terminal} from './Terminal';

const PAGE_SIZE=4;
export function WorkspaceView({world,workspace,goal,panes,onClose,onExpand,simulated=false}:{world:string;workspace:Workspace;goal:string;panes:Pane[];onClose:()=>void;onExpand:(pane:Pane)=>void;simulated?:boolean}){
 const [page,setPage]=useState(0);
 const pages=Math.max(1,Math.ceil(panes.length/PAGE_SIZE));
 const current=Math.min(page,pages-1);
 return <section className="workspace-layer" aria-label={`${workspace.label||workspace.workspace_id} department`}>
  <header><button className="ghost" onClick={onClose}><ArrowLeft size={17}/> Back to office</button><div><span className="eyebrow">{simulated?'SYNTHETIC DEMO WORKSPACE':'LIVE HERDR WORKSPACE'}</span><h2>{workspace.label||workspace.workspace_id}</h2><p>{goal||'No department goal saved yet'} · {panes.length} pane{panes.length===1?'':'s'}</p></div></header>
  {panes.length?<div className="workspace-pane-grid">{panes.slice(current*PAGE_SIZE,(current+1)*PAGE_SIZE).map(pane=><Terminal key={pane.terminal_id} world={world} pane={pane} embedded simulated={simulated} onClose={onClose} onExpand={()=>onExpand(pane)}/>)}</div>:<div className="workspace-no-panes">This Herdr workspace has no open panes. Return to the office to hire or inspect another department.</div>}
  {pages>1&&<nav className="workspace-pages" aria-label="Workspace pane pages"><button disabled={current===0} onClick={()=>setPage(value=>value-1)}><ChevronLeft size={16}/> Previous panes</button><span>{current+1} / {pages}</span><button disabled={current===pages-1} onClick={()=>setPage(value=>value+1)}>Next panes <ChevronRight size={16}/></button></nav>}
  <footer>{simulated?'These are simulated panes. No real agent is connected.':'These tiles are live read-only views. Expand one pane to type; leaving it releases only that controller, and agents keep running.'}</footer>
 </section>
}
