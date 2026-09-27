import {useEffect,useState} from 'react';
import {Bell,X} from 'lucide-react';
import {api,Attention} from './api';

type ReceptionItem=Attention&{world_id:string;world_name:string};
type ReceptionData={items:ReceptionItem[];total:number;pending_total:number;parked_total:number;offset:number};
const kindLabel=(kind:string)=>({decision:'Decision',blocked:'Blocked',review:'Review',done:'Turn finished',fyi:'Update'} as Record<string,string>)[kind]||'Request';

export function Reception({onOpen,onClose}:{onOpen:(world:string,item:ReceptionItem)=>void;onClose:()=>void}){
 const [data,setData]=useState<ReceptionData|null>(null);
 const [error,setError]=useState('');
 const [query,setQuery]=useState('');
 const [offset,setOffset]=useState(0);
 const [history,setHistory]=useState(false);
 useEffect(()=>{let active=true;let inFlight=false;setData(null);setError('');const load=async()=>{if(inFlight)return;inFlight=true;try{const params=new URLSearchParams({q:query,offset:String(offset),history:String(history)});const result=await api<ReceptionData>(`/attention/reception?${params}`);if(active){if(offset>0&&offset>=result.total){setOffset(Math.max(0,Math.ceil(result.total/50)-1)*50);return}setData(result);setError('')}}catch(e){if(active)setError((e as Error).message)}finally{inFlight=false}};load();const timer=setInterval(load,5000);return()=>{active=false;clearInterval(timer)}},[query,offset,history]);
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();onClose()}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)},[onClose]);
 const pending=data?.items.filter(item=>item.state==='pending')||[];
 const parked=data?.items.filter(item=>item.state==='dismissed')||[];
 const group=(title:string,items:ReceptionItem[],total:number)=><div className="reception-group"><h3>{title} <span>{total}</span></h3>{items.length===0?<p className="reception-empty">{total?'No requests from this group on this page.':'No requests here.'}</p>:items.map(item=><button className="reception-item" key={item.id} onClick={()=>onOpen(item.world_id,item)}><span><Bell size={15}/>{kindLabel(item.kind)} · {item.world_name}</span><strong>{item.title}</strong><small>{item.summary||'Open for context and the agent’s work.'}</small></button>)}</div>;
 return <section className="reception-layer" role="dialog" aria-modal="true" aria-label="Reception across offices"><header><div><span className="eyebrow">ALL YOUR OFFICES</span><h2>Reception</h2><p>Requests stay with their original world. Open one to review it at your door.</p></div><button className="ghost" onClick={onClose}><X size={17}/> Close</button></header>
  <nav className="reception-modes" aria-label="Reception view"><button className={!history?'selected':''} aria-current={!history?'page':undefined} onClick={()=>{setHistory(false);setOffset(0)}}>Waiting</button><button className={history?'selected':''} aria-current={history?'page':undefined} onClick={()=>{setHistory(true);setOffset(0)}}>Resolved history</button></nav>
  <label className="reception-search">Find a request<input type="search" value={query} maxLength={120} onChange={event=>{setQuery(event.target.value);setOffset(0)}} placeholder={history?'Search office, request, or outcome':'Search office, title, detail, or kind'}/></label>
  {error&&<div className="error" role="alert">Reception unavailable: {error}{data?' · showing the last loaded queue':''}</div>}
  {!data&&!error&&<p className="reception-empty">Loading requests…</p>}
  {data&&<><div className="reception-total">{data.total} matching {history?'resolved':'unresolved'} item{data.total===1?'':'s'}{data.total?` · showing ${data.offset+1}–${data.offset+data.items.length}`:''}</div>{history?<div className="reception-history">{data.items.length===0?<p className="reception-empty">No resolved requests match.</p>:data.items.map(item=><button className="reception-item" key={item.id} onClick={()=>onOpen(item.world_id,item)}><span><Bell size={15}/>{kindLabel(item.kind)} · {item.world_name} · {item.resolved_at?new Date(item.resolved_at).toLocaleString():''}</span><strong>{item.title}</strong><small>{item.resolution||'Resolved without an outcome note.'}</small></button>)}</div>:<div className="reception-columns">{group('At your door',pending,data.pending_total)}{group('Waiting nearby',parked,data.parked_total)}</div>}<nav className="reception-pages" aria-label="Reception pages"><button className="ghost" disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-50))}>Previous</button><button className="ghost" disabled={offset+data.items.length>=data.total} onClick={()=>setOffset(offset+50)}>Next</button></nav></>}
 </section>
}
