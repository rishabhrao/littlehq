export type World = { id:string; name:string; session:string; dnd:boolean; dnd_since?:number|null; away_mode?:'door'|'sleep'|null; rooms:{workspace_id:string;goal:string;role?:'architect'|'worklog'|null;archived_at?:number|null;handover?:string;handover_updated_at?:number|null;continued_from?:string|null;lead_pane?:string|null}[] };
export type Pane = {pane_id:string;terminal_id:string;workspace_id:string;tab_id:string;agent?:string;name?:string;agent_status:string;label?:string;title?:string;cwd?:string};
export type Workspace = {workspace_id:string;label?:string;agent_status?:string};
export type Snapshot = {panes:Pane[];workspaces:Workspace[];agents:any[];tabs:any[];demo?:boolean};
export type AppearanceStyle = {version:number;palette:'sage'|'sunset'|'midnight';greenery:'calm'|'lush';view:'city'|'mountains'|'coast';wall_art?:string|null;placements?:{workspace:string;wing:'left'|'right'}[];rooms?:{workspace:string;rug:string;decor:string[]}[];looks?:{terminal:string;person:string}[]};
export type ActiveAppearance = {revision:string;appearance:AppearanceStyle;source_proposal:string|null};
export type AppearanceProposal = {id:string;pane:string;label:string;appearance:AppearanceStyle;base_revision:string;state:'pending'|'applied'|'rejected';created_at:number};
export type Attention = {id:string;terminal:string;pane:string;title:string;kind:string;state:string;created:number;summary:string;options:string[];artifacts?:string[];task_id?:string|null;resolution?:string|null;resolved_at?:number|null};
const fragment = new URLSearchParams(location.hash.slice(1));
const incoming = fragment.get('token');
if (incoming) { sessionStorage.setItem('littlehq.token',incoming); history.replaceState(null,'',location.pathname); }
export function token(){return sessionStorage.getItem('littlehq.token')||''}
export function connectToken(value:string){sessionStorage.setItem('littlehq.token',value.trim())}
export async function api<T>(path:string,method='GET',body?:unknown):Promise<T>{
 const response=await fetch(`/api${path}`,{method,headers:{Authorization:`Bearer ${token()}`,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 if(!response.ok){const data=await response.json().catch(()=>({error:response.status===401?'Connect using your private launch link.':`Request failed (${response.status})`}));throw new Error(data.error||'Request failed')}
 return response.json();
}
export function terminalSocket(world:string,terminal:string,control=false,cols?:number,rows?:number){
 const dimensions=cols&&rows?`&cols=${Math.max(2,Math.min(500,cols))}&rows=${Math.max(2,Math.min(500,rows))}`:'';
 return new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/api/worlds/${encodeURIComponent(world)}/terminal/${encodeURIComponent(terminal)}?control=${control}${dimensions}`,['littlehq',`auth.${token()}`]);
}
export function assistantSocket(){return new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/api/assistant/terminal`,['littlehq',`auth.${token()}`])}
export function decodeFrame(bytes:string){return Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))}
