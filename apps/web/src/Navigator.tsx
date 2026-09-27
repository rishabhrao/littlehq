import {useEffect,useState} from 'react';
import {Search,X} from 'lucide-react';

export type Destination={id:string;kind:string;label:string;detail:string;open:()=>void};

export function Navigator({items,onClose}:{items:Destination[];onClose:()=>void}){
 const [query,setQuery]=useState('');
 const [index,setIndex]=useState(0);
 const matches=items.filter(item=>`${item.kind} ${item.label} ${item.detail}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0,30);
 useEffect(()=>setIndex(0),[query]);
 useEffect(()=>{const keydown=(event:KeyboardEvent)=>{
  if(event.key==='Escape'){event.preventDefault();onClose()}
  else if(event.key==='ArrowDown'){event.preventDefault();setIndex(value=>Math.min(value+1,Math.max(0,matches.length-1)))}
  else if(event.key==='ArrowUp'){event.preventDefault();setIndex(value=>Math.max(value-1,0))}
  else if(event.key==='Enter'&&matches[index]){event.preventDefault();matches[index].open();onClose()}
 };window.addEventListener('keydown',keydown,true);return()=>window.removeEventListener('keydown',keydown,true)},[matches,index,onClose]);
 return <div className="navigator-shade" role="presentation" onMouseDown={event=>event.target===event.currentTarget&&onClose()}><section className="navigator" role="dialog" aria-modal="true" aria-label="Jump around Little HQ">
  <div className="navigator-search"><Search size={17}/><input autoFocus aria-label="Find a world, department, agent, task, or view" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Jump to a world, department, agent, task, or view…"/><button aria-label="Close navigation" onClick={onClose}><X size={16}/></button></div>
  <div className="navigator-results">{matches.length?matches.map((item,position)=><button key={item.id} className={position===index?'active':''} onMouseEnter={()=>setIndex(position)} onClick={()=>{item.open();onClose()}}><small>{item.kind}</small><span>{item.label}</span><em>{item.detail}</em></button>):<p>No matching place in this office.</p>}</div>
  <footer>↑ ↓ choose · ↵ open · esc close</footer>
 </section></div>
}
