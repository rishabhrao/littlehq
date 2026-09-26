import {useCallback,useEffect,useState} from 'react';
import {ArrowLeft,ArrowRight,CheckCircle2,ClipboardList,Plus,X} from 'lucide-react';
import {api} from './api';
type Task={id:string;title:string;state:'planned'|'in_progress'|'completed';notes:string};
type BoardData={path:string;tasks:Task[]};
const columns=[{key:'planned',label:'Planned',tone:'plan'},{key:'in_progress',label:'In progress',tone:'progress'},{key:'completed',label:'Completed',tone:'complete'}] as const;
export function Board({world,onClose}:{world:string;onClose:()=>void}){
 const [data,setData]=useState<BoardData|null>(null);const [title,setTitle]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);
 const refresh=useCallback(async()=>{try{setData(await api<BoardData>(`/worlds/${world}/board`));setError('')}catch(e){setError((e as Error).message)}},[world]);
 useEffect(()=>{refresh();const timer=setInterval(refresh,5000);return()=>clearInterval(timer)},[refresh]);
 const add=async()=>{if(!title.trim()||busy)return;setBusy(true);try{await api(`/worlds/${world}/tasks`,'POST',{title});setTitle('');await refresh()}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const move=async(task:Task,state:Task['state'])=>{if(busy)return;setBusy(true);try{await api(`/worlds/${world}/tasks/${task.id}`,'PATCH',{state});await refresh()}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 return <section className="board-layer" aria-label="World task board"><header><button className="ghost" onClick={onClose}><X size={17}/> Close board</button><div><span className="eyebrow">YOUR WORLD, IN WRITING</span><h2>Task board</h2></div><span className="board-count"><ClipboardList size={16}/>{data?.tasks.length||0} tasks</span></header>
  <div className="board-intro">A Markdown pinboard for this office. Changes here are saved directly to <code>{data?.path||'Backlog.md'}</code>.</div>
  {error&&<div className="error" role="alert">{error}</div>}
  <div className="board-columns">{columns.map((column,index)=>{const tasks=data?.tasks.filter(t=>t.state===column.key)||[];return <div className={'board-column '+column.tone} key={column.key}><div className="board-column-head"><span className="board-pin"/><h3>{column.label}</h3><em>{tasks.length}</em></div><div className="board-cards">{tasks.length===0&&<div className="board-empty">Nothing here yet</div>}{tasks.map(task=><article className="task-card" key={task.id}><span className="task-id">#{task.id}</span><h4>{task.title}</h4>{task.notes.trim()&&<p>{task.notes.trim().replace(/^➕.*🔗.*$/m,'').trim()}</p>}<div className="task-actions">{index>0&&<button title="Move back" aria-label={`Move ${task.title} back`} disabled={busy} onClick={()=>move(task,columns[index-1].key)}><ArrowLeft size={15}/></button>}{index<2&&<button title="Move forward" aria-label={`Move ${task.title} forward`} disabled={busy} onClick={()=>move(task,columns[index+1].key)}>{index===1?<CheckCircle2 size={15}/>:<ArrowRight size={15}/>}</button>}</div></article>)}</div></div>})}</div>
  <form className="board-add" onSubmit={e=>{e.preventDefault();add()}}><Plus size={18}/><input placeholder="Add something to the plan…" value={title} onChange={e=>setTitle(e.target.value)} maxLength={240}/><button type="submit" disabled={!title.trim()||busy}>Add task</button></form>
 </section>
}
