import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,CheckCircle2,ClipboardList,Plus,X} from 'lucide-react';
import {api,Attention,Pane} from './api';

type Task={id:string;title:string;state:'planned'|'in_progress'|'completed'|'cancelled';notes:string;group:string|null;priority:'urgent'|'high'|'medium'|'low'|null};
type BoardData={path:string;tasks:Task[];groups:{id:string;name:string}[];warnings?:string[]};
type BoardPaths={active:string;archive:string};
type Assignment={task_id:string;pane_id:string;agent:string;state:string;created_at:number};
const columns=[{key:'planned',label:'Planned',tone:'plan'},{key:'in_progress',label:'In progress',tone:'progress'},{key:'completed',label:'Completed',tone:'complete'},{key:'cancelled',label:'Cancelled',tone:'cancelled'}] as const;
const sourcePattern=/Source: \[Worklog intake #\d+\]\(\.\.\/\.\.\/assistant\/intakes\/([0-9a-f-]+)\/source\.md\)/;

// Pull requests, issues and other web evidence mentioned in a card's notes, shown as links.
function evidenceLinks(text:string){
 const seen=new Set<string>();
 return [...text.matchAll(/https:\/\/[^\s)>\]]+/g)].map(match=>match[0].replace(/[.,;]+$/,'')).filter(url=>!seen.has(url)&&seen.add(url)).slice(0,6).map(url=>{
  const github=url.match(/github\.com\/([^/]+)\/([^/]+)\/(pull|issues)\/(\d+)/);
  let host='link';try{host=new URL(url).hostname}catch{}
  return {url,label:github?`${github[3]==='pull'?'PR':'Issue'} ${github[2]}#${github[4]}`:host};
 });
}
export function Board({world,panes,attention,focusTask,focusGroup,onClose,onEnter,onAttention}:{world:string;panes:Pane[];attention:Attention[];focusTask?:string|null;focusGroup?:string|null;onClose:()=>void;onEnter:(pane:Pane)=>void;onAttention:(item:Attention)=>void}){
 const [data,setData]=useState<BoardData|null>(null);
 const [paths,setPaths]=useState<BoardPaths|null>(null);
 const [pathMessage,setPathMessage]=useState('');
 const [title,setTitle]=useState('');
 const [notes,setNotes]=useState('');
 const [newGroup,setNewGroup]=useState('');
 const [addingGroup,setAddingGroup]=useState(false);
 const [taskGroup,setTaskGroup]=useState(focusGroup||'hqrt');
 const [taskPriority,setTaskPriority]=useState('');
 const [groupFilter,setGroupFilter]=useState(focusGroup||'all');
 const [priorityFilter,setPriorityFilter]=useState('all');
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [source,setSource]=useState<{id:string;text:string}|null>(null);
 const [assignments,setAssignments]=useState<Assignment[]>([]);
 const [linkedReports,setLinkedReports]=useState<Attention[]>([]);
 const [assignmentIssue,setAssignmentIssue]=useState(false);
 const [assigning,setAssigning]=useState<string|null>(null);
 const [assignee,setAssignee]=useState('');
 const [editingMeta,setEditingMeta]=useState<string|null>(null);
 const [editingTitle,setEditingTitle]=useState<string|null>(null);
 const [cardTitle,setCardTitle]=useState('');
 const [editingNote,setEditingNote]=useState<string|null>(null);
 const [cardNote,setCardNote]=useState('');
 const [metaGroup,setMetaGroup]=useState('');
 const [metaPriority,setMetaPriority]=useState('');
 const lastFocused=useRef<string|null>(null);
 const refresh=useCallback(async()=>{
  const [board,assigned,reports]=await Promise.allSettled([api<BoardData>(`/worlds/${world}/board`),api<Assignment[]>(`/worlds/${world}/assignments`),api<Attention[]>(`/worlds/${world}/attention/task-reports`)]);
  if(board.status==='fulfilled')setData(board.value);else setData(null);
  if(assigned.status==='fulfilled')setAssignments(assigned.value);else setAssignments([]);
  if(reports.status==='fulfilled')setLinkedReports(reports.value);else setLinkedReports([]);
  setAssignmentIssue(assigned.status==='rejected');
  if(board.status==='rejected')setError('Board: '+(board.reason instanceof Error?board.reason.message:String(board.reason)));
  else if(assigned.status==='rejected')setError('Assignment receipts: '+(assigned.reason instanceof Error?assigned.reason.message:String(assigned.reason)));
  else if(reports.status==='rejected')setError('Task reports: '+(reports.reason instanceof Error?reports.reason.message:String(reports.reason)));
  else setError(current=>['Board: ','Assignment receipts: ','Task reports: '].some(prefix=>current.startsWith(prefix))?'':current);
 },[world]);
 useEffect(()=>{refresh();const timer=setInterval(refresh,5000);return()=>clearInterval(timer)},[refresh]);
 useEffect(()=>{let active=true;api<BoardPaths>(`/worlds/${world}/board/paths`).then(value=>{if(active)setPaths(value)}).catch(()=>{});return()=>{active=false}},[world]);
 useEffect(()=>{if(data?.groups.length&&!data.groups.some(group=>group.id===taskGroup))setTaskGroup(data.groups[0].id)},[data,taskGroup]);
 useEffect(()=>{if(!focusTask||focusTask===lastFocused.current||!data?.tasks.some(task=>task.id===focusTask))return;const frame=requestAnimationFrame(()=>{const card=document.getElementById(`task-${focusTask}`);if(card){card.scrollIntoView({block:'center'});card.focus({preventScroll:true});lastFocused.current=focusTask}});return()=>cancelAnimationFrame(frame)},[focusTask,data]);
 const add=async()=>{if(!title.trim()||busy)return;setBusy(true);try{await api(`/worlds/${world}/tasks`,'POST',{title,notes,group:taskGroup,priority:taskPriority||null});setTitle('');setNotes('');setError('');await refresh()}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const createGroup=async()=>{if(!newGroup.trim()||busy)return;setBusy(true);try{const created=await api<{id:string;name:string}>(`/worlds/${world}/groups`,'POST',{name:newGroup});setTaskGroup(created.id);setGroupFilter(created.id);setNewGroup('');setAddingGroup(false);setError('');await refresh()}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const move=async(task:Task,state:Task['state'])=>{if(busy)return;setBusy(true);try{await api(`/worlds/${world}/tasks/${task.id}`,'PATCH',{state,expected_state:task.state});setError('');await refresh()}catch(e){setError((e as Error).message);await refresh()}finally{setBusy(false)}};
 const assign=async(task:Task)=>{if(!assignee||busy)return;setBusy(true);try{await api(`/worlds/${world}/tasks/${task.id}/assign`,'POST',{pane:assignee});setAssigning(null);setAssignee('');setError('');await refresh()}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const saveMetadata=async(task:Task)=>{if(!metaGroup||busy)return;setBusy(true);try{await api(`/worlds/${world}/tasks/${task.id}/metadata`,'PATCH',{group:metaGroup,priority:metaPriority||null});setEditingMeta(null);setError('');await refresh()}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const saveTitle=async(task:Task)=>{if(!cardTitle.trim()||busy)return;setBusy(true);try{await api(`/worlds/${world}/tasks/${task.id}/title`,'PATCH',{expected:task.title,title:cardTitle});setEditingTitle(null);setError('');await refresh()}catch(e){setError((e as Error).message);await refresh()}finally{setBusy(false)}};
 const appendNote=async(task:Task)=>{if(!cardNote.trim()||busy)return;setBusy(true);try{await api(`/worlds/${world}/tasks/${task.id}/notes`,'POST',{note:cardNote});setEditingNote(null);setCardNote('');setError('');await refresh()}catch(e){setError((e as Error).message);await refresh()}finally{setBusy(false)}};
 const showSource=async(id:string)=>{setError('');try{const result=await api<{source:string}>(`/assistant/intakes/${id}/source`);setSource({id,text:result.source})}catch(e){setError((e as Error).message)}};
 const copyPath=async(path:string)=>{try{await navigator.clipboard.writeText(path);setPathMessage('Path copied.')}catch{setPathMessage('Copy unavailable; select the path text instead.')}};
 const groupName=(id:string|null)=>data?.groups.find(group=>group.id===id)?.name||id||'Ungrouped';
 const visible=(task:Task)=>(groupFilter==='all'||task.group===groupFilter)&&(priorityFilter==='all'||(priorityFilter==='none'?task.priority===null:task.priority===priorityFilter));
 const groupOptions=[...(data?.groups||[]),...(data?.tasks||[]).filter(task=>task.group&&!(data?.groups||[]).some(group=>group.id===task.group)).map(task=>({id:task.group!,name:task.group!}))].filter((group,index,items)=>items.findIndex(other=>other.id===group.id)===index);
 return <section className="board-layer" aria-label="World task board">
  <header><button className="ghost" onClick={onClose}><X size={17}/> Close board</button><div><span className="eyebrow">YOUR WORLD, IN WRITING</span><h2>Task board</h2></div><span className="board-count"><ClipboardList size={16}/>{data?`${data.tasks.length} task${data.tasks.length===1?'':'s'}`:'Board unavailable'}</span></header>
  <div className="board-intro">A Markdown pinboard for this office. Edit these files directly when you need to repair an external change.
   <div className="board-file"><span>Current tasks</span><code>{paths?.active||data?.path||'Backlog.md'}</code>{paths?.active&&<button onClick={()=>copyPath(paths.active)}>Copy path</button>}</div>
   <div className="board-file"><span>Completed tasks</span><code>{paths?.archive||'Backlog.completed.md'}</code>{paths?.archive&&<button onClick={()=>copyPath(paths.archive)}>Copy path</button>}</div>
   {pathMessage&&<small role="status">{pathMessage}</small>}
  </div>
  {data?.warnings?.map((warning,index)=><div className="error" role="alert" key={index}>{warning}</div>)}
  <div className="board-filters"><label>Topic<select value={groupFilter} onChange={e=>{setGroupFilter(e.target.value);if(e.target.value!=='all')setTaskGroup(e.target.value)}}><option value="all">All topics</option>{groupOptions.map(group=><option key={group.id} value={group.id}>{group.name}</option>)}</select></label><label>Priority<select value={priorityFilter} onChange={e=>setPriorityFilter(e.target.value)}><option value="all">All priorities</option><option value="urgent">Urgent</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option><option value="none">Untriaged</option></select></label><span>{data?`${data.tasks.filter(visible).length} visible of ${data.tasks.length} tasks`:'Cards unavailable'}</span></div>
  {error&&<div className="error" role="alert">{error}</div>}
  <div className="board-columns">{columns.map((column,index)=>{const tasks=data?.tasks.filter(t=>t.state===column.key&&visible(t))||[];return <div className={'board-column '+column.tone} key={column.key}>
   <div className="board-column-head"><span className="board-pin"/><h3>{column.label}</h3><em>{tasks.length}</em></div>
   <div className="board-cards">{tasks.length===0&&<div className="board-empty">{data?'Nothing here yet':'Board unavailable'}</div>}{tasks.map(task=>{
    const sourceId=task.notes.match(sourcePattern)?.[1];
    const assigned=assignments.find(item=>item.task_id===task.id);
    const explicit=[...attention,...linkedReports].filter(item=>item.task_id===task.id&&['review','done'].includes(item.kind)).sort((a,b)=>b.created-a.created)[0];
    const inferred=task.state==='in_progress'&&assigned&&['recorded','submitted'].includes(assigned.state)?attention.filter(item=>!item.task_id&&item.pane===assigned.pane_id&&item.created>=assigned.created_at&&['review','done'].includes(item.kind)).sort((a,b)=>Number(b.kind==='review')-Number(a.kind==='review')||b.created-a.created)[0]:undefined;
    const report=explicit||inferred;
    const detail=task.notes.replace(sourcePattern,'').trim();
    return <article id={`task-${task.id}`} tabIndex={-1} className={'task-card '+(focusTask===task.id?'focused':'')} key={task.id}><span className="task-id">#{task.id}</span><h4>{task.title}</h4><div className="task-meta"><span>{groupName(task.group)}</span>{task.priority&&<span className={"priority "+task.priority}>{task.priority}</span>}</div><button className="task-source" onClick={()=>{setEditingTitle(task.id);setCardTitle(task.title)}}>Edit title</button>{' '}{editingTitle===task.id&&<form className="task-assign task-title-edit" onSubmit={e=>{e.preventDefault();saveTitle(task)}}><input aria-label="Card title" value={cardTitle} maxLength={240} onChange={e=>setCardTitle(e.target.value)}/><button type="submit" disabled={!cardTitle.trim()||busy}>Save</button><button type="button" onClick={()=>setEditingTitle(null)}>Cancel</button></form>}<button className="task-source" onClick={()=>{setEditingMeta(task.id);setMetaGroup(task.group||groupOptions[0]?.id||'');setMetaPriority(task.priority||'')}}>Edit topic & priority</button>{editingMeta===task.id&&<div className="task-assign task-meta-edit"><select aria-label="Card topic" value={metaGroup} onChange={e=>setMetaGroup(e.target.value)}>{groupOptions.map(group=><option key={group.id} value={group.id}>{group.name}</option>)}</select><select aria-label="Card priority" value={metaPriority} onChange={e=>setMetaPriority(e.target.value)}><option value="">Untriaged</option><option value="urgent">Urgent</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select><button disabled={!metaGroup||busy} onClick={()=>saveMetadata(task)}>Save</button><button onClick={()=>setEditingMeta(null)}>Cancel</button></div>}{detail&&<p>{detail}</p>}{evidenceLinks(detail).length>0&&<div className="evidence-links">{evidenceLinks(detail).map(link=><a key={link.url} href={link.url} target="_blank" rel="noreferrer">{link.label}</a>)}</div>}<button className="task-source" onClick={()=>{setEditingNote(task.id);setCardNote('')}}>Add context</button>{' '}{editingNote===task.id&&<form className="task-assign task-note-edit" onSubmit={e=>{e.preventDefault();appendNote(task)}}><textarea aria-label="Additional task context" value={cardNote} maxLength={2000} placeholder="Add context without replacing existing notes or evidence" onChange={e=>setCardNote(e.target.value)}/><button type="submit" disabled={!cardNote.trim()||busy}>Add note</button><button type="button" onClick={()=>setEditingNote(null)}>Cancel</button></form>}{sourceId&&<button className="task-source" onClick={()=>showSource(sourceId)}>View Worklog source</button>}{assigned&&<small className="task-assignment">Assigned to {assigned.agent} · {assigned.state==='recorded'?'task sent':assigned.state==='submitted'?'board update pending':'check agent pane'}</small>}{report&&<button className="task-report" onClick={()=>onAttention(report)}>{report.kind==='review'?'Agent review report':'Agent turn finished'} · {task.state==='in_progress'?'inspect report':'view record'}</button>}{assigned&&panes.find(p=>p.pane_id===assigned.pane_id)&&<button className="task-source" onClick={()=>onEnter(panes.find(p=>p.pane_id===assigned.pane_id)!)}>Visit agent</button>}{task.state==='planned'&&!assigned&&!assignmentIssue&&<button className="task-source" onClick={()=>{setAssigning(task.id);setAssignee('')}}>Assign to agent</button>}{assigning===task.id&&!assignmentIssue&&<div className="task-assign"><select value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="">Choose an idle agent…</option>{panes.filter(p=>p.agent&&['idle','done'].includes(p.agent_status)).map(p=><option key={p.pane_id} value={p.pane_id}>{p.name||p.agent} · {p.pane_id}</option>)}</select><button disabled={!assignee||busy} onClick={()=>assign(task)}>Send task</button></div>}{task.state==='cancelled'&&<small className="task-assignment">Cancelled in Markdown · edit the archive file to restore</small>}<div className="task-actions">{index>0&&index<3&&<button title="Move back" aria-label={`Move ${task.title} back`} disabled={busy} onClick={()=>move(task,columns[index-1].key)}><ArrowLeft size={15}/></button>}{index<2&&<button title={index===1?'Accept as complete':'Start task'} aria-label={index===1?`Accept ${task.title} as complete`:`Start ${task.title}`} disabled={busy} onClick={()=>move(task,columns[index+1].key)}>{index===1?<CheckCircle2 size={15}/>:<ArrowRight size={15}/>}</button>}</div></article>
   })}</div>
  </div>})}</div>
  <form className="board-add" onSubmit={e=>{e.preventDefault();add()}}><Plus size={18}/><input placeholder="Add something to the plan…" aria-label="New task title" value={title} onChange={e=>setTitle(e.target.value)} maxLength={240} disabled={!data}/><select aria-label="Task topic" value={taskGroup} onChange={e=>setTaskGroup(e.target.value)}>{groupOptions.map(group=><option key={group.id} value={group.id}>{group.name}</option>)}</select><select aria-label="Task priority" value={taskPriority} onChange={e=>setTaskPriority(e.target.value)}><option value="">Untriaged</option><option value="urgent">Urgent</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select><button type="submit" disabled={!data||!title.trim()||busy}>Add task</button><button type="button" disabled={!data} onClick={()=>setAddingGroup(value=>!value)}>New topic</button><textarea aria-label="New task notes" placeholder="Context, acceptance criteria, or links for the engineer (optional)" value={notes} onChange={e=>setNotes(e.target.value)} maxLength={5000} disabled={!data}/></form>
  {addingGroup&&<form className="board-group-add" onSubmit={e=>{e.preventDefault();createGroup()}}><input aria-label="New topic name" placeholder="Topic name" value={newGroup} maxLength={60} onChange={e=>setNewGroup(e.target.value)}/><button type="submit" disabled={!newGroup.trim()||busy}>Create topic</button></form>}
  {source&&<div className="board-source-shade" role="dialog" aria-modal="true" aria-label="Worklog intake source"><div className="board-source-panel"><header><h3>Worklog source</h3><button className="ghost" onClick={()=>setSource(null)}><X size={16}/> Close</button></header><p>Private intake {source.id}. The transcript and screenshot paths are stored on this machine.</p><pre>{source.text}</pre></div></div>}
 </section>
}
