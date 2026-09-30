import type {AppearanceStyle,Attention,Pane,Snapshot,Workspace,World} from './api';

// Pure first-person floor plan: saved room order, approved wings, desk slots, and where waiting workers stand.
export const DESKS_PER_ROOM=6;
export const DESK_SPACING=2.55;
export const ROOM_X=4.7;
export const INNER_X=1.6;
export const OUTER_X=7.8;
export const HALL_X=1.55;
export const LIVE_PREVIEW_BUDGET=4;

export type RoomLayout={workspace:Workspace;panes:Pane[];deskPanes:Pane[];centerX:number;centerZ:number;depth:number;side:-1|1;goal:string;lead:string|null;role:string|null;index:number};
export type WallSegment={side:-1|1;from:number;to:number};
export type OfficeLayout={rooms:RoomLayout[];hallEnd:number;loungeEnd:number;hallWalls:WallSegment[]};
export const LOUNGE_DEPTH=7;export const LOUNGE_X=5.3;
export type Seat={x:number;z:number;facing:number};
export type Zone={kind:'ceo'|'hall'|'room'|'lounge';id?:string};

const paneOrder=(a:Pane,b:Pane)=>a.pane_id.localeCompare(b.pane_id,undefined,{numeric:true});

export function orderedWorkspaces(world:World,workspaces:Workspace[],placements:AppearanceStyle['placements']){
 const saved=new Map(world.rooms.map((room,index)=>[room.workspace_id,index]));
 const proposed=new Map((placements||[]).map((placement,index)=>[placement.workspace,index]));
 const last=Number.MAX_SAFE_INTEGER;
 return workspaces.filter(space=>!world.rooms.find(room=>room.workspace_id===space.workspace_id)?.archived_at).sort((a,b)=>(proposed.get(a.workspace_id)??last)-(proposed.get(b.workspace_id)??last)||(saved.get(a.workspace_id)??last)-(saved.get(b.workspace_id)??last)||a.workspace_id.localeCompare(b.workspace_id,undefined,{numeric:true}));
}

export function layoutOffice(world:World,snapshot:Snapshot,appearance:AppearanceStyle):OfficeLayout{
 const wings=new Map((appearance.placements||[]).map(placement=>[placement.workspace,placement.wing]));
 const next:Record<string,number>={'-1':-1.15,'1':-1.15};
 const rooms=orderedWorkspaces(world,snapshot.workspaces,appearance.placements).map((workspace,index):RoomLayout=>{
  const wing=wings.get(workspace.workspace_id);
  const side:-1|1=wing==='left'?-1:wing==='right'?1:next['-1']>=next['1']?-1:1;
  const panes=snapshot.panes.filter(pane=>pane.workspace_id===workspace.workspace_id).sort(paneOrder);
  const deskPanes=panes.slice(0,DESKS_PER_ROOM);
  const depth=Math.max(7.7,deskPanes.length*DESK_SPACING+2.6);
  const centerZ=next[side]-depth/2;next[side]=centerZ-depth/2-.3;
  const profile=world.rooms.find(room=>room.workspace_id===workspace.workspace_id);
  return {workspace,panes,deskPanes,centerX:side*ROOM_X,centerZ,depth,side,goal:profile?.goal||'',lead:profile?.lead_pane||null,role:profile?.role||null,index};
 });
 const hallEnd=Math.min(-10,Math.min(next['-1'],next['1'])-2.6);
 const hallWalls:WallSegment[]=[];
 for(const side of [-1,1] as const){
  let cursor=0;
  for(const room of rooms.filter(item=>item.side===side)){const top=room.centerZ+room.depth/2;if(cursor-top>.05)hallWalls.push({side,from:cursor,to:top});cursor=room.centerZ-room.depth/2}
  if(cursor-hallEnd>.05)hallWalls.push({side,from:cursor,to:hallEnd});
 }
 return {rooms,hallEnd,loungeEnd:hallEnd-LOUNGE_DEPTH,hallWalls};
}

export function deskZ(room:RoomLayout,index:number){return room.centerZ+(index-(room.deskPanes.length-1)/2)*DESK_SPACING}
export function deskAngle(room:RoomLayout){return room.side===-1?Math.PI/2:-Math.PI/2}
// Converts a point in a desk's local frame (x along the desk, +z toward the chair) to world coordinates.
export function deskPoint(room:RoomLayout,index:number,x:number,y:number,z:number):[number,number,number]{
 const angle=deskAngle(room);const cz=deskZ(room,index);
 return [room.centerX+x*Math.cos(angle)+z*Math.sin(angle),y,cz-x*Math.sin(angle)+z*Math.cos(angle)];
}
export function seatFor(room:RoomLayout,index:number):Seat{const [x,,z]=deskPoint(room,index,0,0,.8);return {x,z,facing:deskAngle(room)+Math.PI}}

export function zoneAt(x:number,z:number,layout:OfficeLayout):Zone|null{
 if(Math.abs(x)<5.3&&z>=.02&&z<8.85)return {kind:'ceo'};
 if(Math.abs(x)<HALL_X+.1&&z<=.02&&z>layout.hallEnd+.2)return {kind:'hall'};
 // The lounge includes its doorway (the hall's full width through the end wall), so hall and lounge touch.
 if(Math.abs(x)<LOUNGE_X-.1&&z<=layout.hallEnd-.2&&z>layout.loungeEnd+.2)return {kind:'lounge'};
 if(Math.abs(x)<HALL_X+.1&&z<=layout.hallEnd+.2&&z>layout.hallEnd-.3)return {kind:'lounge'};
 const room=layout.rooms.find(item=>Math.abs(x-item.centerX)<3.16&&Math.abs(z-item.centerZ)<item.depth/2-.2);
 return room?{kind:'room',id:room.workspace.workspace_id}:null;
}
export function walkable(x:number,z:number,from:[number,number],layout:OfficeLayout){
 const prior=zoneAt(from[0],from[1],layout);const next=zoneAt(x,z,layout);
 if(!next)return false;
 if(next.kind==='ceo'&&Math.abs(x)<1.93&&z>2.35&&z<3.82)return false;
 if(!prior||prior.kind===next.kind&&prior.id===next.id)return true;
 if((prior.kind==='ceo'&&next.kind==='hall')||(prior.kind==='hall'&&next.kind==='ceo'))return Math.abs(x)<1.13&&Math.abs(z)<.3;
 if((prior.kind==='hall'&&next.kind==='lounge')||(prior.kind==='lounge'&&next.kind==='hall'))return Math.abs(x)<HALL_X;
 if((prior.kind==='hall'&&next.kind==='room')||(prior.kind==='room'&&next.kind==='hall')){const room=layout.rooms.find(item=>item.workspace.workspace_id===(next.id||prior.id));return !!room&&Math.abs(z-room.centerZ)<.86}
 return false;
}

export type Visit={item:Attention;pane:Pane};
// One representative per terminal: pending items queue at the CEO door, dismissed-but-open items wait by their department.
export function attentionVisits(attention:Attention[],panes:Pane[]){
 const agentPane=(item:Attention)=>panes.find(pane=>pane.terminal_id===item.terminal&&pane.agent);
 const unique=(items:Attention[])=>items.filter((item,index)=>items.findIndex(other=>other.terminal===item.terminal)===index);
 const pending=unique(attention.filter(item=>item.state==='pending'&&agentPane(item))).slice(0,8).map(item=>({item,pane:agentPane(item)!}));
 const pendingTerminals=new Set(pending.map(visit=>visit.item.terminal));
 const parked=unique(attention.filter(item=>item.state==='dismissed'&&!pendingTerminals.has(item.terminal)&&agentPane(item))).slice(0,12).map(item=>({item,pane:agentPane(item)!}));
 return {pending,parked};
}
// Where people spend a coffee break at the hall-end lounge: at the bar, around the high table, on the sofa.
export function loungeSpots(layout:OfficeLayout):(Seat&{seated:boolean})[]{
 const h=layout.hallEnd,e=layout.loungeEnd;
 return [
  {x:-3.95,z:h-1.6,facing:-Math.PI/2,seated:false},{x:-1.85,z:h-4.3,facing:Math.PI/2,seated:false},{x:-.55,z:h-4.3,facing:-Math.PI/2,seated:false},
  {x:1.3,z:e+1.75,facing:0,seated:true},{x:-3.95,z:h-2.5,facing:-Math.PI/2,seated:false},{x:-1.2,z:h-3.65,facing:Math.PI,seated:false},
  {x:2.1,z:e+1.75,facing:0,seated:true},{x:-1.2,z:h-4.95,facing:0,seated:false},{x:-3.95,z:h-3.4,facing:-Math.PI/2,seated:false},{x:2.9,z:e+1.75,facing:0,seated:true},
 ];
}
export function doorSlot(index:number):Seat{return {x:index%2===0?-.55:.55,z:-1.05-Math.floor(index/2)*.95,facing:0}}
export function entranceSlot(room:RoomLayout,index:number):Seat{return {x:room.side*2.35,z:room.centerZ+1.35+index*.75,facing:room.side===-1?Math.PI/2:-Math.PI/2}}

const priority=(pane:Pane)=>({working:0,blocked:1,waiting:2,done:3,idle:4} as Record<string,number>)[pane.agent_status]??5;
// Bounded passive terminal previews: the room you stand in first, then the busiest desks elsewhere.
export function livePreviewSet(layout:OfficeLayout,currentRoom:string|null,enabled:boolean,budget=LIVE_PREVIEW_BUDGET){
 if(!enabled)return new Set<string>();
 const here=layout.rooms.find(room=>room.workspace.workspace_id===currentRoom)?.deskPanes||[];
 const rest=layout.rooms.flatMap(room=>room.deskPanes).filter(pane=>!here.includes(pane)).sort((a,b)=>priority(a)-priority(b));
 return new Set([...here,...rest].slice(0,budget).map(pane=>pane.terminal_id));
}
