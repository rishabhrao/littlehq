import {Suspense,useEffect,useMemo,useRef,useState} from 'react';
import {Canvas,useFrame} from '@react-three/fiber';
import {OrbitControls,Text,ContactShadows,Environment} from '@react-three/drei';
import * as THREE from 'three';
import {Pane,Snapshot,Attention,World,terminalSocket,decodeFrame} from './api';
import {Terminal as XTerm} from '@xterm/xterm';

const colors:Record<string,string>={working:'#9ddeac',idle:'#a8bad3',done:'#f1c87b',blocked:'#f0a893',unknown:'#a7a7aa'};
function Box({position,size,color,roughness=.7,...props}:any){return <mesh position={position} castShadow receiveShadow {...props}><boxGeometry args={size}/><meshStandardMaterial color={color} roughness={roughness}/></mesh>}
function Plant({position}:any){return <group position={position}><mesh position={[0,.23,0]} castShadow><cylinderGeometry args={[.22,.16,.45,12]}/><meshStandardMaterial color="#c48d6c"/></mesh>{[-.18,0,.18].map((x,i)=><mesh key={i} position={[x,.65+i*.13,0]} rotation={[0,0,x*2]} castShadow><sphereGeometry args={[.25,12,10]}/><meshStandardMaterial color={i===1?'#5c805d':'#78916a'}/></mesh>)}</group>}
function Lamp({position}:any){return <group position={position}><Box position={[0,.18,0]} size={[.035,.36,.035]} color="#cbb786"/><mesh position={[0,.38,0]}><coneGeometry args={[.16,.14,16]}/><meshStandardMaterial color="#e7d9b1"/></mesh><pointLight position={[0,.31,0]} intensity={.4} distance={2} color="#ffdca3"/></group>}
function Worker({status,index}: {status:string;index:number}){
 const body=useRef<THREE.Group>(null);const working=status==='working';
 useFrame(({clock})=>{if(body.current)body.current.rotation.z=working?Math.sin(clock.elapsedTime*2+index)*.025:0});
 return <group ref={body} position={[0,0,.56]}>
  <Box position={[0,.38,0]} size={[.48,.1,.48]} color="#435961"/>
  <Box position={[0,.72,.24]} size={[.5,.66,.08]} color="#435961"/>
  <mesh position={[0,.79,0]} castShadow><capsuleGeometry args={[.2,.24,4,12]}/><meshStandardMaterial color={['#748cbe','#c79d70','#9c83ac','#7f9f91'][index%4]}/></mesh>
  <mesh position={[0,1.14,-.03]} castShadow><sphereGeometry args={[.19,16,16]}/><meshStandardMaterial color={['#deb38d','#a57455','#e6c8a4'][index%3]}/></mesh>
  <mesh position={[0,1.25,0]} castShadow><sphereGeometry args={[.19,16,12,0,Math.PI*2,0,Math.PI/2]}/><meshStandardMaterial color="#473c3a"/></mesh>
  <Box position={[-.11,.2,-.1]} size={[.13,.36,.14]} color="#3c4652"/><Box position={[.11,.2,-.1]} size={[.13,.36,.14]} color="#3c4652"/>
  {status==='blocked'&&<Text position={[0,1.65,0]} fontSize={.35} color="#edba80">!</Text>}
  {status==='done'&&<Text position={[0,1.65,0]} fontSize={.16} color="#edba80">READY</Text>}
 </group>
}
function Monitor({world,pane,position,onEnter}:any){
 const [texture]=useState(()=>{const canvas=document.createElement('canvas');canvas.width=800;canvas.height=400;return new THREE.CanvasTexture(canvas)});
 useEffect(()=>{
  const canvas=texture.image as HTMLCanvasElement;const ctx=canvas.getContext('2d')!;
  const host=document.createElement('div');host.style.cssText='position:fixed;left:-10000px;width:800px;height:400px;pointer-events:none';document.body.appendChild(host);
  const terminal=new XTerm({cols:100,rows:25,allowProposedApi:false});terminal.open(host);
  const draw=()=>{ctx.fillStyle='#111b23';ctx.fillRect(0,0,800,400);ctx.font='12px Menlo, monospace';ctx.fillStyle='#b6c8d3';const buffer=terminal.buffer.active;for(let y=0;y<25;y++){ctx.fillText(buffer.getLine(buffer.viewportY+y)?.translateToString(true)||'',12,18+y*15)}texture.needsUpdate=true};
  draw();const socket=terminalSocket(world,pane.terminal_id);
  socket.onmessage=e=>{const frame=JSON.parse(e.data);if(frame.type==='terminal.frame'){terminal.resize(frame.width,frame.height);terminal.write(decodeFrame(frame.bytes),draw)}};
  socket.onerror=()=>{ctx.fillStyle='#111b23';ctx.fillRect(0,0,800,400);ctx.fillStyle='#95a5b6';ctx.fillText('Stream unavailable · click to reconnect',15,30);texture.needsUpdate=true};
  return()=>{socket.close();terminal.dispose();host.remove()};
 },[world,pane.terminal_id,texture]);
 useEffect(()=>()=>texture.dispose(),[texture]);
 return <group position={position} onClick={e=>{e.stopPropagation();onEnter(pane)}} onPointerOver={()=>document.body.style.cursor='pointer'} onPointerOut={()=>document.body.style.cursor='auto'}>
  <Box position={[0,0,0]} size={[.95,.59,.055]} color="#29373f"/>
  <mesh position={[0,0,.03]}><planeGeometry args={[.87,.51]}/><meshBasicMaterial map={texture}/></mesh>
  <Box position={[0,-.37,0]} size={[.035,.18,.035]} color="#3b494e"/><Box position={[0,-.45,0]} size={[.3,.025,.18]} color="#344248"/>
 </group>
}
function Desk({world,pane,index,position,onEnter}:any){return <group position={position}>
 <Box position={[0,.71,0]} size={[2.35,.12,.95]} color="#c8ae86"/>
 {[-.98,.98].map(x=><Box key={x} position={[x,.34,0]} size={[.07,.68,.72]} color="#35464b"/>)}
 <Monitor world={world} pane={pane} position={[.54,1.18,-.15]} onEnter={onEnter}/>
 <group position={[-.55,1.18,-.15]} onClick={e=>{e.stopPropagation();onEnter(pane)}}><Box position={[0,0,0]} size={[.93,.59,.055]} color="#29373f"/><Box position={[0,0,.03]} size={[.85,.51,.008]} color="#17282d"/><Text position={[0,.08,.045]} fontSize={.082} color={colors[pane.agent_status]||colors.unknown}>{pane.agent_status.toUpperCase()}</Text><Text position={[0,-.08,.045]} fontSize={.065} maxWidth={.75} color="#bccbd0">{pane.agent||'TERMINAL'}</Text><Box position={[0,-.36,0]} size={[.03,.18,.03]} color="#344248"/></group>
 <Box position={[.35,.79,.26]} size={[.56,.025,.19]} color="#566266"/>
 <Worker status={pane.agent_status} index={index}/>
 <Text position={[0,.025,1.13]} rotation={[-Math.PI/2,0,0]} fontSize={.11} color="#627879" maxWidth={2}>{pane.label||pane.agent||pane.pane_id}</Text>
</group>}
function Room({world,workspace,panes,index,onEnter}:any){
 const x=(index%2)*7.4-3.7;const z=Math.floor(index/2)*5.7-2;
 const count=Math.max(panes.length,1);const width=Math.max(6.7,Math.min(count,2)*3.05+.6);
 return <group position={[x,0,z]}>
 <Box position={[0,-.05,0]} size={[width,.1,4.9]} color={index%2?'#b9c5ba':'#bbc6c9'}/>
 <Box position={[0,.45,-2.42]} size={[width,.9,.12]} color="#e2e6dd"/>
 <Box position={[-width/2,.45,0]} size={[.1,.9,4.9]} color="#d0d9d1"/>
 <Box position={[width/2,.45,0]} size={[.1,.9,4.9]} color="#d0d9d1"/>
 <mesh position={[0,1.4,-2.4]}><boxGeometry args={[width,1,.045]}/><meshPhysicalMaterial color="#c9e2d6" transparent opacity={.16} roughness={.1} depthWrite={false}/></mesh>
 <Text position={[-width/2+.3,.03,-1.9]} rotation={[-Math.PI/2,0,0]} anchorX="left" fontSize={.2} color="#354e50">{workspace.label||`Department ${index+1}`}</Text>
 <Text position={[width/2-.3,.03,-1.9]} rotation={[-Math.PI/2,0,0]} anchorX="right" fontSize={.1} color="#607571">{panes.length} DESK{panes.length===1?'':'S'}</Text>
 {panes.slice(0,4).map((pane:Pane,i:number)=><Desk key={pane.terminal_id} world={world} pane={pane} index={i+index} position={[(i%2)*3-1.5,0,Math.floor(i/2)*1.95-.8]} onEnter={onEnter}/>)}
 {panes.length===0&&<Text position={[0,.1,0]} rotation={[-Math.PI/2,0,0]} fontSize={.18} color="#71847e">Room ready for work</Text>}
 <Plant position={[width/2-.4,0,-1.9]}/>
 </group>
}
function CEO({dnd}: {dnd:boolean}){return <group position={[0,0,5.8]}>
 <Box position={[0,-.03,0]} size={[7,.1,4]} color="#8c9e94"/>
 <Box position={[0,.01,0]} size={[5.9,.015,3]} color="#647f76"/>
 <Box position={[0,.78,0]} size={[3.1,.13,1.15]} color="#9b785a"/>
 <Box position={[-1.2,.38,0]} size={[.22,.76,.8]} color="#243f3d"/><Box position={[1.2,.38,0]} size={[.22,.76,.8]} color="#243f3d"/>
 <Box position={[0,1.22,-.12]} size={[1.75,.63,.08]} color="#22333a"/><Box position={[0,1.22,-.065]} size={[1.64,.51,.02]} color="#314e4f"/>
 <Text position={[0,1.23,-.044]} fontSize={.105} color="#c3dfc6">{dnd?'FOCUS TIME':'LITTLE HQ'}</Text>
 <Lamp position={[-1.2,.85,0]}/><Plant position={[2.8,0,-1.3]}/><Plant position={[-2.8,0,-1.3]}/>
 <Text position={[0,.04,1.6]} rotation={[-Math.PI/2,0,0]} fontSize={.17} color="#d0e0d0">YOUR OFFICE</Text>
 <Box position={[0,.42,-2]} size={[dnd?3:0.08,.84,.08]} color={dnd?'#b6ac85':'#526d63'}/>
 </group>}
export function Office({world,snapshot,onEnter}: {world:World;snapshot:Snapshot;onEnter:(pane:Pane)=>void}){
 const rooms=snapshot.workspaces;
 return <Canvas shadows dpr={[1,1.7]} camera={{position:[16,18,22],fov:40}}><color attach="background" args={['#cbd4d0']}/><fog attach="fog" args={['#cbd4d0',35,70]}/><ambientLight intensity={1.3}/><directionalLight position={[8,16,5]} intensity={2.5} castShadow shadow-mapSize={[2048,2048]} shadow-camera-left={-20} shadow-camera-right={20} shadow-camera-top={20} shadow-camera-bottom={-20}/><Suspense fallback={null}>
 <Box position={[0,-.3,1]} size={[19,.4,Math.max(20,rooms.length*3+10)]} color="#d5d5c8"/>
 {rooms.map((workspace,i)=><Room key={workspace.workspace_id} world={world.id} workspace={workspace} panes={snapshot.panes.filter(p=>p.workspace_id===workspace.workspace_id)} index={i} onEnter={onEnter}/>)}
 <CEO dnd={world.dnd}/><ContactShadows position={[0,-.08,0]} opacity={.25} scale={35} blur={2.5} far={10}/>
 </Suspense><OrbitControls makeDefault target={[0,0,1]} minDistance={9} maxDistance={36} maxPolarAngle={Math.PI/2.2} enableDamping dampingFactor={.08}/></Canvas>
}
