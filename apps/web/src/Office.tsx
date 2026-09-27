import {Suspense,useEffect,useMemo,useRef,useState} from 'react';
import {Canvas,useFrame} from '@react-three/fiber';
import {OrbitControls,Text,ContactShadows,Environment} from '@react-three/drei';
import * as THREE from 'three';
import {Pane,Snapshot,Attention,World,AppearanceStyle,terminalSocket,decodeFrame,token} from './api';
import {Terminal as XTerm} from '@xterm/xterm';

const colors:Record<string,string>={working:'#9ddeac',idle:'#a8bad3',done:'#f1c87b',blocked:'#f0a893',unknown:'#a7a7aa'};
type Presentation={path:string;text:string|null;imageUrl:string|null};
type BoardPreviewTask={id:string;title:string;state:string;group:string|null};
type BoardGroup={id:string;name:string};
type ActiveTaskLink={id:string;title:string;pane:string;assigned_at:number};
const palettes:Record<AppearanceStyle['palette'],{ground:string;floor:string;room:string;wall:string;ceo:string;rug:string}>={
 sage:{ground:'#cbd4d0',floor:'#d5d5c8',room:'#bbc6c9',wall:'#e2e6dd',ceo:'#8c9e94',rug:'#647f76'},
 sunset:{ground:'#e4d5c9',floor:'#ead9c5',room:'#d9bba6',wall:'#f3e5d5',ceo:'#c69a7d',rug:'#a87363'},
 midnight:{ground:'#aebec4',floor:'#849aa0',room:'#718b94',wall:'#b4c6c8',ceo:'#536976',rug:'#344f5a'}
};
const MAX_LIVE_MONITORS=12;
function mountainShape(peak:number){const shape=new THREE.Shape();shape.moveTo(-.5,-.73);shape.lineTo(0,peak);shape.lineTo(.5,-.73);shape.closePath();return shape}
function Box({position,size,color,roughness=.7,...props}:any){return <mesh position={position} castShadow receiveShadow {...props}><boxGeometry args={size}/><meshStandardMaterial color={color} roughness={roughness}/></mesh>}
function Plant({position}:any){return <group position={position}><mesh position={[0,.23,0]} castShadow><cylinderGeometry args={[.22,.16,.45,12]}/><meshStandardMaterial color="#c48d6c"/></mesh>{[-.18,0,.18].map((x,i)=><mesh key={i} position={[x,.65+i*.13,0]} rotation={[0,0,x*2]} castShadow><sphereGeometry args={[.25,12,10]}/><meshStandardMaterial color={i===1?'#5c805d':'#78916a'}/></mesh>)}</group>}
function Lamp({position}:any){return <group position={position}><Box position={[0,.18,0]} size={[.035,.36,.035]} color="#cbb786"/><mesh position={[0,.38,0]}><coneGeometry args={[.16,.14,16]}/><meshStandardMaterial color="#e7d9b1"/></mesh><pointLight position={[0,.31,0]} intensity={.4} distance={2} color="#ffdca3"/></group>}
function Worker({status,index}: {status:string;index:number}){
 const body=useRef<THREE.Group>(null);const working=status==='working';const free=status==='idle';const finished=status==='done';const blocked=status==='blocked';
 const [reducedMotion,setReducedMotion]=useState(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches);
 useEffect(()=>{const media=window.matchMedia('(prefers-reduced-motion: reduce)');const changed=()=>setReducedMotion(media.matches);media.addEventListener('change',changed);return()=>media.removeEventListener('change',changed)},[]);
 useFrame(({clock})=>{if(body.current)body.current.rotation.z=working&&!reducedMotion?Math.sin(clock.elapsedTime*2+index)*.018:0});
 return <group ref={body} position={[0,0,.56]}>
  <Box position={[0,.38,0]} size={[.48,.1,.48]} color="#435961"/>
  <Box position={[0,.72,.24]} size={[.5,.66,.08]} color="#435961"/>
  <group rotation={[finished ? -.22 : 0, 0, blocked ? -.18 : free ? .15 : 0]}>
   <mesh position={[0,.79,0]} castShadow><capsuleGeometry args={[.2,.24,4,12]}/><meshStandardMaterial color={['#748cbe','#c79d70','#9c83ac','#7f9f91'][index%4]}/></mesh>
   <mesh position={[0,1.14,-.03]} castShadow><sphereGeometry args={[.19,16,16]}/><meshStandardMaterial color={['#deb38d','#a57455','#e6c8a4'][index%3]}/></mesh>
   <mesh position={[0,1.25,0]} castShadow><sphereGeometry args={[.19,16,12,0,Math.PI*2,0,Math.PI/2]}/><meshStandardMaterial color="#473c3a"/></mesh>
  </group>
  {finished?<><Box position={[-.17,.77,-.19]} size={[.14,.12,.56]} color="#3c4652"/><Box position={[.17,.77,-.19]} size={[.14,.12,.56]} color="#3c4652"/><Box position={[-.17,.77,-.49]} size={[.18,.12,.2]} color="#263842"/><Box position={[.17,.77,-.49]} size={[.18,.12,.2]} color="#263842"/></>:<><Box position={[-.11,.2,-.1]} size={[.13,.36,.14]} color="#3c4652"/><Box position={[.11,.2,-.1]} size={[.13,.36,.14]} color="#3c4652"/></>}
  {working&&<><Box position={[-.23,.58,-.32]} size={[.1,.1,.34]} color="#d6a985"/><Box position={[.23,.58,-.32]} size={[.1,.1,.34]} color="#d6a985"/></>}
  {free&&<><Box position={[.25,.77,.13]} size={[.11,.25,.1]} color="#d6a985"/><Box position={[.3,.96,.12]} size={[.15,.25,.035]} color="#283c47"/><Box position={[.3,.97,.142]} size={[.11,.19,.009]} color="#8bb8bc"/><Text position={[0,1.61,0]} fontSize={.13} color="#a5cee0">ON A BREAK</Text></>}
  {status==='blocked'&&<Text position={[0,1.65,0]} fontSize={.35} color="#edba80">!</Text>}
  {finished&&<Text position={[0,1.65,0]} fontSize={.18} color="#edba80">DONE · FREE</Text>}
  {!working&&!free&&!finished&&!blocked&&<Text position={[0,1.65,0]} fontSize={.15} color="#bdcbd1">STATUS?</Text>}
 </group>
}
function Messenger({position,label,item,parked,onVisit}:{position:[number,number,number];label:string;item:Attention;parked:boolean;onVisit:()=>void}){
 const marker=({decision:'DECISION',blocked:'BLOCKED',review:'REVIEW',fyi:'FYI',done:'FINISHED'} as Record<string,string>)[item.kind]||'UPDATE';
 const paper=({decision:'#fff1dc',blocked:'#ffebe5',review:'#e7f3f8',fyi:'#edf0fc',done:'#e9f5e9'} as Record<string,string>)[item.kind]||'#f5f1e7';
 return <group position={position} onClick={e=>{e.stopPropagation();onVisit()}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}>
  <mesh position={[0,.27,0]} castShadow><cylinderGeometry args={[.18,.2,.5,12]}/><meshStandardMaterial color={parked?'#72929d':'#d4965f'}/></mesh>
  <mesh position={[0,.75,0]} castShadow><capsuleGeometry args={[.19,.3,4,12]}/><meshStandardMaterial color={parked?'#6d8c96':'#b67a53'}/></mesh>
  <mesh position={[0,1.14,0]} castShadow><sphereGeometry args={[.2,16,12]}/><meshStandardMaterial color="#d7ad8c"/></mesh>
  <Box position={[-.24,.77,.18]} size={[.11,.35,.1]} color="#d7ad8c"/><Box position={[.24,.77,.18]} size={[.11,.35,.1]} color="#d7ad8c"/>
  <Box position={[0,.79,.29]} size={[1,.65,.07]} color="#795c47"/><Box position={[0,.8,.34]} size={[.91,.55,.015]} color={paper}/>
  <Text position={[0,1,.355]} fontSize={.105} color="#395448">{marker}</Text>
  <Text position={[0,.76,.355]} fontSize={.078} maxWidth={.78} color="#395448" textAlign="center">{item.title.slice(0,54)}</Text>
  <Text position={[0,1.65,0]} fontSize={.16} maxWidth={1.7} color={parked?'#476d75':'#865330'}>{parked?'WAITING':'AT YOUR DOOR'}</Text>
  <Text position={[0,1.46,0]} fontSize={.11} maxWidth={1.8} color="#3f5754">{label.slice(0,18)}</Text>
 </group>
}
function Monitor({world,pane,position,onEnter,active}:any){
 const [texture]=useState(()=>{const canvas=document.createElement('canvas');canvas.width=800;canvas.height=400;return new THREE.CanvasTexture(canvas)});
 useEffect(()=>{
  const canvas=texture.image as HTMLCanvasElement;const ctx=canvas.getContext('2d')!;
  if(!active){ctx.fillStyle='#111b23';ctx.fillRect(0,0,800,400);ctx.font='16px Menlo, monospace';ctx.fillStyle='#b6c8d3';ctx.fillText('Preview on demand · click to enter',15,30);texture.needsUpdate=true;return}
  const host=document.createElement('div');host.style.cssText='position:fixed;left:-10000px;width:800px;height:400px;pointer-events:none';document.body.appendChild(host);
  const terminal=new XTerm({cols:100,rows:25,allowProposedApi:false});terminal.open(host);
  let streamOpen=true;let disposed=false;
  const draw=()=>{if(!streamOpen||disposed)return;ctx.fillStyle='#111b23';ctx.fillRect(0,0,800,400);ctx.font='12px Menlo, monospace';ctx.fillStyle='#b6c8d3';const buffer=terminal.buffer.active;for(let y=0;y<25;y++){ctx.fillText(buffer.getLine(buffer.viewportY+y)?.translateToString(true)||'',12,18+y*15)}texture.needsUpdate=true};
  const unavailable=(message:string)=>{if(disposed)return;streamOpen=false;ctx.fillStyle='#111b23';ctx.fillRect(0,0,800,400);ctx.font='16px Menlo, monospace';ctx.fillStyle='#d2b8a8';ctx.fillText(message.slice(0,70),15,30);texture.needsUpdate=true};
  draw();const socket=terminalSocket(world,pane.terminal_id);
  socket.onmessage=e=>{const frame=JSON.parse(e.data);if(frame.type==='terminal.frame'){streamOpen=true;terminal.resize(frame.width,frame.height);terminal.write(decodeFrame(frame.bytes),draw)}else if(frame.type==='terminal.closed'||frame.type==='bridge.error')unavailable('Stream disconnected · click to enter')};
  socket.onerror=()=>unavailable('Stream unavailable · click to enter');
  socket.onclose=()=>unavailable('Stream disconnected · click to enter');
  return()=>{disposed=true;socket.close();terminal.dispose();host.remove()};
 },[world,pane.terminal_id,texture,active]);
 useEffect(()=>()=>texture.dispose(),[texture]);
 return <group position={position} onClick={e=>{e.stopPropagation();onEnter(pane)}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}>
  <Box position={[0,0,0]} size={[.95,.59,.055]} color="#29373f"/>
  <mesh position={[0,0,.03]}><planeGeometry args={[.87,.51]}/><meshBasicMaterial map={texture}/></mesh>
  <Box position={[0,-.37,0]} size={[.035,.18,.035]} color="#3b494e"/><Box position={[0,-.45,0]} size={[.3,.025,.18]} color="#344248"/>
 </group>
}
function Desk({world,pane,index,position,onEnter,onGlance,away,previewActive,task,taskCount,boardIssue}:any){return <group position={position}>
 <Box position={[0,.71,0]} size={[2.35,.12,.95]} color="#c8ae86"/>
 {[-.98,.98].map(x=><Box key={x} position={[x,.34,0]} size={[.07,.68,.72]} color="#35464b"/>)}
 <Monitor world={world} pane={pane} position={[.54,1.18,-.15]} onEnter={onEnter} active={previewActive}/>
 <group position={[-.55,1.18,-.15]} onClick={e=>{e.stopPropagation();onGlance(pane)}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}><Box position={[0,0,0]} size={[.93,.59,.055]} color="#29373f"/><Box position={[0,0,.03]} size={[.85,.51,.008]} color="#17282d"/><Text position={[0,.15,.045]} fontSize={.08} color={colors[pane.agent_status]||colors.unknown}>{pane.agent_status.toUpperCase()}</Text><Text position={[0,.02,.045]} fontSize={.06} maxWidth={.75} color="#bccbd0">{pane.agent||'TERMINAL'}</Text><Text position={[0,-.13,.045]} fontSize={.047} maxWidth={.78} color={task?'#e6d39b':'#94a9a5'}>{task?`${task.title.slice(0,22)}${task.title.length>22?'…':''}${taskCount>1?` +${taskCount-1}`:''}`:boardIssue?'BOARD NEEDS REVIEW':'NO ASSIGNED CARD'}</Text><Box position={[0,-.36,0]} size={[.03,.18,.03]} color="#344248"/></group>
 <Box position={[.35,.79,.26]} size={[.56,.025,.19]} color="#566266"/>
 {pane.agent?away?null:<Worker status={pane.agent_status} index={index}/>:<Box position={[0,.94,.56]} size={[.36,.21,.27]} color="#637c7b"/>}
 <Text position={[0,.025,1.13]} rotation={[-Math.PI/2,0,0]} fontSize={.11} color="#627879" maxWidth={2}>{pane.label||pane.agent||pane.pane_id}</Text>
</group>}
function Room({world,workspace,goal,role,panes,tasks,boardIssue,index,onEnter,onGlance,onOpen,onBoard,onTask,position,depth,away,previewTerminals,theme,greenery}:any){
 const width=6.8;
 return <group position={position} onClick={event=>{event.stopPropagation();onOpen(workspace.workspace_id)}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}>
 <Box position={[0,-.05,0]} size={[width,.1,depth]} color={theme.room}/>
 <Box position={[0,.45,-depth/2]} size={[width,.9,.12]} color={theme.wall}/>
 <Box position={[-width/2,.45,0]} size={[.1,.9,depth]} color="#d0d9d1"/>
 <Box position={[width/2,.45,0]} size={[.1,.9,depth]} color="#d0d9d1"/>
 <mesh position={[0,1.4,-depth/2]} raycast={()=>{}}><boxGeometry args={[width,1,.045]}/><meshPhysicalMaterial color="#c9e2d6" transparent opacity={.16} roughness={.1} depthWrite={false}/></mesh>
 {[-1.85,1.85].map(x=><mesh key={x} position={[x,.72,depth/2]} raycast={()=>{}}><boxGeometry args={[3.05,1.35,.035]}/><meshPhysicalMaterial color="#d6ece2" transparent opacity={.12} roughness={.08} depthWrite={false}/></mesh>)}
 <Text position={[-width/2+.3,.03,-depth/2+.5]} rotation={[-Math.PI/2,0,0]} anchorX="left" fontSize={.2} color="#354e50">{workspace.label||`Department ${index+1}`}</Text>
 {goal&&<Text position={[0,1.1,-depth/2+.15]} fontSize={.13} maxWidth={5} color="#365c4b">{goal}</Text>}
 <group position={[-width/2+.17,1.2,0]} rotation={[0,Math.PI/2,0]} onClick={event=>{event.stopPropagation();onBoard()}}>
  <Box position={[0,0,0]} size={[2.48,1.44,.07]} color="#637c69"/>
  <Box position={[0,0,.043]} size={[2.35,1.31,.012]} color="#edf0d9"/>
  <Text position={[0,.53,.055]} fontSize={.13} color="#355547">ACTIVE IN THIS ROOM</Text>
  {tasks.length?tasks.slice(0,2).map((task:ActiveTaskLink,i:number)=><group key={task.id} position={[0,.19-i*.43,.06]} onClick={event=>{event.stopPropagation();onTask(task.id)}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}>
   <Box position={[0,0,0]} size={[2.12,.36,.01]} color={i?'#dbe9dc':'#f8e8ba'}/>
   <Text position={[-.96,.06,.012]} anchorX="left" fontSize={.105} maxWidth={1.9} color="#294d45">{task.title.length>30?`${task.title.slice(0,29).trimEnd()}…`:task.title}</Text>
   <Text position={[-.96,-.1,.012]} anchorX="left" fontSize={.075} color="#597369">#{task.id} · {panes.find((pane:Pane)=>pane.pane_id===task.pane)?.agent||task.pane}</Text>
  </group>):<Text position={[0,.06,.055]} fontSize={.115} color="#61766b">{boardIssue||'No assigned active cards'}</Text>}
  <Text position={[0,-.55,.055]} fontSize={.085} color={boardIssue?'#8e3f38':'#526c5b'}>{tasks.length>2?`+ ${tasks.length-2} MORE · OPEN BOARD`:'CLICK TO OPEN BOARD'}</Text>
 </group>
 {role==='architect'&&<group position={[0,0,depth/2-1.35]}>
  <Box position={[0,.59,0]} size={[2.35,.1,1.15]} color="#4d7277"/>
  <Box position={[-.94,.29,-.39]} size={[.09,.55,.09]} color="#294b52"/><Box position={[.94,.29,-.39]} size={[.09,.55,.09]} color="#294b52"/>
  <Box position={[0,.65,0]} size={[1.85,.015,.82]} color="#b8d5d1"/>
  <Text position={[0,.665,0]} rotation={[-Math.PI/2,0,0]} fontSize={.17} color="#315e63">DRAFTING TABLE</Text>
  <Text position={[0,1.49,0]} fontSize={.15} color="#426a69">OFFICE ARCHITECT</Text>
 </group>}
 <Text position={[width/2-.3,.03,-depth/2+.5]} rotation={[-Math.PI/2,0,0]} anchorX="right" fontSize={.1} color="#607571">{panes.length} DESK{panes.length===1?'':'S'}</Text>
 {panes.map((pane:Pane,i:number)=>{const assigned=tasks.filter((task:ActiveTaskLink)=>task.pane===pane.pane_id);return <Desk key={pane.terminal_id} world={world} pane={pane} index={i+index} position={[(i%2)*3-1.5,0,-depth/2+1.65+Math.floor(i/2)*2.2]} onEnter={onEnter} onGlance={onGlance} away={away.has(pane.terminal_id)} previewActive={previewTerminals.has(pane.terminal_id)} task={assigned[0]} taskCount={assigned.length} boardIssue={boardIssue}/>})}
 {panes.length===0&&<Text position={[0,.1,0]} rotation={[-Math.PI/2,0,0]} fontSize={.18} color="#71847e">Room ready for work</Text>}
 <Plant position={[width/2-.4,0,-depth/2+.5]}/>
 {greenery==='lush'&&<Plant position={[-width/2+.4,0,depth/2-.5]}/>}
 </group>
}
function CEO({dnd,sleeping,position,snapshot,attention,history,boardCounts,boardTasks,onDashboard,onBoard,theme,greenery,view,wallArt,artUnavailable,presentation,presentationTexture,presentationFailed}: {dnd:boolean;sleeping:boolean;position:[number,number,number];snapshot:Snapshot;attention:Attention[];history:Attention[];boardCounts:{planned:number;active:number;warnings:number}|null;boardTasks:BoardPreviewTask[];onDashboard:()=>void;onBoard:()=>void;theme:(typeof palettes)['sage'];greenery:AppearanceStyle['greenery'];view:AppearanceStyle['view'];wallArt:THREE.Texture|null;artUnavailable:boolean;presentation:Presentation|null;presentationTexture:THREE.Texture|null;presentationFailed:boolean}){
 const artImage=wallArt?.image as HTMLImageElement|undefined;
 const artRatio=artImage?.width&&artImage?.height?artImage.width/artImage.height:1;
 const artWidth=Math.min(1.32,1.16*artRatio);
 const artHeight=Math.min(1.16,1.32/artRatio);
 const presentationImage=presentationTexture?.image as HTMLImageElement|undefined;
 const presentationRatio=presentationImage?.width&&presentationImage?.height?presentationImage.width/presentationImage.height:1;
 const presentationWidth=Math.min(2.23,1.09*presentationRatio);
 const presentationHeight=Math.min(1.09,2.23/presentationRatio);
 const plannedCards=boardTasks.filter(task=>task.state==='planned');
 const activeCards=boardTasks.filter(task=>task.state==='in_progress');
 const boardTitle=(title:string)=>title.length>24?`${title.slice(0,23).trimEnd()}…`:title;
 const working=snapshot.panes.filter(p=>p.agent_status==='working').length;
 const finished=snapshot.panes.filter(p=>p.agent_status==='done').length;
 const pending=attention.filter(item=>item.state==='pending');
 const decisions=pending.filter(item=>item.kind==='decision').length;
 const blockers=pending.filter(item=>item.kind==='blocked').length;
 const recentCompletion=history.find(item=>item.kind==='done');
 return <group position={position}>
 <Box position={[0,-.03,0]} size={[7,.1,4]} color={theme.ceo}/>
 <Box position={[0,.01,0]} size={[5.9,.015,3]} color={theme.rug}/>
 <group position={[-1.7,1.9,-1.94]}>
  <Box position={[0,0,-.09]} size={[3.15,1.72,.04]} color={view==='coast'?'#a6cfd1':view==='mountains'?'#b3cad2':'#9fc6d0'}/>
  <mesh position={[.92,.42,-.055]}><circleGeometry args={[.19,24]}/><meshBasicMaterial color="#f6e6bc"/></mesh>
  {view==='mountains'?<>{[-1.05,-.35,.42,1.12].map((x,i)=><mesh key={i} position={[x,0,-.035]}><shapeGeometry args={[mountainShape(i%2?.48:.27)]}/><meshBasicMaterial color={i%2?'#718e91':'#5d7d84'} side={THREE.DoubleSide}/></mesh>)}<Box position={[0,-.66,-.015]} size={[3.09,.3,.025]} color="#6e9891"/></>:view==='coast'?<><Box position={[0,-.49,-.035]} size={[3.09,.73,.025]} color="#589fa9"/><Box position={[0,-.73,-.012]} size={[3.09,.13,.02]} color="#d9c5a4"/>{[-1.1,-.3,.63].map(x=><Box key={x} position={[x,-.48,-.005]} size={[.52,.025,.012]} color="#c4dee0"/>)}</>:[-1.18,-.8,-.43,-.05,.34,.64,1.1].map((x,i)=><Box key={i} position={[x,-.52+(i%3)*.075,-.035]} size={[.28+i%2*.1,.4+(i%3)*.15,.025]} color={i%2?'#6e8f94':'#7ca2a5'}/>)}
  <Box position={[0,.87,.015]} size={[3.32,.09,.12]} color="#e2e9df"/>
  <Box position={[0,-.87,.015]} size={[3.32,.09,.12]} color="#e2e9df"/>
  {[-1.63,0,1.63].map(x=><Box key={x} position={[x,0,.015]} size={[.08,1.78,.12]} color="#e2e9df"/>)}
  <mesh position={[0,0,.025]}><planeGeometry args={[3.15,1.72]}/><meshPhysicalMaterial color="#d3f1ed" transparent opacity={.12} roughness={.08} depthWrite={false}/></mesh>
 </group>
 {(wallArt||artUnavailable)&&<group position={[-3.19,1.55,-1.15]} rotation={[0,Math.PI/2,0]}>
  <Box position={[0,0,0]} size={[1.5,1.35,.085]} color="#745b45"/>
  <Box position={[0,0,.049]} size={[1.37,1.22,.012]} color="#f3efe6"/>
  {wallArt?<mesh position={[0,0,.062]}><planeGeometry args={[artWidth,artHeight]}/><meshBasicMaterial map={wallArt} toneMapped={false}/></mesh>:<Text position={[0,0,.065]} fontSize={.1} maxWidth={1.18} color="#825a52">WALL ART UNAVAILABLE</Text>}
 </group>}
 <Box position={[0,.78,0]} size={[3.1,.13,1.15]} color="#9b785a"/>
 <Box position={[-1.2,.38,0]} size={[.22,.76,.8]} color="#243f3d"/><Box position={[1.2,.38,0]} size={[.22,.76,.8]} color="#243f3d"/>
 <group position={[0,0,-1]}>
  <Box position={[0,.42,-.17]} size={[.65,.12,.57]} color="#314a49"/><Box position={[0,.9,-.47]} size={[.7,.95,.12]} color="#314a49"/>
  <group rotation={[sleeping?-.55:0,0,sleeping ? .26 : 0]} position={[0,.58,0]}>
   <Box position={[0,.27,0]} size={[.48,.53,.32]} color="#6e8b88"/>
   <mesh position={[0,.72,0]} castShadow><sphereGeometry args={[.22,16,12]}/><meshStandardMaterial color="#bd9275"/></mesh>
   <mesh position={[0,.84,-.02]} castShadow><sphereGeometry args={[.22,16,12,0,Math.PI*2,0,Math.PI/2]}/><meshStandardMaterial color="#363c3b"/></mesh>
  </group>
  {sleeping&&<Text position={[.52,1.55,0]} fontSize={.29} color="#e9f6df">Z z</Text>}
 </group>
 <Box position={[0,1.22,-.12]} size={[1.75,.63,.08]} color="#22333a"/><Box position={[0,1.22,-.065]} size={[1.64,.51,.02]} color="#314e4f"/>
 <Text position={[0,1.23,-.044]} fontSize={.105} color="#c3dfc6">{sleeping?'AWAY · NAPPING':dnd?'FOCUS TIME':'LITTLE HQ'}</Text>
 <Box position={[2.05,.92,-1.88]} size={[2.9,1.85,.12]} color="#dae3db"/>
 <group position={[2.05,1.17,-1.75]} onClick={event=>{event.stopPropagation();onDashboard()}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}>
  <Box position={[0,0,0]} size={[2.65,1.55,.09]} color="#1e3133"/>
  <Box position={[0,0,.052]} size={[2.48,1.38,.012]} color="#173e38"/>
  {presentation?<>
   <Text position={[-1.09,.55,.067]} anchorX="left" fontSize={.095} color="#a6d7b5">FROM AN AGENT · OWNER PREVIEW</Text>
   {presentationTexture?<mesh position={[0,-.065,.07]}><planeGeometry args={[presentationWidth,presentationHeight]}/><meshBasicMaterial map={presentationTexture} toneMapped={false}/></mesh>
    :<Text position={[-1.09,.15,.067]} anchorX="left" anchorY="top" fontSize={.105} maxWidth={2.17} lineHeight={1.35} color="#ecf7e9">{presentation.text?presentation.text.trim().slice(0,200):presentationFailed?'Image unavailable':'Loading image…'}</Text>}
  </>:<>
  <Text position={[-1.08,.53,.066]} anchorX="left" fontSize={.11} color="#a6d7b5">{snapshot.demo?'SAMPLE OFFICE':'LIVE OFFICE'}</Text>
  <Text position={[-1.08,.24,.066]} anchorX="left" fontSize={.14} color="#ecf7e9">{working} WORKING   {finished} READY</Text>
  <Text position={[-1.08,-.04,.066]} anchorX="left" fontSize={.11} color={pending.length?'#f3c39c':'#c4d8c4'}>{pending.length} AT DOOR · {decisions} DECISIONS · {blockers} BLOCKED</Text>
  <Text position={[-1.08,-.29,.066]} anchorX="left" fontSize={.105} color={boardCounts?.warnings?'#f3c39c':'#a6d7b5'}>{boardCounts?boardCounts.warnings?`${boardCounts.warnings} BOARD WARNING${boardCounts.warnings===1?'':'S'} · OPEN BOARD`:`${boardCounts.planned} PLANNED   ${boardCounts.active} ACTIVE`:'BOARD UNAVAILABLE'}</Text>
  <Text position={[-1.08,-.52,.066]} anchorX="left" fontSize={.095} maxWidth={2.13} color={pending.length?'#d1e2d6':'#a2bfae'}>{pending[0]?`${pending[0].kind.toUpperCase()} · ${pending[0].title}`.slice(0,58):recentCompletion?`RECENTLY CLOSED · ${recentCompletion.title}`.slice(0,58):'No one is waiting'}</Text>
  </>}
 </group>
 <group position={[-3.18,1.15,.65]} rotation={[0,Math.PI/2,0]} onClick={event=>{event.stopPropagation();onBoard()}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}>
  <Box position={[0,0,0]} size={[2.2,1.72,.1]} color="#876a4f"/>
  <Box position={[0,0,.055]} size={[2.02,1.54,.015]} color="#d6b58b"/>
  <Text position={[0,.61,.07]} fontSize={.15} color="#334f48">TASK PINBOARD</Text>
  <Box position={[-.49,.12,.075]} size={[.83,.62,.012]} color="#f3e6ad"/>
  <Box position={[.49,.12,.075]} size={[.83,.62,.012]} color="#b8d7c4"/>
  <Text position={[-.49,.25,.085]} fontSize={.09} color="#39554c">PLANNED · {boardCounts?.planned??'—'}</Text>
  <Text position={[-.83,.12,.085]} anchorX="left" anchorY="top" maxWidth={.68} fontSize={.09} color="#39554c">{boardCounts?plannedCards[0]?boardTitle(plannedCards[0].title):'Nothing planned':'Board unavailable'}</Text>
  {plannedCards.length>1&&<Text position={[-.83,-.15,.085]} anchorX="left" fontSize={.072} color="#567166">+ {plannedCards.length-1} more</Text>}
  <Text position={[.49,.25,.085]} fontSize={.09} color="#39554c">ACTIVE · {boardCounts?.active??'—'}</Text>
  <Text position={[.15,.12,.085]} anchorX="left" anchorY="top" maxWidth={.68} fontSize={.09} color="#39554c">{boardCounts?activeCards[0]?boardTitle(activeCards[0].title):'No active work':'Board unavailable'}</Text>
  {activeCards.length>1&&<Text position={[.15,-.15,.085]} anchorX="left" fontSize={.072} color="#567166">+ {activeCards.length-1} more</Text>}
  <Text position={[0,-.54,.07]} fontSize={.105} color={boardCounts?.warnings?'#8e3f38':'#38594c'}>{boardCounts?.warnings?`${boardCounts.warnings} MARKDOWN WARNING${boardCounts.warnings===1?'':'S'}`:'CLICK TO OPEN BOARD'}</Text>
 </group>
 <Lamp position={[-1.2,.85,0]}/><Plant position={[2.8,0,1.2]}/><Plant position={[-2.8,0,-1.3]}/>
 {greenery==='lush'&&<Plant position={[-2.65,0,1.25]}/>}
 <Text position={[0,.04,1.6]} rotation={[-Math.PI/2,0,0]} fontSize={.17} color="#d0e0d0">YOUR OFFICE</Text>
 <Box position={[0,.42,-2]} size={[dnd&&!sleeping?3:0.08,.84,.08]} color={dnd&&!sleeping?'#b6ac85':'#526d63'}/>
 </group>}
function ArchiveLift({count,position,onOpen}:{count:number;position:[number,number,number];onOpen:()=>void}){
 return <group position={position} onClick={event=>{event.stopPropagation();onOpen()}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}>
  <Box position={[0,-.02,0]} size={[2.7,.08,2.7]} color="#879a91"/>
  <Box position={[0,.8,-.55]} size={[2.35,1.7,.12]} color="#5b6e6d"/>
  <Box position={[0,.82,-.46]} size={[1.75,1.3,.03]} color="#bdcbbd"/>
  <Box position={[-.88,.8,-.4]} size={[.045,1.3,.05]} color="#69847a"/><Box position={[.88,.8,-.4]} size={[.045,1.3,.05]} color="#69847a"/>
  <Text position={[0,1.45,-.38]} fontSize={.16} color="#dce9d5">ARCHIVE FLOOR</Text>
  <Text position={[0,.75,-.37]} fontSize={.2} color="#3d5b51">{count} ROOM{count===1?'':'S'}</Text>
 </group>
}
function TopicPinboard({group,tasks,position,onOpen}:{group:BoardGroup;tasks:BoardPreviewTask[];position:[number,number,number];onOpen:()=>void}){
 const planned=tasks.filter(task=>task.state==='planned');
 const active=tasks.filter(task=>task.state==='in_progress');
 const preview=active[0]||planned[0];
 const title=preview?.title||'No open cards';
 return <group position={position} onClick={event=>{event.stopPropagation();onOpen()}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}>
  <Box position={[0,.93,0]} size={[2.08,1.86,.12]} color="#806b53"/>
  <Box position={[0,.93,.07]} size={[1.91,1.67,.02]} color="#e1c99e"/>
  <Text position={[0,1.57,.09]} fontSize={.16} maxWidth={1.72} color="#354e44">{group.name.length>20?`${group.name.slice(0,19).trimEnd()}…`:group.name}</Text>
  <Box position={[-.48,1.2,.09]} size={[.82,.4,.012]} color="#f4e8b6"/>
  <Box position={[.48,1.2,.09]} size={[.82,.4,.012]} color="#b7d5c1"/>
  <Text position={[-.48,1.2,.1]} fontSize={.105} color="#385448">{planned.length} PLANNED</Text>
  <Text position={[.48,1.2,.1]} fontSize={.105} color="#385448">{active.length} ACTIVE</Text>
  <Box position={[0,.68,.09]} size={[1.72,.48,.012]} color={preview?.state==='in_progress'?'#bed9c6':'#f4e8b6'}/>
  <Text position={[0,.72,.11]} fontSize={.105} maxWidth={1.55} color="#395348">{title.length>38?`${title.slice(0,37).trimEnd()}…`:title}</Text>
  <Text position={[0,.25,.09]} fontSize={.095} color="#496657">OPEN TOPIC BOARD</Text>
  <Box position={[-.78,.08,-.06]} size={[.11,.16,.12]} color="#685b4a"/>
  <Box position={[.78,.08,-.06]} size={[.11,.16,.12]} color="#685b4a"/>
 </group>
}
function AssistantFigure({position,onOpen}:{position:[number,number,number];onOpen:()=>void}){
 return <group position={position} onClick={event=>{event.stopPropagation();onOpen()}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}>
  <Box position={[0,.47,0]} size={[.5,.72,.31]} color="#456e67"/>
  <mesh position={[0,1.02,0]} castShadow><sphereGeometry args={[.23,16,12]}/><meshStandardMaterial color="#bd9275"/></mesh>
  <mesh position={[0,1.14,-.025]} castShadow><sphereGeometry args={[.23,16,12,0,Math.PI*2,0,Math.PI/2]}/><meshStandardMaterial color="#353d3b"/></mesh>
  <Box position={[-.34,.48,0]} size={[.15,.5,.16]} color="#456e67"/><Box position={[.34,.48,0]} size={[.15,.5,.16]} color="#456e67"/>
  <Box position={[-.13,.1,0]} size={[.16,.42,.19]} color="#394a4c"/><Box position={[.13,.1,0]} size={[.16,.42,.19]} color="#394a4c"/>
  <Text position={[0,1.5,.1]} fontSize={.18} color="#315f51">ASSISTANT</Text>
 </group>
}
export function Office({world,snapshot,attention,history,boardCounts,boardTasks,boardGroups,taskLinks,assistantConnected,appearance,previewActive,presentation,onEnter,onGlance,onWorkspace,onAttention,onDashboard,onBoard,onTopic,onTask,onArchive,onAssistant}: {world:World;snapshot:Snapshot;attention:Attention[];history:Attention[];boardCounts:{planned:number;active:number;warnings:number}|null;boardTasks:BoardPreviewTask[];boardGroups:BoardGroup[];taskLinks:ActiveTaskLink[];assistantConnected:boolean;appearance:AppearanceStyle;previewActive:boolean;presentation:Presentation|null;onEnter:(pane:Pane)=>void;onGlance:(pane:Pane)=>void;onWorkspace:(id:string)=>void;onAttention:(item:Attention)=>void;onDashboard:()=>void;onBoard:()=>void;onTopic:(id:string)=>void;onTask:(id:string)=>void;onArchive:()=>void;onAssistant:()=>void}){
 const [pageVisible,setPageVisible]=useState(()=>document.visibilityState==='visible');
 const [presentationTexture,setPresentationTexture]=useState<THREE.Texture|null>(null);
 const [presentationFailed,setPresentationFailed]=useState(false);
 useEffect(()=>{
  let disposed=false;let loaded:THREE.Texture|null=null;
  setPresentationTexture(null);setPresentationFailed(false);
  if(presentation?.imageUrl)loaded=new THREE.TextureLoader().load(presentation.imageUrl,texture=>{if(disposed){texture.dispose();return}texture.colorSpace=THREE.SRGBColorSpace;texture.needsUpdate=true;setPresentationTexture(texture)},undefined,()=>{if(!disposed)setPresentationFailed(true)});
  return()=>{disposed=true;loaded?.dispose()};
 },[presentation?.imageUrl]);
 const [wallArt,setWallArt]=useState<THREE.Texture|null>(null);
 const [artUnavailable,setArtUnavailable]=useState(false);
 useEffect(()=>{
  let disposed=false;let loaded:THREE.Texture|null=null;let objectUrl:string|null=null;
  setWallArt(null);setArtUnavailable(false);
  if(appearance.wall_art){
   fetch(`/api/worlds/${encodeURIComponent(world.id)}/appearance/assets/${encodeURIComponent(appearance.wall_art)}`,{headers:{Authorization:`Bearer ${token()}`},cache:'no-store'})
    .then(response=>{if(!response.ok)throw Error('Wall art unavailable');return response.blob()})
    .then(blob=>{if(disposed)return;objectUrl=URL.createObjectURL(blob);loaded=new THREE.TextureLoader().load(objectUrl,texture=>{if(disposed){texture.dispose();return}texture.colorSpace=THREE.SRGBColorSpace;texture.needsUpdate=true;setWallArt(texture);URL.revokeObjectURL(objectUrl!);objectUrl=null},undefined,()=>{if(!disposed)setArtUnavailable(true);if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=null}})})
    .catch(()=>{if(!disposed)setArtUnavailable(true)});
  }
  return()=>{disposed=true;loaded?.dispose();if(objectUrl)URL.revokeObjectURL(objectUrl)};
 },[world.id,appearance.wall_art]);
 useEffect(()=>{const changed=()=>setPageVisible(document.visibilityState==='visible');document.addEventListener('visibilitychange',changed);return()=>document.removeEventListener('visibilitychange',changed)},[]);
 const rooms=useMemo(()=>{const order=new Map(world.rooms.map((room,index)=>[room.workspace_id,index]));const proposed=new Map((appearance.placements||[]).map((placement,index)=>[placement.workspace,index]));return [...snapshot.workspaces].filter(space=>!world.rooms.find(room=>room.workspace_id===space.workspace_id)?.archived_at).sort((a,b)=>(proposed.get(a.workspace_id)??Number.MAX_SAFE_INTEGER)-(proposed.get(b.workspace_id)??Number.MAX_SAFE_INTEGER)||(order.get(a.workspace_id)??Number.MAX_SAFE_INTEGER)-(order.get(b.workspace_id)??Number.MAX_SAFE_INTEGER))},[world.rooms,snapshot.workspaces,appearance.placements]);
 const archivedCount=world.rooms.filter(room=>room.archived_at).length;
 const layout=useMemo(()=>{const next=[-3,-3];const wings=new Map((appearance.placements||[]).map(placement=>[placement.workspace,placement.wing]));const items=rooms.map((workspace,i)=>{const panes=snapshot.panes.filter(p=>p.workspace_id===workspace.workspace_id);const depth=Math.max(6.6,Math.ceil(Math.max(panes.length,1)/2)*2.2+2.2);const column=wings.get(workspace.workspace_id)==='left'?0:wings.get(workspace.workspace_id)==='right'?1:i%2;const z=next[column]+depth/2;next[column]+=depth+.7;const profile=world.rooms.find(room=>room.workspace_id===workspace.workspace_id);return {workspace,goal:profile?.goal||'',role:profile?.role,panes,depth,position:[rooms.length===1?0:(column===0?-3.8:3.8),0,z] as [number,number,number]}});return {items,end:Math.max(...next,2)}},[rooms,snapshot.panes,world.rooms,appearance.placements]);
 const previewTerminals=useMemo(()=>{if(!previewActive||!pageVisible)return new Set<string>();const priority=(pane:Pane)=>({working:0,blocked:1,done:2,idle:3} as Record<string,number>)[pane.agent_status]??4;return new Set(layout.items.flatMap(room=>room.panes).sort((a,b)=>priority(a)-priority(b)).slice(0,MAX_LIVE_MONITORS).map(pane=>pane.terminal_id))},[layout.items,previewActive,pageVisible]);
 const pending=attention.filter(item=>item.state==='pending'&&snapshot.panes.some(p=>p.terminal_id===item.terminal&&p.agent)).filter((item,index,items)=>items.findIndex(other=>other.terminal===item.terminal)===index);
 const pendingTerminals=new Set(pending.map(item=>item.terminal));
 const parked=attention.filter(item=>item.state==='dismissed'&&!pendingTerminals.has(item.terminal)&&snapshot.panes.some(p=>p.terminal_id===item.terminal&&p.agent)).filter((item,index,items)=>items.findIndex(other=>other.terminal===item.terminal)===index);
 const away=new Set([...pending.slice(0,8),...parked.slice(0,12)].map(item=>item.terminal));
 const center=(layout.end-3)/2;const distance=Math.max(14,layout.end+10);
 const theme=palettes[appearance.palette]||palettes.sage;
 return <Canvas shadows frameloop={previewActive&&pageVisible?'always':'demand'} dpr={[1,1.7]} camera={{position:[distance*.65,distance*.7,center+distance*.95],fov:42}}><color attach="background" args={[theme.ground]}/><fog attach="fog" args={[theme.ground,45,100]}/><ambientLight intensity={1.3}/><directionalLight position={[8,16,5]} intensity={2.5} castShadow shadow-mapSize={[2048,2048]} shadow-camera-left={-20} shadow-camera-right={20} shadow-camera-top={20} shadow-camera-bottom={-20}/><Suspense fallback={null}>
 <Box position={[0,-.3,center+1.5]} size={[19,.4,Math.max(18,layout.end+10)]} color={theme.floor}/>
 {layout.items.map(({workspace,goal,role,panes,position,depth},i)=><Room key={workspace.workspace_id} world={world.id} workspace={workspace} goal={goal} role={role} panes={panes} tasks={taskLinks.filter(task=>panes.some(pane=>pane.pane_id===task.pane))} boardIssue={boardCounts===null?'Board unavailable':boardCounts.warnings?`${boardCounts.warnings} Markdown warning${boardCounts.warnings===1?'':'s'}`:null} position={position} depth={depth} index={i} onEnter={onEnter} onGlance={onGlance} onOpen={onWorkspace} onBoard={onBoard} onTask={onTask} away={away} previewTerminals={previewTerminals} theme={theme} greenery={appearance.greenery}/>)}
 {pending.slice(0,8).map((item,i)=>{const pane=snapshot.panes.find(p=>p.terminal_id===item.terminal)!;return <Messenger key={item.terminal} item={item} position={[(i%4-1.5)*1.35,0,layout.end+.55-Math.floor(i/4)*1.1]} label={pane.agent||pane.label||pane.pane_id} parked={false} onVisit={()=>onAttention(item)}/>})}
 {parked.slice(0,12).map((item,i)=>{const pane=snapshot.panes.find(p=>p.terminal_id===item.terminal)!;const room=layout.items.find(room=>room.workspace.workspace_id===pane.workspace_id);const peers=parked.slice(0,i).filter(other=>snapshot.panes.find(p=>p.terminal_id===other.terminal)?.workspace_id===pane.workspace_id).length;return <Messenger key={item.terminal} item={item} position={room?[room.position[0]-2.1+(peers%4)*1.1,0,room.position[2]+room.depth/2+.5+Math.floor(peers/4)*.6]:[5.5+(i%3)*1.1,0,layout.end+2.4+Math.floor(i/3)*1.2]} label={pane.agent||pane.label||pane.pane_id} parked onVisit={()=>onAttention(item)}/>})}
 <ArchiveLift count={archivedCount} position={[7.65,0,layout.end+2.6]} onOpen={onArchive}/>
 {assistantConnected&&<AssistantFigure position={[-2.25,0,layout.end+1.8]} onOpen={onAssistant}/>}
 {boardGroups.slice(0,4).map((group,index)=><TopicPinboard key={group.id} group={group} tasks={boardTasks.filter(task=>task.group===group.id)} position={[index%2===0?-5.1:5.1,0,layout.end+(index<2?.1:2.6)]} onOpen={()=>onTopic(group.id)}/>)}
 {boardGroups.length>4&&<group position={[-5.1,2.2,layout.end+2.6]} onClick={event=>{event.stopPropagation();onBoard()}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}><Box position={[0,0,0]} size={[2.1,.42,.1]} color="#806b53"/><Text position={[0,0,.07]} fontSize={.11} color="#f2ead6">+ {boardGroups.length-4} MORE TOPICS</Text></group>}
 <CEO dnd={world.dnd} sleeping={world.dnd&&world.away_mode==='sleep'} snapshot={snapshot} attention={attention} history={history} boardCounts={boardCounts} boardTasks={boardTasks} onDashboard={onDashboard} onBoard={onBoard} position={[0,0,layout.end+2.4]} theme={theme} greenery={appearance.greenery} view={appearance.view||'city'} wallArt={wallArt} artUnavailable={artUnavailable} presentation={presentation} presentationTexture={presentationTexture} presentationFailed={presentationFailed}/><ContactShadows position={[0,-.08,center]} opacity={.25} scale={Math.max(35,layout.end+12)} blur={2.5} far={10}/>
 </Suspense><OrbitControls makeDefault target={[0,0,center+2.4]} minDistance={7} maxDistance={Math.max(40,layout.end+24)} maxPolarAngle={Math.PI/2.2} enableDamping dampingFactor={.08}/></Canvas>
}
