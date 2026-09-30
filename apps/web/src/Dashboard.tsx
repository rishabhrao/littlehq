import {useEffect,useState} from 'react';
import {api,Attention,Snapshot,World} from './api';
import {ChromeTv} from './ChromeTv';

type Props={companion?:string;
 world:World;
 snapshot:Snapshot|null;
 live:boolean;
 observedAt:number|null;
 attention:Attention[];
 history:Attention[];
 boardCounts:{planned:number;active:number;warnings:number}|null;
 activeTasks:{id:string;title:string}[];
 taskLinks:{id:string;pane:string}[];
 onRoom:(workspace:string)=>void;
 onAttention:(item:Attention)=>void;
 onBoard:()=>void;
 onTask:(id:string)=>void;
 onClose:()=>void;
};

const priority=(kind:string)=>({blocked:0,decision:1,review:2,done:3,fyi:4} as Record<string,number>)[kind]??5;
const kindName=(kind:string)=>({blocked:'Blocked',decision:'Decision',review:'Review',done:'Finished',fyi:'FYI'} as Record<string,string>)[kind]||'Update';

export function Dashboard({companion,world,snapshot,live,observedAt,attention,history,boardCounts,activeTasks,taskLinks,onRoom,onAttention,onBoard,onTask,onClose}:Props){
 const [chromeBusy,setChromeBusy]=useState(false);
 const [chromeError,setChromeError]=useState('');
 const openChrome=async()=>{setChromeBusy(true);setChromeError('');try{await api('/desktop/chrome','POST')}catch(error){setChromeError((error as Error).message)}finally{setChromeBusy(false)}};
 useEffect(()=>{const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape')onClose()};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey)},[onClose]);
 // A department whose Herdr workspace is gone is not live; it belongs in the archive, not in the live list.
 const rooms=world.rooms.filter(room=>room.workspace_id!==companion&&!room.archived_at&&(!live||!snapshot||snapshot.workspaces.some(space=>space.workspace_id===room.workspace_id)));
 const closedRooms=live&&snapshot?world.rooms.filter(room=>!room.archived_at&&!snapshot.workspaces.some(space=>space.workspace_id===room.workspace_id)).length:0;
 const unregistered=live?snapshot?.workspaces.filter(space=>!world.rooms.some(room=>room.workspace_id===space.workspace_id))||[]:[];
 const waiting=attention.filter(item=>item.state==='pending').sort((a,b)=>priority(a.kind)-priority(b.kind)||a.created-b.created);
 const recent=history.filter(item=>item.kind==='done').slice(0,4);
 const workers=live?snapshot?.panes.filter(pane=>pane.agent)||[]:[];
 const working=workers.filter(pane=>pane.agent_status==='working').length;
 const ready=workers.filter(pane=>pane.agent_status==='idle'||pane.agent_status==='done').length;
 return <div className="modal-shade" onMouseDown={event=>event.target===event.currentTarget&&onClose()}>
  <section className="modal office-dashboard" role="dialog" aria-modal="true" aria-label="Office dashboard">
   <button className="modal-close" aria-label="Close dashboard" onClick={onClose}>×</button>
   <span className="eyebrow">CEO OFFICE TV</span><h2>Office dashboard</h2>
   <p>{world.name} · {live?(snapshot?.demo?'Simulated demo view':'Live Herdr view'):`Herdr unavailable — saved goals and attention remain visible${observedAt?`; room names last observed ${new Date(observedAt).toLocaleString()}`:''}`}</p>
   <ChromeTv/>{!snapshot?.demo&&<div className="dashboard-chrome"><span>Need your browser? Switch to your existing Chrome windows and tabs.</span><button disabled={chromeBusy} onClick={openChrome}>{chromeBusy?'Opening Chrome…':'Open real Chrome'}</button></div>}
   {chromeError&&<div className="error" role="alert">{chromeError}</div>}
   <div className="dashboard-overview">
    <div><strong>{live?working:'—'}</strong><span>working</span></div>
    <div><strong>{live?ready:'—'}</strong><span>ready</span></div>
    <div><strong>{waiting.length}</strong><span>at your door</span></div>
    <button onClick={onBoard}><strong>{boardCounts?boardCounts.warnings||boardCounts.planned:'—'}</strong><span>{boardCounts?.warnings?`board warning${boardCounts.warnings===1?'':'s'} · open board`:'planned tasks · open board'}</span></button>
   </div>
   <div className="dashboard-columns">
    <div><h3>Departments{closedRooms>0&&<small className="dashboard-closed"> · {closedRooms} closed in Herdr (profiles kept)</small>}</h3>{rooms.length===0&&unregistered.length===0?<p>No departments yet. Hire an agent to start a goal.</p>:<div className="dashboard-list">
     {[...rooms.map(room=>({id:room.workspace_id,goal:room.goal})),...unregistered.map(space=>({id:space.workspace_id,goal:''}))].map(room=>{
      const space=snapshot?.workspaces.find(item=>item.workspace_id===room.id);
      const panes=live?snapshot?.panes.filter(pane=>pane.workspace_id===room.id&&pane.agent)||[]:[];
      return <button key={room.id} disabled={!live||!space} onClick={()=>onRoom(room.id)}><strong>{space?.label||room.id}</strong><small>{room.goal||'Goal not set'} · {live?`${panes.length} agent${panes.length===1?'':'s'}`:'last saved goal'}</small></button>
     })}</div>}</div>
    <div><h3>Needs you</h3>{waiting.length===0?<p>No unresolved requests are waiting.</p>:<div className="dashboard-list">{waiting.slice(0,8).map(item=><button key={item.id} onClick={()=>onAttention(item)}><strong>{kindName(item.kind)} · {item.title}</strong><small>{item.summary||'Open for details and the agent’s work.'}</small></button>)}</div>}{waiting.length>8&&<small className="dashboard-extra">{waiting.length-8} more in the attention queue</small>}</div>
   </div>
   <div className="dashboard-recent"><h3>In progress · {boardCounts?.active??'—'}</h3>{!boardCounts?<p>Task board is unavailable. Open the board for details.</p>:activeTasks.length===0?<p>No cards are in progress.</p>:<div className="dashboard-list">{activeTasks.slice(0,8).map(task=>{const assigned=taskLinks.find(link=>link.id===task.id);return <button key={task.id} onClick={()=>onTask(task.id)}><strong>{task.title} · #{task.id}</strong><small>{assigned?`Assigned to pane ${assigned.pane}`:'No recorded agent assignment'} · open card</small></button>})}</div>}{boardCounts&&activeTasks.length>8&&<button onClick={onBoard}>View all {activeTasks.length} active cards</button>}</div>
   {recent.length>0&&<div className="dashboard-recent"><h3>Recently finished</h3><div className="dashboard-list">{recent.map(item=><button key={item.id} onClick={()=>onAttention(item)}><strong>{item.title}</strong><small>{item.summary||item.resolution||'Open the finished report.'}</small></button>)}</div></div>}
  </section>
 </div>
}
