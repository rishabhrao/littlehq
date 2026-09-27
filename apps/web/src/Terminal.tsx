import {useEffect,useRef,useState} from 'react';
import {Terminal as XTerm} from '@xterm/xterm';
import {FitAddon} from '@xterm/addon-fit';
import {ArrowLeft, Circle, RotateCcw} from 'lucide-react';
import {Pane,terminalSocket,assistantSocket,decodeFrame} from './api';
import '@xterm/xterm/css/xterm.css';
export function Terminal({world,pane,onClose,onExpand,assistant=false,embedded=false,simulated=false,backLabel='Back to office'}:{world:string;pane:Pane;onClose:()=>void;onExpand?:()=>void;assistant?:boolean;embedded?:boolean;simulated?:boolean;backLabel?:string}){
 const host=useRef<HTMLDivElement>(null);const [state,setState]=useState('Connecting');const [retry,setRetry]=useState(0);
 useEffect(()=>{
  const interactive=!embedded&&!simulated;
  const term=new XTerm({fontFamily:'"SFMono-Regular", Menlo, monospace',fontSize:14,cursorBlink:interactive,disableStdin:!interactive,theme:{background:'#10171d',foreground:'#e5e9ec',cursor:'#b5e0bd'},allowProposedApi:false,scrollback:2000});
  const fit=new FitAddon();term.loadAddon(fit);term.open(host.current!);fit.fit();if(!embedded)term.focus();
  const initialCols=term.cols,initialRows=term.rows;
  const ws=assistant?assistantSocket():terminalSocket(world,pane.terminal_id,interactive,initialCols,initialRows);let disposed=false;let first=true;let reconnectTimer:ReturnType<typeof setTimeout>|undefined;
  const send=(value:unknown)=>{if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(value))};
  const resize=()=>{fit.fit();if(interactive||assistant)send({type:'terminal.resize',cols:term.cols,rows:term.rows});else if(embedded&&(term.cols!==initialCols||term.rows!==initialRows)){clearTimeout(reconnectTimer);reconnectTimer=setTimeout(()=>setRetry(value=>value+1),350)}};
  ws.onopen=()=>{setState('Connected');resize()};
  ws.onmessage=event=>{const message=JSON.parse(event.data);if(message.type==='terminal.frame'){
   if(first){first=false;setState(simulated?'Simulated pane':embedded?'Live preview · read-only':'Live terminal')}
   term.write(decodeFrame(message.bytes));
  }else if(message.type==='bridge.error'){setState(message.message)}else if(message.type==='terminal.closed'){setState(message.reason||'Disconnected')}};
  ws.onerror=()=>setState(embedded?'Could not observe this terminal.':'Could not connect. Another controller may own this terminal.');
  ws.onclose=()=>{if(!disposed)setState(s=>s.startsWith('Live ')?'Disconnected — your agent continues running':s)};
  const input=term.onData(text=>{if(interactive||assistant)send({type:'terminal.input',text})});
  const observer=new ResizeObserver(resize);observer.observe(host.current!);
  // Alt+Escape exits without consuming Escape inside terminal programs.
  term.attachCustomKeyEventHandler(e=>{if(e.type==='keydown'&&e.key==='Escape'&&e.altKey){onClose();return false}return true});
  return()=>{disposed=true;clearTimeout(reconnectTimer);observer.disconnect();input.dispose();if(interactive||assistant)send({type:'terminal.release'});ws.close();term.dispose()};
 },[world,pane.terminal_id,retry,assistant,embedded,simulated]);
 return <section className={embedded?'terminal-tile':'terminal-layer'} aria-label={`${pane.agent||pane.label||'Live agent'} terminal`}>
  <header>{embedded?<button className="ghost" onClick={onExpand}>Expand pane</button>:<button className="ghost" onClick={onClose}><ArrowLeft size={17}/> {backLabel}</button>}<span className="terminal-title">{pane.label||pane.agent||'Terminal'} <small>{pane.pane_id}</small></span><span className="stream-status"><Circle size={7} fill="currentColor"/>{state}</span><button className="icon-button" aria-label="Reconnect terminal" onClick={()=>setRetry(x=>x+1)}><RotateCcw size={16}/></button></header>
  <div ref={host} className="terminal-host"/>{!embedded&&<footer>{simulated?'SYNTHETIC DEMO':'REAL HERDR SESSION'} <span>{simulated?'Read-only sample pane · no real agent is connected · Alt + Esc to leave':'Input goes directly to this terminal · Alt + Esc to leave · Workers keep running when you leave'}</span></footer>}
 </section>
}
