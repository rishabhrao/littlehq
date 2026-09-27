import {useEffect,useState} from 'react';
import {api,ActiveAppearance,AppearanceProposal,AppearanceStyle} from './api';

type Listing={active:ActiveAppearance;proposals:AppearanceProposal[];history:ActiveAppearance[]};
const paletteNames={sage:'Sage',sunset:'Sunset',midnight:'Midnight'};
const paletteColors={sage:['#8c9e94','#bbc6c9','#78916a'],sunset:['#c69a7d','#ead2b9','#ad765b'],midnight:['#536976','#8195a0','#455f66']};

export function AppearancePanel({world,onClose,onPreview,onApplied}:{world:string;onClose:()=>void;onPreview:(style:AppearanceStyle|null)=>void;onApplied:(active:ActiveAppearance)=>void}){
 const [data,setData]=useState<Listing|null>(null);const [selected,setSelected]=useState<string|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 const load=async()=>{try{setData(await api<Listing>(`/worlds/${world}/appearance`));setError('')}catch(e){setError((e as Error).message)}};
 useEffect(()=>{load();const timer=setInterval(load,5000);return()=>clearInterval(timer)},[world]);
 const close=()=>{onPreview(null);onClose()};
 const preview=(key:string,style:AppearanceStyle)=>{const next=selected===key?null:key;setSelected(next);onPreview(next?style:null)};
 const decide=async(proposal:AppearanceProposal,action:'apply'|'reject')=>{setBusy(true);setError('');try{const result=await api<ActiveAppearance|AppearanceProposal>(`/worlds/${world}/appearance/proposals/${proposal.id}/${action}`,'POST');if(action==='apply')onApplied(result as ActiveAppearance);if(selected===`proposal:${proposal.id}`){setSelected(null);onPreview(null)}await load()}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const restore=async(previous:ActiveAppearance)=>{if(!data)return;setBusy(true);setError('');try{const active=await api<ActiveAppearance>(`/worlds/${world}/appearance/restore`,'POST',{revision:previous.revision,expected_revision:data.active.revision});onApplied(active);setSelected(null);onPreview(null);await load()}catch(e){setError((e as Error).message);await load()}finally{setBusy(false)}};
 const active=data?.active.appearance;const pending=data?.proposals.filter(item=>item.state==='pending')||[];
 return <div className={'modal-shade '+(selected?'appearance-previewing':'')} onMouseDown={event=>event.target===event.currentTarget&&close()}><section className="modal appearance-panel" role="dialog" aria-modal={!selected} aria-label="Office appearance proposals">
  <button className="modal-close" aria-label="Close appearance proposals" onClick={close}>×</button>
  <span className="eyebrow">THE DRAFTING TABLE</span><h2>Office appearance</h2>
  <p>An architect working in a Herdr pane can propose a bounded look for this world. Preview it here; only your Apply action changes the saved office.</p>
  {error&&<div className="error" role="alert">{error}</div>}
  {active&&<div className="appearance-current"><strong>Current office</strong><span>{paletteNames[active.palette]} palette · {active.greenery} greenery</span><small>Revision {data?.active.revision}</small></div>}
  <div className="appearance-heading"><h3>Proposals</h3><button disabled={busy} onClick={load}>Refresh</button></div>
  {!data&&!error?<p>Loading proposals…</p>:pending.length===0?<p>No proposals are waiting. Ask a visible Herdr architect to suggest a palette and greenery for this office.</p>:<div className="appearance-proposals">{pending.map(proposal=><article key={proposal.id} className={selected===`proposal:${proposal.id}`?'selected':''}>
   <div className="appearance-miniature" aria-label={`${paletteNames[proposal.appearance.palette]} palette preview`} style={{background:paletteColors[proposal.appearance.palette][1]}}><span style={{background:paletteColors[proposal.appearance.palette][0]}}/><span style={{background:paletteColors[proposal.appearance.palette][2]}}/></div>
   <div><strong>{proposal.label}</strong><small>From pane {proposal.pane} · {new Date(proposal.created_at).toLocaleString()}</small><p>{paletteNames[proposal.appearance.palette]} palette · {proposal.appearance.greenery} greenery</p></div>
   <div className="appearance-actions"><button disabled={busy} onClick={()=>preview(`proposal:${proposal.id}`,proposal.appearance)}>{selected===`proposal:${proposal.id}`?'Stop preview':'Preview in office'}</button><button className="primary" disabled={busy} onClick={()=>decide(proposal,'apply')}>Apply</button><button disabled={busy} onClick={()=>decide(proposal,'reject')}>Reject</button></div>
  </article>)}</div>}
  {!!data?.history.length&&<><div className="appearance-heading"><h3>Earlier approved looks</h3><span>Up to 20 recent revisions</span></div><div className="appearance-proposals">{data.history.map(previous=><article key={previous.revision} className={selected===`history:${previous.revision}`?'selected':''}>
   <div className="appearance-miniature" aria-label={`${paletteNames[previous.appearance.palette]} palette preview`} style={{background:paletteColors[previous.appearance.palette][1]}}><span style={{background:paletteColors[previous.appearance.palette][0]}}/><span style={{background:paletteColors[previous.appearance.palette][2]}}/></div>
   <div><strong>{paletteNames[previous.appearance.palette]} · {previous.appearance.greenery} greenery</strong><small>Revision {previous.revision}{previous.source_proposal?' · approved proposal':''}</small></div>
   <div className="appearance-actions"><button disabled={busy} onClick={()=>preview(`history:${previous.revision}`,previous.appearance)}>{selected===`history:${previous.revision}`?'Stop preview':'Preview in office'}</button><button className="primary" disabled={busy} onClick={()=>restore(previous)}>Restore this look</button></div>
  </article>)}</div></>}
  {selected&&<p className="appearance-preview-note">Preview only. Closing this table returns to the saved appearance.</p>}
 </section></div>
}
