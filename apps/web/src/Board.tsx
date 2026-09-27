import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,CheckCircle2,ClipboardList,Plus,X} from 'lucide-react';
import {api,Pane} from './api';

type Task={id:string;title:string;state:'planned'|'in_progress'|'completed';notes:string};
type BoardData={path:string;tasks:Task[]};
type Assignment={task_id:string;pane_id:string;agent:string;state:string;created_at:number};
const columns=[{key:'planned',label:'Planned',tone:'plan'},{key:'in_progress',label:'In progress',tone:'progress'},{key:'completed',label:'Completed',tone:'complete'}] as const;
const sourcePattern=/Source: \[Worklog intake #\d+\]\(\.\.\/\.\.\/assistant\/intakes\/([0-9a-f-]+)\/source\.md\)/;

export function Board({world,panes,focusTask,onClose,onEnter}:{world:string;panes:Pane[];focusTask?:string|null;onClose:()=>void;onEnter:(pane:Pane)=>void}){
 const [data,setData]=useState<BoardData|null>(null);
 const [title,setTitle]=useState('');
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [source,setSource]=useState<{id:string;text:string}|null>(null);
 const [assignments,setAssignments]=useState<Assignment[]>([]);
 const [assigning,setAssigning]=useState<string|null>(null);
 const [assignee,setAssignee]=useState('');
 const lastFocused=useRef<string|null>(null);
 const refresh=useCallback(async()=>{try{const [board,assigned]=await Promise.all([api<BoardData>(`/worlds/${world}/board`),api<Assignment[]>(`/worlds/${world}/assignments`)]);setData(board);setAssignments(assigned);setError(current=>current.startsWith('Board: ')?'':current)}catch(e){setError('Board: '+(e as Error).message)}},[world]);
 useEffect(()=>{refresh();const timer=setInterval(refresh,5000);return()=>clearInterval(timer)},[refresh]);
 useEffect(()=>{if(!focusTask||focusTask===lastFocused.current||!data?.tasks.some(task=>task.id===focusTask))return;const frame=requestAnimationFrame(()=>{const card=document.getElementById(`task-${focusTask}`);if(card){card.scrollIntoView({block:'center'});card.focus({preventScroll:true});lastFocused.current=focusTask}});return()=>cancelAnimationFrame(frame)},[focusTask,data]);
 const add=async()=>{if(!title.trim()||busy)return;setBusy(true);try{await api(`/worlds/${world}/tasks`,'POST',{title});setTitle('');setError('');await refresh()}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const move=async(task:Task,state:Task['state'])=>{if(busy)return;setBusy(true);try{await api(`/worlds/${world}/tasks/${task.id}`,'PATCH',{state});setError('');await refresh()}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const assign=async(task:Task)=>{if(!assignee||busy)return;setBusy(true);try{await api(`/worlds/${world}/tasks/${task.id}/assign`,'POST',{pane:assignee});setAssigning(null);setAssignee('');setError('');await refresh()}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const showSource=async(id:string)=>{setError('');try{const result=await api<{source:string}>(`/assistant/intakes/${id}/source`);setSource({id,text:result.source})}catch(e){setError((e as Error).message)}};
 return <section className="board-layer" aria-label="World task board">
  <header><button className="ghost" onClick={onClose}><X size={17}/> Close board</button><div><span className="eyebrow">YOUR WORLD, IN WRITING</span><h2>Task board</h2></div><span className="board-count"><ClipboardList size={16}/>{data?.tasks.length||0} tasks</span></header>
  <div className="board-intro">A Markdown pinboard for this office. Changes here are saved directly to <code>{data?.path||'Backlog.md'}</code>.</div>
  {error&&<div className="error" role="alert">{error}</div>}
  <div className="board-columns">{columns.map((column,index)=>{const tasks=data?.tasks.filter(t=>t.state===column.key)||[];return <div className={'board-column '+column.tone} key={column.key}>
   <div className="board-column-head"><span className="board-pin"/><h3>{column.label}</h3><em>{tasks.length}</em></div>
   <div className="board-cards">{tasks.length===0&&<div className="board-empty">Nothing here yet</div>}{tasks.map(task=>{
    const sourceId=task.notes.match(sourcePattern)?.[1];
    const assigned=assignments.find(item=>item.task_id===task.id);
    const detail=task.notes.replace(sourcePattern,'').trim();
    return <article id={`task-${task.id}`} tabIndex={-1} className={'task-card '+(focusTask===task.id?'focused':'')} key={task.id}><span className="task-id">#{task.id}</span><h4>{task.title}</h4>{detail&&<p>{detail}</p>}{sourceId&&<button className="task-source" onClick={()=>showSource(sourceId)}>View Worklog source</button>}{assigned&&<small className="task-assignment">Assigned to {assigned.agent} · {assigned.state==='recorded'?'task sent':assigned.state==='submitted'?'board update pending':'check agent pane'}</small>}{assigned&&panes.find(p=>p.pane_id===assigned.pane_id)&&<button className="task-source" onClick={()=>onEnter(panes.find(p=>p.pane_id===assigned.pane_id)!)}>Visit agent</button>}{task.state==='planned'&&!assigned&&<button className="task-source" onClick={()=>{setAssigning(task.id);setAssignee('')}}>Assign to agent</button>}{assigning===task.id&&<div className="task-assign"><select value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="">Choose an idle agent…</option>{panes.filter(p=>p.agent&&['idle','done'].includes(p.agent_status)).map(p=><option key={p.pane_id} value={p.pane_id}>{p.agent} · {p.pane_id}</option>)}</select><button disabled={!assignee||busy} onClick={()=>assign(task)}>Send task</button></div>}<div className="task-actions">{index>0&&<button title="Move back" aria-label={`Move ${task.title} back`} disabled={busy} onClick={()=>move(task,columns[index-1].key)}><ArrowLeft size={15}/></button>}{index<2&&<button title={index===1?'Accept as complete':'Start task'} aria-label={index===1?`Accept ${task.title} as complete`:`Start ${task.title}`} disabled={busy} onClick={()=>move(task,columns[index+1].key)}>{index===1?<CheckCircle2 size={15}/>:<ArrowRight size={15}/>}</button>}</div></article>
   })}</div>
  </div>})}</div>
  <form className="board-add" onSubmit={e=>{e.preventDefault();add()}}><Plus size={18}/><input placeholder="Add something to the plan…" value={title} onChange={e=>setTitle(e.target.value)} maxLength={240}/><button type="submit" disabled={!title.trim()||busy}>Add task</button></form>
  {source&&<div className="board-source-shade" role="dialog" aria-modal="true" aria-label="Worklog intake source"><div className="board-source-panel"><header><h3>Worklog source</h3><button className="ghost" onClick={()=>setSource(null)}><X size={16}/> Close</button></header><p>Private intake {source.id}. The transcript and screenshot paths are stored on this machine.</p><pre>{source.text}</pre></div></div>}
 </section>
}
