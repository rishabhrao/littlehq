import {useEffect,useState} from 'react';
import {api} from './api';

export type ChromeState={app_connected:boolean;wanted:boolean;window:number|null;windows:{id:number;title:string;width:number;height:number;on_screen:boolean}[];status:string;error:string|null;frame_at:number;listing:boolean};

// Owner control for mirroring one existing Chrome window onto the CEO TV. Capture runs in the
// Little HQ desktop app (which holds the Screen Recording permission); frames stay in memory.
export function ChromeTv(){
 const [state,setState]=useState<ChromeState|null>(null);const [error,setError]=useState('');
 useEffect(()=>{let active=true;const load=()=>api<ChromeState>('/chrome').then(next=>{if(active)setState(next)}).catch(e=>{if(active)setError((e as Error).message)});load();const timer=setInterval(load,1500);return()=>{active=false;clearInterval(timer)}},[]);
 const call=async(path:string,body?:unknown)=>{try{setState(await api<ChromeState>(path,'POST',body));setError('')}catch(e){setError((e as Error).message)}};
 if(!state)return null;
 return <div className="chrome-tv">
  <div className="chrome-tv-head"><strong>Chrome on the CEO TV</strong><span className={'chrome-tv-state '+(state.status==='live'?'live':'')}>{state.wanted?(state.status==='live'?'LIVE':state.status||'starting'):'OFF'}</span></div>
  {!state.app_connected&&<p>Open the Little HQ desktop app to mirror Chrome. Capture runs there so macOS asks permission for Little HQ itself.</p>}
  {state.app_connected&&!state.wanted&&<>
   <p>Mirror one existing Chrome window, as it looks right now, onto the office TV. The first time, macOS asks to allow Screen Recording for Little HQ; frames are never saved.</p>
   <button disabled={state.listing} onClick={()=>call('/chrome/list')}>{state.listing?'Asking macOS…':'Choose a Chrome window'}</button>
   {state.windows.length>0&&<ul className="chrome-tv-windows">{state.windows.map(window=><li key={window.id}><button onClick={()=>call('/chrome/start',{window:window.id})}>{window.title||'Chrome window'}</button><small>{window.width}×{window.height}{window.on_screen?'':' · minimized or hidden'}</small></li>)}</ul>}
  </>}
  {state.wanted&&<><p>{state.status==='live'?'Showing the selected Chrome window on the CEO TV. Click the TV to switch to real Chrome.':'Starting capture…'}</p><button onClick={()=>call('/chrome/stop')}>Stop mirroring</button></>}
  {(state.error||error)&&<p className="chrome-tv-error">{state.error||error}{/permission|declined|not authorized|TCC/i.test(state.error||'')?' · Allow Little HQ in System Settings → Privacy & Security → Screen Recording, then try again.':''}</p>}
 </div>;
}
