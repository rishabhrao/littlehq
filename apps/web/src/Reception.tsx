import {useEffect,useState} from 'react';
import {Bell,X} from 'lucide-react';
import {api,Attention} from './api';

type ReceptionItem=Attention&{world_id:string;world_name:string};
type ReceptionData={items:ReceptionItem[];total:number};
const kindLabel=(kind:string)=>({decision:'Decision',blocked:'Blocked',review:'Review',done:'Turn finished',fyi:'Update'} as Record<string,string>)[kind]||'Request';

export function Reception({onOpen,onClose}:{onOpen:(world:string,item:ReceptionItem)=>void;onClose:()=>void}){
 const [data,setData]=useState<ReceptionData|null>(null);
 const [error,setError]=useState('');
 useEffect(()=>{let active=true;let inFlight=false;const load=async()=>{if(inFlight)return;inFlight=true;try{const result=await api<ReceptionData>('/attention/reception');if(active){setData(result);setError('')}}catch(e){if(active)setError((e as Error).message)}finally{inFlight=false}};load();const timer=setInterval(load,5000);return()=>{active=false;clearInterval(timer)}},[]);
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();onClose()}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)},[onClose]);
 const pending=data?.items.filter(item=>item.state==='pending')||[];
 const parked=data?.items.filter(item=>item.state==='dismissed')||[];
 const group=(title:string,items:ReceptionItem[])=><div className="reception-group"><h3>{title} <span>{items.length}</span></h3>{items.length===0?<p className="reception-empty">No requests here.</p>:items.map(item=><button className="reception-item" key={item.id} onClick={()=>onOpen(item.world_id,item)}><span><Bell size={15}/>{kindLabel(item.kind)} · {item.world_name}</span><strong>{item.title}</strong><small>{item.summary||'Open for context and the agent’s work.'}</small></button>)}</div>;
 return <section className="reception-layer" role="dialog" aria-modal="true" aria-label="Reception across offices"><header><div><span className="eyebrow">ALL YOUR OFFICES</span><h2>Reception</h2><p>Requests stay with their original world. Open one to review it at your door.</p></div><button className="ghost" onClick={onClose}><X size={17}/> Close</button></header>
  {error&&<div className="error" role="alert">Reception unavailable: {error}{data?' · showing the last loaded queue':''}</div>}
  {!data&&!error&&<p className="reception-empty">Loading requests…</p>}
  {data&&<><div className="reception-total">{data.total} unresolved item{data.total===1?'':'s'}{data.total>data.items.length?` · showing first ${data.items.length}`:''}</div><div className="reception-columns">{group('At your door',pending)}{group('Waiting nearby',parked)}</div></>}
 </section>
}
