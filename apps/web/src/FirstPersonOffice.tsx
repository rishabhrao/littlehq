import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {Canvas,useFrame,useThree} from '@react-three/fiber';
import {Environment,RoundedBox,Text,useGLTF,useTexture} from '@react-three/drei';
import * as THREE from 'three';
import {Terminal as XTerm} from '@xterm/xterm';
import {decodeFrame,terminalSocket,type Pane,type Workspace} from './api';
import type {OfficeProps} from './sceneTypes';

const asset='/assets/fpv';
const ink='#142224';
const brass='#b29462';
const statusColor:Record<string,string>={working:'#8bd5a8',idle:'#a8c6d1',done:'#e6c88e',blocked:'#e8a17d',unknown:'#aab6b8'};
type Action={id:string;label:string;position:THREE.Vector3;run:()=>void};
type Zone={kind:'ceo'|'hall'|'room';id?:string};
type RoomLayout={workspace:Workspace;panes:Pane[];centerX:number;centerZ:number;side:-1|1};

function Block({position,size,color,material,roughness=.65,metalness=0,onClick}: {position:[number,number,number];size:[number,number,number];color?:string;material?:THREE.Material;roughness?:number;metalness?:number;onClick?:()=>void}){
 return <mesh position={position} castShadow receiveShadow material={material} onClick={onClick?event=>{event.stopPropagation();onClick()}:undefined}><boxGeometry args={size}/>{!material&&<meshStandardMaterial color={color||'#ffffff'} roughness={roughness} metalness={metalness}/>}</mesh>;
}
function useSurface(name:string,repeat:[number,number],roughness:number){
 const maps=useTexture([`${asset}/materials/${name}_color.jpg`,`${asset}/materials/${name}_normal.jpg`,`${asset}/materials/${name}_roughness.jpg`]) as THREE.Texture[];
 const material=useMemo(()=>{
  const [map,normalMap,roughnessMap]=maps.map(source=>{const copy=source.clone();copy.wrapS=copy.wrapT=THREE.RepeatWrapping;copy.repeat.set(...repeat);copy.anisotropy=8;copy.needsUpdate=true;return copy});
  map.colorSpace=THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({map,normalMap,roughnessMap,normalScale:new THREE.Vector2(.34,.34),roughness});
 },[maps[0],maps[1],maps[2],name,repeat[0],repeat[1],roughness]);
 useEffect(()=>()=>{material.map?.dispose();material.normalMap?.dispose();material.roughnessMap?.dispose();material.dispose()},[material]);
 return material;
}
function Model({name,position,rotation=[0,0,0],scale=1}:{name:string;position:[number,number,number];rotation?:[number,number,number];scale?:number}){
 const gltf=useGLTF(`${asset}/models/${name}/${name}_1k.gltf`);
 const scene=useMemo(()=>{const copy=gltf.scene.clone(true);copy.traverse(object=>{if(object instanceof THREE.Mesh){object.castShadow=true;object.receiveShadow=true}});return copy},[gltf.scene]);
 return <primitive object={scene} position={position} rotation={rotation} scale={scale}/>;
}
function Spot({position,intensity=5,color='#fff1d9'}:{position:[number,number,number];intensity?:number;color?:string}){
 return <group position={position}><mesh rotation={[-Math.PI/2,0,0]}><circleGeometry args={[.16,24]}/><meshBasicMaterial color="#fff3dc"/></mesh><pointLight position={[0,-.16,0]} intensity={intensity} distance={6} decay={2} color={color}/></group>;
}
function Glass({position,size}:{position:[number,number,number];size:[number,number,number]}){
 return <mesh position={position} raycast={()=>{}}><boxGeometry args={size}/><meshPhysicalMaterial color="#cad5d2" transparent opacity={.13} roughness={.06} metalness={.12} depthWrite={false}/></mesh>;
}
function FramedPanel({position,rotation=[0,0,0],width,height,children,onOpen}:{position:[number,number,number];rotation?:[number,number,number];width:number;height:number;children:ReactNode;onOpen:()=>void}){
 return <group position={position} rotation={rotation} onClick={event=>{event.stopPropagation();onOpen()}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}>
  <RoundedBox args={[width+.16,height+.16,.09]} radius={.055} smoothness={4} position={[0,0,-.065]} castShadow><meshStandardMaterial color="#181f22" metalness={.54} roughness={.28}/></RoundedBox>
  <Block position={[0,0,0]} size={[width,height,.014]} color="#0c181b" roughness={.24}/>
  {children}
 </group>;
}
function TerminalScreen({world,pane,active}:{world:string;pane:Pane;active:boolean}){
 const [texture]=useState(()=>{const canvas=document.createElement('canvas');canvas.width=900;canvas.height=500;return new THREE.CanvasTexture(canvas)});
 useEffect(()=>{
  const canvas=texture.image as HTMLCanvasElement;const context=canvas.getContext('2d');if(!context)return;
  const fill=(label:string)=>{context.fillStyle='#101a1c';context.fillRect(0,0,900,500);context.fillStyle='#9ebfb5';context.font='20px Menlo, monospace';context.fillText(label,22,38);texture.needsUpdate=true};
  if(!active){fill('Preview paused · enter desk to connect');return}
  const host=document.createElement('div');host.style.cssText='position:fixed;left:-10000px;width:900px;height:500px;pointer-events:none';document.body.appendChild(host);
  const terminal=new XTerm({cols:110,rows:30,allowProposedApi:false});terminal.open(host);
  let disposed=false;
  const draw=()=>{if(disposed)return;context.fillStyle='#101a1c';context.fillRect(0,0,900,500);context.fillStyle='#b9d1c8';context.font='13px Menlo, monospace';const buffer=terminal.buffer.active;for(let row=0;row<30;row++)context.fillText(buffer.getLine(buffer.viewportY+row)?.translateToString(true)||'',17,23+row*16);texture.needsUpdate=true};
  draw();const socket=terminalSocket(world,pane.terminal_id);
  socket.onmessage=event=>{try{const frame=JSON.parse(event.data);if(frame.type==='terminal.frame'){terminal.resize(frame.width,frame.height);terminal.write(decodeFrame(frame.bytes),draw)}else if(frame.type==='terminal.closed'||frame.type==='bridge.error')fill('Stream ended · enter desk to reconnect')}catch{fill('Preview unavailable · enter desk')}};
  socket.onerror=()=>fill('Preview unavailable · enter desk');socket.onclose=()=>fill('Stream ended · enter desk');
  return()=>{disposed=true;socket.close();terminal.dispose();host.remove()};
 },[world,pane.terminal_id,active,texture]);
 useEffect(()=>()=>texture.dispose(),[texture]);
 return <mesh position={[0,-.047,.059]}><planeGeometry args={[.92,.43]}/><meshBasicMaterial map={texture} toneMapped={false}/></mesh>;
}
function DeskMonitor({position,title,tone,children,onOpen}:{position:[number,number,number];title:string;tone:string;children:ReactNode;onOpen:()=>void}){
 return <group position={position} onClick={event=>{event.stopPropagation();onOpen()}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}>
  <RoundedBox args={[1.08,.7,.07]} radius={.045} smoothness={4} castShadow><meshStandardMaterial color="#1d2428" metalness={.48} roughness={.3}/></RoundedBox>
  <Block position={[0,0,.045]} size={[.96,.57,.012]} color="#101c20" roughness={.2}/>
  <Text position={[-.44,.235,.055]} anchorX="left" fontSize={.055} color={tone}>{title}</Text>
  {children}
  <Block position={[0,-.42,-.03]} size={[.045,.14,.05]} color="#30393b" metalness={.55}/><Block position={[0,-.49,-.02]} size={[.35,.02,.23]} color="#30393b" metalness={.55}/>
 </group>;
}
function WorkDesk({world,room,pane,index,task,previewActive,onEnter,onGlance}:{world:string;room:RoomLayout;pane:Pane;index:number;task:string|null;previewActive:boolean;onEnter:(pane:Pane)=>void;onGlance:(pane:Pane)=>void}){
 const angle=room.side===-1?Math.PI/2:-Math.PI/2;
 const zOffset=(index-(Math.min(room.panes.length,3)-1)/2)*2.55;
 return <group position={[room.centerX,0,room.centerZ+zOffset]} rotation={[0,angle,0]}>
  <RoundedBox args={[2.15,.095,.86]} radius={.035} smoothness={4} position={[0,.76,0]} castShadow receiveShadow><meshStandardMaterial color="#5e3e2d" roughness={.36}/></RoundedBox>
  <Block position={[-.88,.38,-.28]} size={[.065,.72,.07]} color="#232a2c" metalness={.7}/><Block position={[.88,.38,-.28]} size={[.065,.72,.07]} color="#232a2c" metalness={.7}/>
  <Block position={[-.88,.38,.28]} size={[.065,.72,.07]} color="#232a2c" metalness={.7}/><Block position={[.88,.38,.28]} size={[.065,.72,.07]} color="#232a2c" metalness={.7}/>
  <DeskMonitor position={[-.55,1.23,-.16]} title={(pane.agent||'TERMINAL').toUpperCase()} tone={statusColor[pane.agent_status]||statusColor.unknown} onOpen={()=>onGlance(pane)}>
   <Text position={[0,.09,.057]} fontSize={.12} color={statusColor[pane.agent_status]||statusColor.unknown}>{pane.agent_status.toUpperCase()}</Text>
   <Text position={[0,-.085,.057]} fontSize={.052} maxWidth={.81} color="#c6d8cf">{task?task.slice(0,34):'No assigned task card'}</Text>
  </DeskMonitor>
  <DeskMonitor position={[.55,1.23,-.16]} title="LIVE HERDR PANE" tone="#b7d3c4" onOpen={()=>onEnter(pane)}><TerminalScreen world={world} pane={pane} active={previewActive}/></DeskMonitor>
  <Block position={[.18,.82,.23]} size={[.5,.018,.16]} color="#343b3b" roughness={.58}/>
  <Model name="stationery_supplies" position={[-.9,.82,.16]} scale={.78}/>
  <Model name="modern_arm_chair_01" position={[0,0,.9]} rotation={[0,Math.PI,0]} scale={.9}/>
  <Text position={[0,.02,1.39]} rotation={[-Math.PI/2,0,0]} fontSize={.09} maxWidth={1.8} color="#b2a281">{pane.label||pane.agent||pane.pane_id}</Text>
 </group>;
}
function Department({room,world,taskLinks,previewActive,onEnter,onGlance,onWorkspace,wall,wood,floor}:{room:RoomLayout;world:string;taskLinks:OfficeProps['taskLinks'];previewActive:boolean;onEnter:OfficeProps['onEnter'];onGlance:OfficeProps['onGlance'];onWorkspace:OfficeProps['onWorkspace'];wall:THREE.Material;wood:THREE.Material;floor:THREE.Material}){
 const {centerX:x,centerZ:z,side,workspace,panes}=room;
 const inner=side*1.6,outer=side*7.8;
 const linked=(pane:Pane)=>taskLinks.find(task=>task.pane===pane.pane_id)?.title||null;
 return <group>
  <Block position={[x,-.09,z]} size={[6.2,.18,7.7]} material={floor}/><Block position={[x,3.47,z]} size={[6.2,.16,7.7]} color="#dad9d2"/>
  <Block position={[outer,1.75,z]} size={[.17,3.5,7.7]} material={wall}/>
  <Block position={[x,1.75,z-3.84]} size={[6.2,3.5,.14]} material={wall}/><Block position={[x,1.75,z+3.84]} size={[6.2,3.5,.14]} material={wall}/>
  {[-2.38,2.38].map(offset=><group key={offset}><Glass position={[inner,1.67,z+offset]} size={[.045,3.12,2.94]}/><Block position={[inner,1.7,z+offset]} size={[.055,3.35,.045]} color="#46575a" metalness={.7}/></group>)}
  <Block position={[inner,3.37,z]} size={[.09,.21,7.67]} color="#9c8a6a" metalness={.45}/><Block position={[inner,.09,z]} size={[.09,.16,7.67]} color="#9c8a6a" metalness={.45}/>
  <Block position={[inner,1.73,z-.94]} size={[.08,3.3,.055]} color="#8c7b60" metalness={.48}/><Block position={[inner,1.73,z+.94]} size={[.08,3.3,.055]} color="#8c7b60" metalness={.48}/>
  <Text position={[inner-side*.08,2.75,z]} rotation={[0,side===-1?Math.PI/2:-Math.PI/2,0]} fontSize={.19} maxWidth={1.65} color="#302e2b" onClick={event=>{event.stopPropagation();onWorkspace(workspace.workspace_id)}}>{workspace.label||'DEPARTMENT'}</Text>
  {panes.slice(0,3).map((pane,index)=><WorkDesk key={pane.terminal_id} world={world} room={room} pane={pane} index={index} task={linked(pane)} previewActive={previewActive&&index<2} onEnter={onEnter} onGlance={onGlance}/>)}
  {panes.length>3&&<Text position={[x,2.8,z+3.72]} fontSize={.15} color="#384947" onClick={event=>{event.stopPropagation();onWorkspace(workspace.workspace_id)}}>+ {panes.length-3} desks in department view</Text>}
  {!panes.length&&<Text position={[x,1.4,z]} fontSize={.18} color="#75887e">Room ready for work</Text>}
  <Spot position={[x,3.37,z-2.4]}/><Spot position={[x,3.37,z+2.4]}/>
 </group>;
}
function CEO({worldName,pending,working,boardCounts,assistantConnected,onDashboard,onBoard,onAssistant,wall,wood,floor}:{worldName:string;pending:number;working:number;boardCounts:OfficeProps['boardCounts'];assistantConnected:boolean;onDashboard:()=>void;onBoard:()=>void;onAssistant:()=>void;wall:THREE.Material;wood:THREE.Material;floor:THREE.Material}){
 return <group>
  <Block position={[0,-.09,4.5]} size={[11,.18,9]} material={floor}/><Block position={[0,3.47,4.5]} size={[11,.16,9]} color="#e5e3da"/>
  <Block position={[-5.5,1.74,4.5]} size={[.18,3.48,9]} material={wall}/><Block position={[5.5,1.74,4.5]} size={[.18,3.48,9]} material={wall}/>
  {[-1,1].map(side=><group key={side}>
   <Block position={[side*5.38,.13,4.5]} size={[.08,.25,8.8]} color="#70583e" roughness={.45}/>
   <Block position={[side*5.39,3.23,4.5]} size={[.09,.05,8.8]} color="#b49a6a" metalness={.48}/>
   {[1.2,2.68,5.78,7.24].map(z=><Block key={z} position={[side*5.39,1.61,z]} size={[.038,2.97,.024]} color="#b8ad95" roughness={.52}/>)}
  </group>)}
  <Block position={[-4.45,1.72,9]} size={[2.1,3.44,.16]} material={wall}/><Block position={[4.45,1.72,9]} size={[2.1,3.44,.16]} material={wall}/>
  <Block position={[0,.52,9]} size={[6.8,1.04,.17]} material={wall}/><Block position={[0,3.31,9]} size={[6.8,.33,.17]} material={wall}/>
  <Glass position={[0,2.0,9]} size={[6.75,2.36,.04]}/>
  {[-3.38,-1.13,1.13,3.38].map(x=><Block key={x} position={[x,2,8.96]} size={[.075,2.36,.1]} color="#303c3e" metalness={.72}/>)}
  <Block position={[0,1.04,8.96]} size={[6.8,.08,.11]} color={brass} metalness={.65}/>
  <Block position={[0,3.16,5.15]} size={[4.1,.055,.72]} color="#d9d5ca" roughness={.38}/><Block position={[0,3.117,5.15]} size={[3.84,.014,.48]} color="#fff4df" roughness={.5}/>
  {[-3.4,3.4].map(x=><group key={x}><Glass position={[x,1.7,0]} size={[3.9,3.32,.055]}/><Block position={[x,3.39,0]} size={[4,.12,.14]} color="#76664e" metalness={.42}/><Block position={[x,.08,0]} size={[4,.13,.14]} color="#76664e" metalness={.42}/></group>)}
  <Block position={[-1.22,1.7,0]} size={[.09,3.38,.15]} color={brass} metalness={.6}/><Block position={[1.22,1.7,0]} size={[.09,3.38,.15]} color={brass} metalness={.6}/>
  <RoundedBox args={[3.55,.16,1.25]} radius={.06} smoothness={4} position={[0,.79,3.1]} castShadow receiveShadow material={wood}/>
  <Block position={[-1.48,.37,3.04]} size={[.09,.7,1.0]} color="#20282a" metalness={.7}/><Block position={[1.48,.37,3.04]} size={[.09,.7,1]} color="#20282a" metalness={.7}/>
  <Block position={[0,.43,2.72]} size={[2.75,.55,.1]} material={wood}/>
  <FramedPanel position={[0,1.31,2.79]} width={2.15} height={.82} onOpen={onDashboard}>
   <Text position={[-.96,.26,.025]} anchorX="left" fontSize={.095} color="#d1b98e">LITTLE HQ  /  COMMAND</Text>
   <Text position={[-.96,.03,.025]} anchorX="left" fontSize={.14} maxWidth={1.9} color="#e9ede5">{worldName.slice(0,29)}</Text>
   <Text position={[-.96,-.22,.025]} anchorX="left" fontSize={.095} color="#a9c8b5">{working} WORKING   ·   {pending} NEED YOU</Text>
  </FramedPanel>
  <Model name="desk_lamp_arm_01" position={[-1.37,.88,3.03]} rotation={[0,.4,0]} scale={.75}/>
  <Model name="stationery_supplies" position={[1.24,.88,3.34]} rotation={[0,-.35,0]}/>
  <Model name="modern_arm_chair_01" position={[0,0,4.65]} rotation={[0,Math.PI,0]} scale={1.02}/>
  <Model name="sofa_02" position={[-2.65,0,7.2]} rotation={[0,-Math.PI/2,0]}/>
  <group position={[2.98,0,7.08]}><RoundedBox args={[1.15,.07,.68]} radius={.06} smoothness={4} position={[0,.42,0]} castShadow material={wood}/><Block position={[0,.2,0]} size={[.07,.4,.08]} color="#332f2d" metalness={.6}/><Block position={[0,.03,0]} size={[.66,.025,.34]} color="#332f2d" metalness={.6}/><Block position={[-.2,.48,-.08]} size={[.28,.08,.2]} color="#d5c3a3" roughness={.8}/></group>
  <Model name="potted_plant_02" position={[4.6,0,7.6]} scale={1.45}/>
  <Model name="potted_plant_02" position={[-4.75,0,1.1]} scale={1.18}/>
  <group position={[-5.37,1.68,3.95]} rotation={[0,Math.PI/2,0]}>
   <FramedPanel position={[0,0,0]} width={2.35} height={1.36} onOpen={onDashboard}>
    <Text position={[-1.05,.48,.025]} anchorX="left" fontSize={.095} color="#bfa67d">OPERATIONS</Text>
    <Text position={[-1.05,.11,.025]} anchorX="left" fontSize={.22} color="#e8f2e9">{working} {working===1?'agent':'agents'} at work</Text>
    <Text position={[-1.05,-.2,.025]} anchorX="left" fontSize={.14} color={pending?'#f0c0a0':'#acd6bd'}>{pending} at your door</Text>
    <Text position={[-1.05,-.48,.025]} anchorX="left" fontSize={.1} color="#8ba99a">Open full dashboard  ↗</Text>
   </FramedPanel>
  </group>
  <group position={[5.37,1.66,3.87]} rotation={[0,-Math.PI/2,0]}>
   <RoundedBox args={[2.42,1.7,.13]} radius={.025} smoothness={3} castShadow><meshStandardMaterial color="#65462f" roughness={.67}/></RoundedBox>
   <Block position={[0,0,.08]} size={[2.28,1.57,.025]} color="#c9b68d" onClick={onBoard}/>
   <Text position={[0,.6,.103]} fontSize={.15} color="#302d26" onClick={onBoard}>TASK BOARD</Text>
   <Text position={[0,.12,.103]} fontSize={.13} color="#343f36" onClick={onBoard}>{boardCounts?`${boardCounts.planned} planned   /   ${boardCounts.active} active`:'Board unavailable'}</Text>
   <Text position={[0,-.43,.103]} fontSize={.1} color="#4f5b48" onClick={onBoard}>Open Markdown cards ↗</Text>
  </group>
  {assistantConnected&&<group position={[3.65,0,6.3]} onClick={event=>{event.stopPropagation();onAssistant()}}><Block position={[0,.52,0]} size={[.8,1.04,.42]} color="#514b42"/><Text position={[0,1.23,.1]} fontSize={.12} color="#eee4d1">ASSISTANT</Text></group>}
  <Spot position={[-2.7,3.35,3.2]}/><Spot position={[2.7,3.35,3.2]}/><Spot position={[-2.7,3.35,7.1]}/><Spot position={[2.7,3.35,7.1]}/>
 </group>;
}
function zoneAt(x:number,z:number,rooms:RoomLayout[],hallEnd:number):Zone|null{
 if(Math.abs(x)<5.3&&z>=.02&&z<8.85)return {kind:'ceo'};
 if(Math.abs(x)<1.65&&z<=.02&&z>hallEnd)return {kind:'hall'};
 const room=rooms.find(item=>Math.abs(x-item.centerX)<3.16&&Math.abs(z-item.centerZ)<3.68);
 return room?{kind:'room',id:room.workspace.workspace_id}:null;
}
function walkable(x:number,z:number,from:[number,number],rooms:RoomLayout[],hallEnd:number){
 const prior=zoneAt(from[0],from[1],rooms,hallEnd);const next=zoneAt(x,z,rooms,hallEnd);
 if(!next)return false;
 if(next.kind==='ceo'&&Math.abs(x)<1.93&&z>2.35&&z<3.82)return false;
 if(!prior||prior.kind===next.kind&&prior.id===next.id)return true;
 if((prior.kind==='ceo'&&next.kind==='hall')||(prior.kind==='hall'&&next.kind==='ceo'))return Math.abs(x)<1.13&&Math.abs(z)<.3;
 if((prior.kind==='hall'&&next.kind==='room')||(prior.kind==='room'&&next.kind==='hall')){const room=rooms.find(item=>item.workspace.workspace_id===(next.id||prior.id));return !!room&&Math.abs(z-room.centerZ)<.86}
 return false;
}
function WalkRig({rooms,hallEnd,actions,active,onNear,onLock}:{rooms:RoomLayout[];hallEnd:number;actions:Action[];active:boolean;onNear:(action:Action|null)=>void;onLock:(locked:boolean)=>void}){
 const {camera,gl}=useThree();const keys=useRef(new Set<string>());const yaw=useRef(0);const pitch=useRef(0);const near=useRef<Action|null>(null);const dragging=useRef(false);
 useEffect(()=>{camera.position.set(2.55,1.68,6.55);camera.rotation.order='YXZ';yaw.current=1.8;camera.rotation.set(0,yaw.current,0)},[camera]);
 useEffect(()=>{
  const lock=()=>onLock(document.pointerLockElement===gl.domElement);
  const move=(event:MouseEvent)=>{if(document.pointerLockElement!==gl.domElement&&!dragging.current)return;yaw.current-=event.movementX*.0022;pitch.current=THREE.MathUtils.clamp(pitch.current-event.movementY*.0022,-1.2,1.2)};
  const down=(event:KeyboardEvent)=>{if(!active||event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement)return;keys.current.add(event.key.toLowerCase());if(event.key.toLowerCase()==='e'&&near.current){event.preventDefault();near.current.run()}};
  const up=(event:KeyboardEvent)=>keys.current.delete(event.key.toLowerCase());
  const blur=()=>keys.current.clear();
  const pointerDown=(event:PointerEvent)=>{if(event.button===0)dragging.current=true};const pointerUp=()=>{dragging.current=false};
  document.addEventListener('pointerlockchange',lock);document.addEventListener('mousemove',move);document.addEventListener('keydown',down);document.addEventListener('keyup',up);window.addEventListener('blur',blur);gl.domElement.addEventListener('pointerdown',pointerDown);window.addEventListener('pointerup',pointerUp);
  return()=>{document.removeEventListener('pointerlockchange',lock);document.removeEventListener('mousemove',move);document.removeEventListener('keydown',down);document.removeEventListener('keyup',up);window.removeEventListener('blur',blur);gl.domElement.removeEventListener('pointerdown',pointerDown);window.removeEventListener('pointerup',pointerUp)};
 },[active,gl.domElement,onLock]);
 useEffect(()=>{if(!active&&document.pointerLockElement===gl.domElement)document.exitPointerLock()},[active,gl.domElement]);
 useEffect(()=>()=>{if(document.pointerLockElement===gl.domElement)document.exitPointerLock()},[gl.domElement]);
 useFrame((_,delta)=>{
  camera.rotation.set(pitch.current,yaw.current,0,'YXZ');
  if(active){const forward=Number(keys.current.has('w')||keys.current.has('arrowup'))-Number(keys.current.has('s')||keys.current.has('arrowdown'));const strafe=Number(keys.current.has('d')||keys.current.has('arrowright'))-Number(keys.current.has('a')||keys.current.has('arrowleft'));const length=Math.hypot(forward,strafe)||1;const speed=(keys.current.has('shift')?4.2:2.8)*Math.min(delta,.05)/length;const dx=(Math.sin(yaw.current)*-forward+Math.cos(yaw.current)*strafe)*speed;const dz=(-Math.cos(yaw.current)*forward-Math.sin(yaw.current)*strafe)*speed;const before:[number,number]=[camera.position.x,camera.position.z];if(walkable(before[0]+dx,before[1],before,rooms,hallEnd))camera.position.x+=dx;const afterX:[number,number]=[camera.position.x,camera.position.z];if(walkable(afterX[0],afterX[1]+dz,afterX,rooms,hallEnd))camera.position.z+=dz}
  const direction=new THREE.Vector3();camera.getWorldDirection(direction);
  const candidate=active?actions.map(action=>({action,distance:camera.position.distanceTo(action.position),dot:direction.dot(action.position.clone().sub(camera.position).normalize())})).filter(item=>item.distance<2.6&&item.dot>.48).sort((a,b)=>(b.dot-.16*b.distance)-(a.dot-.16*a.distance))[0]?.action||null:null;
  if(candidate?.id!==near.current?.id){near.current=candidate;onNear(candidate)}
 });
 return null;
}
function Scene({props,rooms,actions,onNear,onLock}:{props:OfficeProps;rooms:RoomLayout[];actions:Action[];onNear:(action:Action|null)=>void;onLock:(locked:boolean)=>void}){
 const floor=useSurface('wood_floor',[3.2,2.4],.38);const wall=useSurface('plastered_wall_02',[2,1],.84);const wood=useSurface('walnut_veneer',[2.1,2.1],.4);
 const rows=Math.max(1,Math.ceil(rooms.length/2));const hallEnd=-10-(rows-1)*9;
 const pending=props.attention.filter(item=>item.state==='pending').length;const working=props.snapshot.panes.filter(pane=>pane.agent_status==='working').length;
 return <>
  <color attach="background" args={['#c4c8c4']}/><Environment files={`${asset}/canary_wharf_2k.hdr`} background backgroundIntensity={.42} environmentIntensity={.48}/>
  <ambientLight intensity={.54}/><hemisphereLight args={['#dce8ee','#756d5f',.55]}/>
  <directionalLight position={[-7,11,5]} intensity={1.65} color="#fff2dc" castShadow shadow-mapSize={[2048,2048]} shadow-bias={-.0005} shadow-camera-left={-16} shadow-camera-right={16} shadow-camera-top={18} shadow-camera-bottom={-24}/>
  <CEO worldName={props.world.name} pending={pending} working={working} boardCounts={props.boardCounts} assistantConnected={props.assistantConnected} onDashboard={props.onDashboard} onBoard={props.onBoard} onAssistant={props.onAssistant} wall={wall} wood={wood} floor={floor}/>
  <Block position={[0,-.09,hallEnd/2]} size={[3.2,.18,-hallEnd]} material={floor}/><Block position={[0,3.48,hallEnd/2]} size={[3.32,.15,-hallEnd]} color="#e0e0d9"/>
  {Array.from({length:rows+1},(_,index)=>{const z=index===0?-.58:index===rows?hallEnd+.58:-9.5-(index-1)*9;const length=index===0||index===rows?1.16:1.32;return [-1,1].map(side=><Block key={`${index}:${side}`} position={[side*1.66,1.75,z]} size={[.12,3.5,length]} material={wall}/>)} )}
  {Array.from({length:Math.ceil(-hallEnd/4)},(_,index)=><Spot key={index} position={[0,3.36,-2-index*4]}/>)}
  {rooms.map(room=><Department key={room.workspace.workspace_id} room={room} world={props.world.id} taskLinks={props.taskLinks} previewActive={props.previewActive} onEnter={props.onEnter} onGlance={props.onGlance} onWorkspace={props.onWorkspace} wall={wall} wood={wood} floor={floor}/>)}
  <WalkRig rooms={rooms} hallEnd={hallEnd} actions={actions} active={props.previewActive} onNear={onNear} onLock={onLock}/>
 </>;
}
export function FirstPersonOffice(props:OfficeProps){
 const [near,setNear]=useState<Action|null>(null);const [locked,setLocked]=useState(false);const [lookFallback,setLookFallback]=useState(false);const canvas=useRef<HTMLDivElement>(null);
 const rooms=useMemo<RoomLayout[]>(()=>props.snapshot.workspaces.filter(space=>!props.world.rooms.find(room=>room.workspace_id===space.workspace_id)?.archived_at).map((workspace,index)=>({workspace,panes:props.snapshot.panes.filter(pane=>pane.workspace_id===workspace.workspace_id),side:index%2===0?-1:1,centerX:index%2===0?-4.7:4.7,centerZ:-5-Math.floor(index/2)*9})),[props.snapshot,props.world.rooms]);
 const actions=useMemo<Action[]>(()=>{
  const list:Action[]=[
   {id:'dashboard',label:'View CEO dashboard',position:new THREE.Vector3(-5.2,1.68,3.95),run:props.onDashboard},
   {id:'board',label:'Open Markdown task board',position:new THREE.Vector3(5.2,1.66,3.87),run:props.onBoard},
   {id:'desk',label:'View CEO operations screen',position:new THREE.Vector3(0,1.31,2.8),run:props.onDashboard},
  ];
  if(props.assistantConnected)list.push({id:'assistant',label:'Talk to assistant',position:new THREE.Vector3(3.65,1.2,6.3),run:props.onAssistant});
  const first=props.attention.find(item=>item.state==='pending');if(first)list.push({id:'attention',label:`Review: ${first.title}`,position:new THREE.Vector3(0,1.3,.12),run:()=>props.onAttention(first)});
  for(const room of rooms){list.push({id:`room:${room.workspace.workspace_id}`,label:`Open ${room.workspace.label||'department'} workspaces`,position:new THREE.Vector3(room.side*1.6,1.6,room.centerZ),run:()=>props.onWorkspace(room.workspace.workspace_id)});room.panes.slice(0,3).forEach((pane,index)=>{const z=room.centerZ+(index-(Math.min(room.panes.length,3)-1)/2)*2.55;list.push({id:`status:${pane.pane_id}`,label:`Glance at ${pane.agent||pane.label||'terminal'}`,position:new THREE.Vector3(room.centerX+room.side*.25,1.25,z-room.side*.55),run:()=>props.onGlance(pane)});list.push({id:`terminal:${pane.pane_id}`,label:`Enter ${pane.agent||pane.label||'terminal'} live pane`,position:new THREE.Vector3(room.centerX+room.side*.25,1.25,z+room.side*.55),run:()=>props.onEnter(pane)})})}
  return list;
 },[rooms,props.attention,props.assistantConnected,props.onDashboard,props.onBoard,props.onAssistant,props.onAttention,props.onWorkspace,props.onGlance,props.onEnter]);
 const requestLook=()=>{const element=canvas.current?.querySelector('canvas');if(!element?.requestPointerLock){setLookFallback(true);return}try{Promise.resolve(element.requestPointerLock()).catch(()=>setLookFallback(true))}catch{setLookFallback(true)}};
 return <div className="fpv-scene" ref={canvas}>
  <Canvas shadows camera={{position:[2.55,1.68,6.55],fov:70,near:.06,far:140}} gl={{antialias:true,alpha:false,toneMapping:THREE.ACESFilmicToneMapping,toneMappingExposure:1.08}} dpr={[1,1.6]}><Scene props={props} rooms={rooms} actions={actions} onNear={setNear} onLock={setLocked}/></Canvas>
  <div className="fpv-vignette" aria-hidden="true"/>
  <div className="fpv-top"><div><span className="fpv-kicker">LITTLE HQ / {props.world.session.toUpperCase()}</span><strong>{props.world.name}</strong></div><div className="fpv-top-actions"><button onClick={props.onJump}>Jump <kbd>⌘K</kbd></button><button onClick={props.onDashboard}>Dashboard</button><button onClick={props.onBoard}>Tasks</button><button onClick={props.onOverview}>Overview</button></div></div>
  <div className="fpv-reticle" aria-hidden="true">+</div>
  {near&&<button className="fpv-interact" onClick={near.run}><kbd>E</kbd> {near.label}</button>}
  <div className="fpv-bottom"><div><span className="fpv-live">{props.snapshot.demo?'SYNTHETIC OFFICE':'LIVE HERDR OFFICE'}</span><span>{rooms.length} departments · {props.snapshot.panes.length} desks · {props.attention.filter(item=>item.state==='pending').length} waiting</span></div><div><button onClick={requestLook}>{locked?'Mouse captured':lookFallback?'Drag to look':'Click to look'}</button><span>W A S D · Shift to move</span><span>Departments through CEO door</span><span>Esc release mouse</span></div></div>
 </div>;
}
