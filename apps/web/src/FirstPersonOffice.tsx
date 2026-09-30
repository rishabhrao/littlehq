import {Suspense,useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {Canvas,useFrame,useThree} from '@react-three/fiber';
import {Environment,RoundedBox,Text,useGLTF,useProgress,useTexture} from '@react-three/drei';
import * as THREE from 'three';
import {Terminal as XTerm} from '@xterm/xterm';
import {api,decodeFrame,terminalSocket,token,type AppearanceStyle,type Attention,type Pane} from './api';
import type {OfficeProps} from './sceneTypes';
import {INNER_X,OUTER_X,LOUNGE_X,loungeSpots,attentionVisits,deskPoint,deskAngle,deskZ,doorSlot,entranceSlot,layoutOffice,livePreviewSet,seatFor,walkable,zoneAt,type OfficeLayout,type RoomLayout} from './officeLayout';
import {PEOPLE,Person,assignLooks,poseForStatus,preloadPeople,type Place} from './people';
import {OfficeSound} from './officeSound';

const asset='/assets/fpv';
const brass='#b29462';
const statusColor:Record<string,string>={working:'#8bd5a8',idle:'#a8c6d1',done:'#e6c88e',blocked:'#e8a17d',waiting:'#d9c27d',unknown:'#aab6b8'};
const statusWords:Record<string,string>={working:'WORKING',idle:'ON A BREAK',done:'DONE · FREE',blocked:'BLOCKED',waiting:'WAITING',unknown:'STATUS UNKNOWN'};
const kindWords:Record<string,string>={decision:'DECISION',blocked:'BLOCKED',review:'REVIEW',fyi:'FYI',done:'FINISHED'};
const views:Record<AppearanceStyle['view'],string>={city:'canary_wharf',mountains:'fouriesburg_mountain_lookout_2',coast:'illovo_beach_balcony'};
const moods:Record<AppearanceStyle['palette'],{wall:string;ceiling:string;light:string;sun:number;ambient:number;exposure:number;sky:number;lamp:number}>={
 sage:{wall:'#f7f5ef',ceiling:'#d9d7cf',light:'#fff1d9',sun:1.65,ambient:.46,exposure:1.02,sky:.42,lamp:2.6},
 sunset:{wall:'#f6e3d2',ceiling:'#e0d1c1',light:'#ffd9b0',sun:1.35,ambient:.44,exposure:1.06,sky:.5,lamp:3},
 midnight:{wall:'#c3ccd4',ceiling:'#a2abb1',light:'#ffe2b8',sun:.35,ambient:.26,exposure:.95,sky:.18,lamp:4.5},
};
// The office keeps the Mac's time of day: dim sky and warmer, brighter lamps at night; golden light at dawn and dusk.
function dayPhase(){const forced=localStorage.getItem('littlehq.phase');if(forced==='day'||forced==='golden'||forced==='night')return forced;const hour=new Date().getHours()+new Date().getMinutes()/60;return hour<5.5||hour>=20.5?'night':hour<8||hour>=17.5?'golden':'day'}
function timeOfDay<T extends {light:string;sun:number;ambient:number;exposure:number;sky:number;lamp:number}>(base:T):T{
 const phase=dayPhase();
 if(phase==='night')return {...base,sky:base.sky*.3,sun:base.sun*.12,ambient:base.ambient*.8,lamp:base.lamp*1.35,light:'#ffd9a8',exposure:base.exposure*.97};
 if(phase==='golden')return {...base,sky:base.sky*.75,sun:base.sun*.6,lamp:base.lamp*1.1,light:'#ffe0bd'};
 return base;
}
// Weather changes by itself: each three-hour block of the day has about a one-in-five chance of rain.
function raining(){const forced=localStorage.getItem('littlehq.weather');if(forced==='rain')return true;if(forced==='clear')return false;const now=new Date();const block=`${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${Math.floor(now.getHours()/3)}`;let hash=2166136261;for(const char of block){hash^=char.charCodeAt(0);hash=Math.imul(hash,16777619)}return (hash>>>0)%100<20}
function skyTint(){const phase=dayPhase();const base=phase==='night'?new THREE.Color(.28,.33,.52):phase==='golden'?new THREE.Color(1,.82,.66):new THREE.Color(1,1,1);return raining()?base.multiply(new THREE.Color(.72,.76,.82)):base}
// Rain falling outside the glass (never inside the building footprint), seen through every window.
function Rain({hallEnd,loungeEnd}:{hallEnd:number;loungeEnd:number}){
 const mesh=useRef<THREE.InstancedMesh>(null);const count=1400;const dummy=useMemo(()=>new THREE.Object3D(),[]);
 const drops=useMemo(()=>Array.from({length:count},()=>{let x=0,z=0;for(let tries=0;tries<20;tries++){x=(Math.random()-.5)*34;z=loungeEnd-8+Math.random()*(9+8+8-loungeEnd);const inside=(Math.abs(x)<8.3&&z<9.4&&z>loungeEnd-.4);if(!inside)break}return {x,z,y:Math.random()*9,speed:7+Math.random()*3}}),[loungeEnd]);
 useFrame((_,delta)=>{if(!mesh.current)return;const dt=Math.min(delta,.05);drops.forEach((drop,i)=>{drop.y-=drop.speed*dt;if(drop.y<0)drop.y+=9;dummy.position.set(drop.x,drop.y,drop.z);dummy.updateMatrix();mesh.current!.setMatrixAt(i,dummy.matrix)});mesh.current.instanceMatrix.needsUpdate=true});
 void hallEnd;
 return <instancedMesh ref={mesh} args={[undefined,undefined,count]} frustumCulled={false}><boxGeometry args={[.012,.42,.012]}/><meshBasicMaterial color="#c9d6e0" transparent opacity={.38} depthWrite={false}/></instancedMesh>;
}
const viewTurn:Record<string,number>={city:Math.PI*.55,mountains:0,coast:Math.PI};
type Action={id:string;label:string;run:()=>void};
type Focus={position:THREE.Vector3;target:THREE.Vector3;then:()=>void;stay?:boolean};

function useReducedMotion(){
 const [reduced,setReduced]=useState(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches);
 useEffect(()=>{const media=window.matchMedia('(prefers-reduced-motion: reduce)');const changed=()=>setReduced(media.matches);media.addEventListener('change',changed);return()=>media.removeEventListener('change',changed)},[]);
 return reduced;
}
function usePageVisible(){
 const [visible,setVisible]=useState(()=>document.visibilityState==='visible');
 useEffect(()=>{const changed=()=>setVisible(document.visibilityState==='visible');document.addEventListener('visibilitychange',changed);return()=>document.removeEventListener('visibilitychange',changed)},[]);
 return visible;
}
function hover(on:boolean){document.body.style.cursor=on?'pointer':'auto'}
function Block({position,size,color,material,roughness=.65,metalness=0,action,onClick}: {position:[number,number,number];size:[number,number,number];color?:string;material?:THREE.Material;roughness?:number;metalness?:number;action?:string;onClick?:()=>void}){
 return <mesh position={position} castShadow receiveShadow material={material} userData={action?{action}:undefined} onClick={onClick?event=>{event.stopPropagation();onClick()}:undefined}><boxGeometry args={size}/>{!material&&<meshStandardMaterial color={color||'#ffffff'} roughness={roughness} metalness={metalness}/>}</mesh>;
}
function useSurface(name:string,repeat:[number,number],roughness:number,tint:string){
 const maps=useTexture([`${asset}/materials/${name}_color.jpg`,`${asset}/materials/${name}_normal.jpg`,`${asset}/materials/${name}_roughness.jpg`]) as THREE.Texture[];
 const material=useMemo(()=>{
  const [map,normalMap,roughnessMap]=maps.map(source=>{const copy=source.clone();copy.wrapS=copy.wrapT=THREE.RepeatWrapping;copy.repeat.set(...repeat);copy.anisotropy=8;copy.needsUpdate=true;return copy});
  map.colorSpace=THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({map,normalMap,roughnessMap,normalScale:new THREE.Vector2(.34,.34),roughness});
 },[maps[0],maps[1],maps[2],name,repeat[0],repeat[1],roughness]);
 useEffect(()=>{material.color.set(tint)},[material,tint]);
 useEffect(()=>()=>{material.map?.dispose();material.normalMap?.dispose();material.roughnessMap?.dispose();material.dispose()},[material]);
 return material;
}
function Model({name,position,rotation=[0,0,0],scale=1,center=false}:{name:string;position:[number,number,number];rotation?:[number,number,number];scale?:number;center?:boolean}){
 const gltf=useGLTF(`${asset}/models/${name}/${name}_1k.gltf`);
 const scene=useMemo(()=>{const copy=gltf.scene.clone(true);copy.traverse(object=>{if(object instanceof THREE.Mesh){object.castShadow=true;object.receiveShadow=true}});
  if(center){const box=new THREE.Box3().setFromObject(copy);const middle=box.getCenter(new THREE.Vector3());const wrapper=new THREE.Group();copy.position.set(-middle.x,0,-middle.z);wrapper.add(copy);return wrapper}
  return copy},[gltf.scene,center]);
 return <primitive object={scene} position={position} rotation={rotation} scale={scale}/>;
}
// Emissive ceiling fixture; real light comes from a small pool that follows the camera (see LightPool).
// Full-resolution (8K) tonemapped view for the windows; the 2K HDR only lights the scene.
function Backdrop({name,turn,intensity}:{name:string;turn:number;intensity:number}){
 const texture=useTexture(`${asset}/views/${name}.jpg`) as THREE.Texture;
 const {scene,gl}=useThree();
 useEffect(()=>{texture.mapping=THREE.EquirectangularReflectionMapping;texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=gl.capabilities.getMaxAnisotropy();texture.generateMipmaps=true;texture.minFilter=THREE.LinearMipmapLinearFilter;texture.needsUpdate=true;scene.background=texture;scene.backgroundRotation.set(0,turn,0);return()=>{if(scene.background===texture)scene.background=null}},[texture,scene,gl,turn]);
 useEffect(()=>{scene.backgroundIntensity=intensity},[scene,intensity]);
 return null;
}
// Each panorama has an ugly side (a wall, shutters, a hut). Department windows show a flat crop of a good arc
// instead of the sky sphere, so every wing looks out on the view. Arcs are fractions of the image width.
const goodArcs:Record<string,number[]>={canary_wharf:[0,.78],illovo_beach_balcony:[.62,.78],fouriesburg_mountain_lookout_2:[.02,.6]};
function ViewPlane({name,arc,position,rotation,width,intensity}:{name:string;arc:number;position:[number,number,number];rotation:number;width:number;intensity:number}){
 const base=useTexture(`${asset}/views/${name}.jpg`) as THREE.Texture;
 const texture=useMemo(()=>{const arcs=goodArcs[name]||[0];const crop=base.clone();crop.colorSpace=THREE.SRGBColorSpace;crop.wrapS=THREE.RepeatWrapping;crop.repeat.set(.2,.36);crop.offset.set(arcs[arc%arcs.length],name==='canary_wharf'?.46:.37);crop.needsUpdate=true;return crop},[base,name,arc]);
 useEffect(()=>()=>texture.dispose(),[texture]);
 const tone=Math.min(1,.55+intensity*.25);const tint=skyTint().multiplyScalar(tone);
 return <mesh position={position} rotation={[0,rotation,0]}><planeGeometry args={[width,9]}/><meshBasicMaterial map={texture} color={tint} toneMapped={false}/></mesh>;
}
function ViewCard({name,room,intensity}:{name:string;room:RoomLayout;intensity:number}){
 return <ViewPlane name={name} arc={room.index} position={[room.side*(OUTER_X+6),1.7,room.centerZ]} rotation={-room.side*Math.PI/2} width={room.depth+8} intensity={intensity}/>;
}
// The break room at the end of the hall: idle and finished workers drift here for coffee and a chat, then go back.
export type Service={port:number;url:string;command:string;name:string;title?:string|null;pane:string};
// Dev servers the workers started, on a wall board: who runs it, the page title and port. Click opens it in your browser.
function ServicesBoard({position,services,onOpen}:{position:[number,number,number];services:Service[];onOpen:(url:string)=>void}){
 return <group position={position} rotation={[0,-Math.PI/2,0]}>
  <Block position={[0,0,-.02]} size={[2.2,1.3,.04]} color="#172023" metalness={.3}/>
  <Text position={[-1,.52,.01]} anchorX="left" fontSize={.075} letterSpacing={.12} color="#d1b98e">SERVICES · DEV SERVERS YOUR TEAM STARTED</Text>
  {!services.length&&<Text position={[-1,.3,.01]} anchorX="left" anchorY="top" fontSize={.06} maxWidth={2} color="#8aa39a">Nothing running. When a worker starts a dev server it shows up here.</Text>}
  {services.slice(0,6).map((service,row)=>{const action=`service:${service.port}`;return <group key={service.port} position={[0,.3-row*.17,.01]} userData={{action}} onClick={event=>{event.stopPropagation();onOpen(service.url)}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
   <Block position={[0,0,0]} size={[2.04,.14,.005]} color={row%2?'#1d2a2c':'#223133'} action={action}/>
   <Text position={[-.98,0,.006]} anchorX="left" fontSize={.052} color="#8bd5a8">{`:${service.port}`}</Text>
   <Text position={[-.7,0,.006]} anchorX="left" fontSize={.05} maxWidth={1.2} color="#ece6da">{(service.title||service.command).slice(0,36)}</Text>
   <Text position={[.98,0,.006]} anchorX="right" fontSize={.045} color="#a9c8b5">{`${service.name} ↗`}</Text>
  </group>})}
 </group>;
}
// A basketball hoop for while the agents think. E shoots; the backboard keeps score.
function Hoop({position,score,onShoot}:{position:[number,number,number];score:{made:number;taken:number;flight:number;hit:boolean};onShoot:()=>void}){
 const ball=useRef<THREE.Mesh>(null);const start=useMemo(()=>new THREE.Vector3(0,1.5,2.6),[]);const rest=useMemo(()=>new THREE.Vector3(.5,.12,.6),[]);
 useFrame(()=>{if(!ball.current)return;const t=(performance.now()-score.flight)/850;
  if(t<0||t>1.8){ball.current.position.copy(rest);return}
  // An arc to the rim; a make drops through the net, a miss bounces off the rim to the side.
  const rim=new THREE.Vector3(score.hit?0:.26,2.8,.08);
  if(t<=1){ball.current.position.lerpVectors(start,rim,t);ball.current.position.y+=Math.sin(t*Math.PI)*1.1}
  else{const u=t-1;ball.current.position.set(rim.x+(score.hit?0:u*1.4),Math.max(.12,rim.y-u*u*9-(score.hit?u*1.5:0)),rim.z+u*(score.hit?.2:1.1))}});
 return <group position={position} rotation={[0,Math.PI/2,0]} userData={{action:'hoop'}} onClick={event=>{event.stopPropagation();onShoot()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
  <Block position={[0,1.6,-.3]} size={[.08,3.2,.08]} color="#2a2d2c" metalness={.6}/>
  <Block position={[0,3.05,-.2]} size={[1.2,.8,.04]} color="#f4f4f0" action="hoop"/>
  <Block position={[0,2.95,-.17]} size={[.46,.34,.01]} color="#c4553f"/><Block position={[0,2.95,-.165]} size={[.4,.28,.01]} color="#f4f4f0"/>
  <mesh position={[0,2.75,.08]} rotation={[Math.PI/2,0,0]}><torusGeometry args={[.23,.015,8,24]}/><meshStandardMaterial color="#e2632e" metalness={.5}/></mesh>
  <Text position={[0,3.35,-.17]} fontSize={.07} color="#2b3534">{`${score.made} / ${score.taken}`}</Text>
  <mesh ref={ball} position={[1.2,.12,0]} castShadow><sphereGeometry args={[.12,20,14]}/><meshStandardMaterial color="#d8692f" roughness={.7}/></mesh>
 </group>;
}
export type Machine={level:'ok'|'warn'|'crit';cpu_pct:number;mem_pct:number;mem_used_gb:number;mem_total_gb:number;swap_gb:number;load?:number;history:{cpu:number;mem:number}[]};
export type Resource={kind:string;label:string;owner:{name:string;terminal?:string|null;world?:string}};
// The machine on the CEO wall: memory and CPU with the last five minutes, and who holds each shared tool.
function MachineMonitor({machine,resources}:{machine:Machine|null;resources:Resource[]}){
 const tone=!machine?'#8aa39a':machine.level==='crit'?'#f0a58a':machine.level==='warn'?'#e8c893':'#8bd5a8';
 const bar=(y:number,label:string,pct:number,detail:string)=><group position={[0,y,0]}><Text position={[-.62,0,.01]} anchorX="left" fontSize={.045} color="#a9b8b0">{label}</Text><Block position={[.06,0,0]} size={[.7,.05,.004]} color="#243033"/><Block position={[.06-.35+.35*Math.min(1,pct/100),0,.003]} size={[.7*Math.min(1,pct/100),.05,.004]} color={pct>=90?'#f0a58a':pct>=75?'#e8c893':'#8bd5a8'}/><Text position={[.62,0,.01]} anchorX="right" fontSize={.042} color="#ece6da">{detail}</Text></group>;
 const spark=(values:number[],color:string)=>values.length>1?<group>{values.map((v,i)=>i?<mesh key={i} position={[-.6+(i-.5)*(1.2/(values.length-1)),-.16+((values[i-1]+v)/2)/100*.22,.006]} rotation={[0,0,Math.atan2((v-values[i-1])/100*.22,1.2/(values.length-1))]}><planeGeometry args={[Math.hypot(1.2/(values.length-1),(v-values[i-1])/100*.22),.008]}/><meshBasicMaterial color={color}/></mesh>:null)}</group>:null;
 return <group position={[5.31,1.45,1.35]} rotation={[0,-Math.PI/2,0]}>
  <Block position={[0,0,-.03]} size={[1.42,1.05,.04]} color="#141c1d" metalness={.3}/>
  <mesh position={[0,.49,-.005]}><planeGeometry args={[1.42,.02]}/><meshBasicMaterial color={tone}/></mesh>
  <Text position={[-.64,.41,.01]} anchorX="left" fontSize={.05} letterSpacing={.12} color="#d1b98e">THIS MAC</Text>
  <Text position={[.64,.41,.01]} anchorX="right" fontSize={.045} color={tone}>{!machine?'…':machine.level==='crit'?'MEMORY CRITICAL':machine.level==='warn'?'UNDER PRESSURE':'HEALTHY'}</Text>
  {machine&&<>{bar(.3,'MEMORY',machine.mem_pct,`${machine.mem_used_gb.toFixed(0)}/${machine.mem_total_gb.toFixed(0)} GB`)}{bar(.2,'CPU',machine.cpu_pct,`${Math.round(machine.cpu_pct)}%`)}
   <group position={[0,0,0]}>{spark(machine.history.map(h=>h.mem),'#e8c893')}{spark(machine.history.map(h=>h.cpu),'#8bd5a8')}</group></>}
  <Text position={[-.64,-.08,.01]} anchorX="left" fontSize={.045} letterSpacing={.1} color="#d1b98e">SHARED TOOLS</Text>
  {resources.length===0&&<Text position={[-.64,-.17,.01]} anchorX="left" fontSize={.04} color="#8aa39a">No debug browsers, simulators or emulators running.</Text>}
  {resources.slice(0,4).map((item,row)=><group key={row} position={[0,-.17-row*.085,.01]}><Text position={[-.64,0,0]} anchorX="left" fontSize={.042} color="#ece6da">{item.label.slice(0,28)}</Text><Text position={[.64,0,0]} anchorX="right" fontSize={.042} color={item.owner.name==='you'?'#a9b8b0':'#8bd5a8'}>{item.owner.name==='you'?'yours':`held by ${item.owner.name}`}</Text></group>)}
 </group>;
}
export type Shipped={repos:{name:string;commits:{sha:string;subject:string}[];prs:{number:number;title:string;url:string}[]}[]};
// The trophy wall: what actually landed today, per repository (commits on the main line, merged PRs).
function ShippedWall({shipped}:{shipped:Shipped|null}){
 const lines=(shipped?.repos||[]).flatMap(repo=>[{head:true,text:`${repo.name} · ${repo.commits.length} commit${repo.commits.length===1?'':'s'}${repo.prs.length?` · ${repo.prs.length} PR${repo.prs.length===1?'':'s'}`:''}`},...repo.prs.slice(0,3).map(pr=>({head:false,text:`#${pr.number} ${pr.title}`})),...repo.commits.slice(0,Math.max(0,4-repo.prs.length)).map(commit=>({head:false,text:commit.subject}))]);
 const total=(shipped?.repos||[]).reduce((sum,repo)=>sum+repo.commits.length+repo.prs.length,0);
 return <group position={[-5.31,1.75,7.15]} rotation={[0,Math.PI/2,0]}>
  <Block position={[0,0,-.03]} size={[2.1,1.4,.04]} color="#2a2420"/>
  <Block position={[0,0,-.005]} size={[1.98,1.28,.01]} color="#f4efe4"/>
  <Text position={[-.9,.52,.01]} anchorX="left" fontSize={.07} letterSpacing={.12} color="#8a6a3c">SHIPPED TODAY</Text>
  <Text position={[.9,.52,.01]} anchorX="right" fontSize={.12} color="#3b8a55">{shipped?String(total):'…'}</Text>
  {shipped&&!lines.length&&<Text position={[-.9,.3,.01]} anchorX="left" anchorY="top" fontSize={.055} maxWidth={1.8} color="#7a857f">Nothing has landed yet today. Merged PRs and commits on each repository's main line show up here.</Text>}
  {lines.slice(0,12).map((line,row)=><Text key={row} position={[line.head?-.9:-.84,.38-row*.085,.01]} anchorX="left" fontSize={line.head?.05:.043} maxWidth={1.72} color={line.head?'#2b3534':'#4f5e57'}>{(line.head?'':'✓ ')+line.text.slice(0,58)}</Text>)}
 </group>;
}
// Darts on the lounge wall: E throws. Where it lands is random but weighted toward the middle; best round is kept.
function Darts({position,onThrow,game}:{position:[number,number,number];onThrow:()=>void;game:{hits:{x:number;y:number}[];last:number;best:number}}){
 return <group position={position} rotation={[0,-Math.PI/2,0]} userData={{action:'darts'}} onClick={event=>{event.stopPropagation();onThrow()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
  <Block position={[0,0,-.03]} size={[.72,.72,.03]} color="#2a1f18" action="darts"/>
  <Suspense fallback={null}><Model name="dartboard" position={[0,0,-.015]} scale={1}/></Suspense>
  {game.hits.map((hit,index)=><group key={index} position={[hit.x,hit.y,.02]}><mesh rotation={[Math.PI/2,0,0]} position={[0,0,.06]}><cylinderGeometry args={[.004,.004,.12,6]}/><meshStandardMaterial color="#c9ccce" metalness={.9}/></mesh><mesh position={[0,0,.12]}><boxGeometry args={[.03,.03,.002]}/><meshStandardMaterial color={['#c4553f','#3f7cb8','#6fd18b'][index%3]}/></mesh></group>)}
  <Text position={[0,-.46,0]} fontSize={.05} color="#d9c08a">{`LAST ${game.last} · BEST ${game.best}`}</Text>
 </group>;
}
// Seasonal dressing: string lights and a tree in December, pumpkins at the end of October.
function HolidayDecor(){
 const now=new Date();const december=now.getMonth()===11;const halloween=now.getMonth()===9&&now.getDate()>=24;
 if(!december&&!halloween)return null;
 return <group>
  {december&&<><group position={[-4.3,0,7.6]}><mesh position={[0,1.1,0]}><coneGeometry args={[.7,1.9,12]}/><meshStandardMaterial color="#2f5d3a" roughness={.8}/></mesh><mesh position={[0,.12,0]}><cylinderGeometry args={[.1,.1,.24,8]}/><meshStandardMaterial color="#5a3b24"/></mesh><mesh position={[0,2.1,0]}><octahedronGeometry args={[.12]}/><meshStandardMaterial color="#f3d36b" emissive="#f3d36b" emissiveIntensity={1}/></mesh>
   {Array.from({length:14},(_,i)=><mesh key={i} position={[Math.cos(i*1.7)*(.6-i*.035),.4+i*.11,Math.sin(i*1.7)*(.6-i*.035)]}><sphereGeometry args={[.04,8,6]}/><meshStandardMaterial color={['#e24a3b','#f3d36b','#5cb3e8'][i%3]} emissive={['#e24a3b','#f3d36b','#5cb3e8'][i%3]} emissiveIntensity={.8}/></mesh>)}</group>
   {Array.from({length:30},(_,i)=><mesh key={i} position={[-5.2+i*.36,3.3-Math.abs(Math.sin(i*.52))*.12,8.8]}><sphereGeometry args={[.03,6,5]}/><meshStandardMaterial color={['#ffd98a','#ff8a7a','#8ad0ff'][i%3]} emissive={['#ffd98a','#ff8a7a','#8ad0ff'][i%3]} emissiveIntensity={1.4}/></mesh>)}</>}
  {halloween&&[[-4.6,7.8],[4.6,7.8],[-.9,.5]].map(([x,z])=><group key={x} position={[x,0,z]}><mesh position={[0,.18,0]} scale={[1,.8,1]}><sphereGeometry args={[.2,16,12]}/><meshStandardMaterial color="#e2762e" roughness={.6}/></mesh><mesh position={[0,.36,0]}><cylinderGeometry args={[.02,.025,.08,6]}/><meshStandardMaterial color="#3f5a2a"/></mesh></group>)}
 </group>;
}
function Lounge({hallEnd,loungeEnd,wall,floor,ceiling,view,viewIntensity,name,services,onService,onCoffee,onHoop,hoop,onDarts,darts}:{onDarts:()=>void;darts:{hits:{x:number;y:number}[];last:number;best:number};hallEnd:number;loungeEnd:number;wall:THREE.Material;floor:THREE.Material;ceiling:string;view:string;viewIntensity:number;name:string;services:Service[];onService:(url:string)=>void;onCoffee:()=>void;onHoop:()=>void;hoop:{made:number;taken:number;flight:number;hit:boolean}}){
 const depth=hallEnd-loungeEnd;const mid=(hallEnd+loungeEnd)/2;const X=LOUNGE_X+.06;
 return <group>
  <Block position={[0,-.09,mid]} size={[2*X,.18,depth]} material={floor}/><Block position={[0,3.48,mid]} size={[2*X,.15,depth]} color={ceiling}/>
  {[-1,1].map(side=><group key={side}>
   <Block position={[side*(1.66+(X-1.66)/2),1.75,hallEnd]} size={[X-1.66+.12,3.5,.14]} material={wall}/>
   <Block position={[side*X,1.75,mid]} size={[.14,3.5,depth]} material={wall}/>
  </group>)}
  <Block position={[0,3.02,hallEnd]} size={[3.32,.96,.14]} material={wall}/>
  <Text position={[0,2.78,hallEnd-.09]} rotation={[0,Math.PI,0]} fontSize={.14} letterSpacing={.16} color="#8f7648">THE LOUNGE</Text>
  <Text position={[0,2.78,hallEnd+.09]} fontSize={.12} letterSpacing={.16} color="#8f7648">LOUNGE · COFFEE</Text>
  {/* Back wall: a full-height window onto the skyline. */}
  <Block position={[0,.45,loungeEnd]} size={[2*X,.9,.17]} material={wall}/><Block position={[0,3.15,loungeEnd]} size={[2*X,.7,.17]} material={wall}/>
  <Glass position={[0,1.85,loungeEnd]} size={[2*X,1.9,.04]}/>
  {[-4,-2,0,2,4].map(x=><Block key={x} position={[x*1.3,1.85,loungeEnd]} size={[.07,1.9,.1]} color="#303c3e" metalness={.7}/>)}
  <Suspense fallback={null}><ViewPlane name={view} arc={1} position={[0,1.7,loungeEnd-6]} rotation={0} width={2*X+8} intensity={viewIntensity}/></Suspense>
  <ServicesBoard position={[5.28,1.75,hallEnd-4.5]} services={services} onOpen={onService}/>
  <group position={[5.3,1.3,hallEnd-2.45]} rotation={[0,-Math.PI/2,0]} userData={{action:'lift'}}>
   <Block position={[0,0,-.02]} size={[.34,.56,.04]} color="#2a2724" metalness={.6} action="lift"/>
   <Text position={[0,.18,.01]} fontSize={.05} letterSpacing={.12} color="#d9c08a">FLOORS</Text>
   {[.05,-.1].map((y,index)=><mesh key={y} position={[0,y,.01]} userData={{action:'lift'}}><circleGeometry args={[.05,20]}/><meshStandardMaterial color="#d9c08a" emissive="#d9c08a" emissiveIntensity={.35} metalness={.7}/></mesh>)}
   <Text position={[0,.05,.02]} fontSize={.05} color="#2a2724">▲</Text><Text position={[0,-.1,.02]} fontSize={.05} color="#2a2724">▼</Text>
  </group>
  <Hoop position={[-4.9,0,loungeEnd+1.4]} score={hoop} onShoot={onHoop}/>
  <Darts position={[5.26,1.73,loungeEnd+.95]} game={darts} onThrow={onDarts}/>
  <Suspense fallback={null}>{[hallEnd-.95,hallEnd-4.05].map(z=><Model key={z} name="bar_chair_round_01" position={[-3.95,0,z]} center/>)}</Suspense>
  {/* Coffee bar along the left wall. */}
  <group position={[-4.75,0,hallEnd-2.5]} userData={{action:'coffee'}} onClick={event=>{event.stopPropagation();onCoffee()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
   <Block position={[0,.5,0]} size={[.7,1,3.4]} color="#3b2f28" roughness={.5} action="coffee"/>
   <Block position={[0,1.03,0]} size={[.78,.06,3.5]} color="#d9d2c4" roughness={.25}/>
   {/* Espresso machine: brushed steel body, dark top, group head with portafilter, drip tray and a cup warming. */}
   <group position={[.05,1.06,-1]} rotation={[0,Math.PI/2,0]}>
    <RoundedBox args={[.52,.36,.36]} radius={.03} smoothness={3} position={[0,.2,-.02]} userData={{action:'coffee'}}><meshStandardMaterial color="#c9ccce" metalness={.85} roughness={.28}/></RoundedBox>
    <Block position={[0,.39,-.02]} size={[.54,.03,.38]} color="#1c1f21" metalness={.5} roughness={.4} action="coffee"/>
    <mesh position={[-.1,.13,.17]} rotation={[Math.PI/2,0,0]}><cylinderGeometry args={[.045,.045,.05,20]}/><meshStandardMaterial color="#9da1a3" metalness={.9} roughness={.2}/></mesh>
    <Block position={[-.1,.1,.24]} size={[.03,.02,.14]} color="#1c1f21"/>
    <Block position={[0,.012,.12]} size={[.44,.02,.14]} color="#2a2d2f" metalness={.7} roughness={.35}/>
    <mesh position={[-.1,.06,.13]}><cylinderGeometry args={[.035,.028,.07,16]}/><meshStandardMaterial color="#f3efe6" roughness={.3}/></mesh>
    <mesh position={[.15,.26,.165]}><circleGeometry args={[.035,20]}/><meshStandardMaterial color="#e8e2d4" roughness={.3}/></mesh>
    <mesh position={[.15,.26,.167]} rotation={[0,0,.6]}><planeGeometry args={[.004,.03]}/><meshBasicMaterial color="#c4553f"/></mesh>
    {[-.03,.05].map(x=><mesh key={x} position={[.13+x*1.3,.12,.165]}><circleGeometry args={[.012,12]}/><meshStandardMaterial color="#6fd18b" emissive="#6fd18b" emissiveIntensity={1}/></mesh>)}
   </group>
   {[-.2,.2,.6].map(z=><mesh key={z} position={[.1,1.1,z]} castShadow><cylinderGeometry args={[.04,.032,.1,14]}/><meshStandardMaterial color="#f3efe6" roughness={.35}/></mesh>)}
   <Model name="ceramic_vase_03" position={[0,1.06,1.3]} scale={.9}/>
   <Text position={[.45,1.75,0]} rotation={[0,Math.PI/2,0]} fontSize={.16} color="#8f7648">COFFEE</Text>
  </group>
  {/* High table for standing chats. */}
  <group position={[-1.2,0,hallEnd-4.3]}>
   <mesh position={[0,.54,0]}><cylinderGeometry args={[.05,.05,1.08,12]}/><meshStandardMaterial color="#232a2c" metalness={.7}/></mesh>
   <mesh position={[0,1.09,0]} castShadow receiveShadow><cylinderGeometry args={[.42,.42,.04,28]}/><meshStandardMaterial color="#6d4a35" roughness={.4}/></mesh>
   <mesh position={[0,.02,0]}><cylinderGeometry args={[.28,.28,.04,20]}/><meshStandardMaterial color="#232a2c" metalness={.7}/></mesh>
  </group>
  {/* Sofa facing the window, with a coffee table and rug. */}
  <mesh position={[2.1,.006,loungeEnd+2.4]} rotation={[-Math.PI/2,0,0]} receiveShadow><planeGeometry args={[3.6,2.6]}/><meshStandardMaterial color="#7b6a55" roughness={.98}/></mesh>
  <Model name="sofa_02" position={[2.1,0,loungeEnd+1.55]} rotation={[0,Math.PI,0]} scale={1.25} center/>
  <Model name="modern_coffee_table_01" position={[2.1,0,loungeEnd+2.9]} scale={1} center/>
  <Model name="mid_century_lounge_chair" position={[4.2,0,loungeEnd+3.4]} rotation={[0,-Math.PI/2+.5,0]} scale={.95} center/>
  {[[-1.2,hallEnd-4.3],[2.1,loungeEnd+2.8]].map(([x,z])=><Model key={x} name="modern_ceiling_lamp_01" position={[x,2.5,z]} scale={.9}/>)}
  <mesh position={[-1.2,.006,hallEnd-4.3]} rotation={[-Math.PI/2,0,0]} receiveShadow><circleGeometry args={[1.5,40]}/><meshStandardMaterial color="#56615c" roughness={.98}/></mesh>
  <Model name="potted_plant_04" position={[4.7,0,loungeEnd+.6]}/><Model name="potted_plant_02" position={[-4.7,0,loungeEnd+.6]}/>
  <Model name="planter_box_01" position={[4.6,0,hallEnd-.6]} scale={.8}/>
  <Text position={[-4.9,2.6,mid]} rotation={[0,Math.PI/2,0]} fontSize={.08} color="#6d6a62">{name}</Text>
 </group>;
}
const plural=(count:number,word:string)=>`${count} ${word}${count===1?'':'s'}`;
const hashOf=(text:string)=>{let hash=2166136261;for(const char of text){hash^=char.charCodeAt(0);hash=Math.imul(hash,16777619)}return hash>>>0};
function Fixture({position}:{position:[number,number,number]}){
 return <group position={position}>
  <mesh position={[0,-.01,0]}><boxGeometry args={[1.25,.04,.2]}/><meshStandardMaterial color="#2a2d2c" metalness={.6} roughness={.4}/></mesh>
  <mesh position={[0,-.035,0]} rotation={[Math.PI/2,0,0]}><planeGeometry args={[1.15,.12]}/><meshBasicMaterial color="#fff6e6" side={THREE.DoubleSide} toneMapped={false}/></mesh>
 </group>;
}
function LightPool({fixtures,color,intensity}:{fixtures:THREE.Vector3[];color:string;intensity:number}){
 const lights=useRef<(THREE.PointLight|null)[]>([]);const sun=useRef<THREE.DirectionalLight>(null);const last=useRef(-1);
 const {camera}=useThree();
 useFrame(({clock})=>{
  if(clock.elapsedTime-last.current<.35)return;last.current=clock.elapsedTime;
  const nearest=[...fixtures].sort((a,b)=>a.distanceToSquared(camera.position)-b.distanceToSquared(camera.position));
  lights.current.forEach((light,index)=>{if(!light)return;const fixture=nearest[index];if(fixture){light.position.set(fixture.x,fixture.y-.75,fixture.z);light.intensity=intensity}else light.intensity=0});
  if(sun.current){const x=Math.round(camera.position.x/4)*4,z=Math.round(camera.position.z/4)*4;sun.current.position.set(x-7,11,z+5);sun.current.target.position.set(x,0,z);sun.current.target.updateMatrixWorld()}
 });
 return <>{Array.from({length:6},(_,index)=><pointLight key={index} ref={light=>{lights.current[index]=light}} intensity={0} distance={9} decay={1.6} color={color}/>)}
  <directionalLight ref={sun} position={[-7,11,5]} intensity={1.65} color="#fff2dc" castShadow shadow-mapSize={[2048,2048]} shadow-bias={-.0005} shadow-camera-left={-15} shadow-camera-right={15} shadow-camera-top={15} shadow-camera-bottom={-15}/></>;
}
function Glass({position,size,marked=false}:{position:[number,number,number];size:[number,number,number];marked?:boolean}){
 const along=size[0]>size[2]?0:2;const bandSize:[number,number,number]=along===0?[size[0],.1,size[2]+.004]:[size[0]+.004,.1,size[2]];
 return <group position={position}>
  <mesh raycast={()=>{}}><boxGeometry args={size}/><meshPhysicalMaterial color="#c3d2cf" transparent opacity={marked?.2:.12} roughness={.05} metalness={.15} depthWrite={false}/></mesh>
  {marked&&<><mesh position={[0,1.08-position[1],0]} raycast={()=>{}}><boxGeometry args={bandSize}/><meshStandardMaterial color="#f4f6f3" transparent opacity={.55} roughness={.9} depthWrite={false}/></mesh>
   <mesh position={[0,1.5-position[1],0]} raycast={()=>{}}><boxGeometry args={[bandSize[0],.025,bandSize[2]]}/><meshStandardMaterial color="#f4f6f3" transparent opacity={.5} roughness={.9} depthWrite={false}/></mesh></>}
 </group>;
}
function FramedPanel({position,rotation=[0,0,0],width,height,children,action,onOpen}:{position:[number,number,number];rotation?:[number,number,number];width:number;height:number;children:ReactNode;action:string;onOpen:()=>void}){
 return <group position={position} rotation={rotation} userData={{action}} onClick={event=>{event.stopPropagation();onOpen()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
  <RoundedBox args={[width+.16,height+.16,.09]} radius={.055} smoothness={4} position={[0,0,-.065]} castShadow userData={{action}}><meshStandardMaterial color="#181f22" metalness={.54} roughness={.28}/></RoundedBox>
  <Block position={[0,0,0]} size={[width,height,.014]} color="#0c181b" roughness={.24} action={action}/>
  {children}
 </group>;
}
function TerminalScreen({world,pane,active}:{world:string;pane:Pane;active:boolean}){
 const [texture]=useState(()=>{const canvas=document.createElement('canvas');canvas.width=900;canvas.height=500;return new THREE.CanvasTexture(canvas)});
 useEffect(()=>{
  const canvas=texture.image as HTMLCanvasElement;const context=canvas.getContext('2d');if(!context)return;
  const fill=(label:string)=>{context.fillStyle='#101a1c';context.fillRect(0,0,900,500);context.fillStyle='#9ebfb5';context.font='26px Menlo, monospace';context.fillText(label,28,52);texture.needsUpdate=true};
  if(!active){fill('Preview paused · click to enter');return}
  const host=document.createElement('div');host.style.cssText='position:fixed;left:-10000px;width:900px;height:500px;pointer-events:none';document.body.appendChild(host);
  const terminal=new XTerm({cols:110,rows:30,allowProposedApi:false});terminal.open(host);
  let disposed=false;let queued=false;
  // Draw the most recent 18 lines at a readable size rather than a full 110-column page.
  const draw=()=>{queued=false;if(disposed)return;context.fillStyle='#101a1c';context.fillRect(0,0,900,500);context.fillStyle='#c4dbd1';context.font='21px Menlo, monospace';const buffer=terminal.buffer.active;const bottom=buffer.baseY+buffer.cursorY;const first=Math.max(0,bottom-17);for(let row=0;row<18;row++)context.fillText((buffer.getLine(first+row)?.translateToString(true)||'').slice(0,70),20,34+row*26);texture.needsUpdate=true};
  const schedule=()=>{if(!queued){queued=true;requestAnimationFrame(draw)}};
  draw();const socket=terminalSocket(world,pane.terminal_id);
  socket.onmessage=event=>{try{const frame=JSON.parse(event.data);if(frame.type==='terminal.frame'){terminal.resize(frame.width,frame.height);terminal.write(decodeFrame(frame.bytes),schedule)}else if(frame.type==='terminal.closed'||frame.type==='bridge.error')fill('Stream ended · click to reconnect')}catch{fill('Preview unavailable · click to enter')}};
  socket.onerror=()=>fill('Preview unavailable · click to enter');socket.onclose=()=>{if(!disposed)fill('Stream ended · click to enter')};
  return()=>{disposed=true;socket.close();terminal.dispose();host.remove()};
 },[world,pane.terminal_id,active,texture]);
 useEffect(()=>()=>texture.dispose(),[texture]);
 return <mesh position={[0,-.03,.057]}><planeGeometry args={[.95,.46]}/><meshBasicMaterial map={texture} toneMapped={false}/></mesh>;
}
function DeskMonitor({position,title,tone,action,children,onOpen}:{position:[number,number,number];title:string;tone:string;action:string;children:ReactNode;onOpen:()=>void}){
 return <group position={position} userData={{action}} onClick={event=>{event.stopPropagation();onOpen()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
  <group rotation={[-.06,0,0]}>
   <RoundedBox args={[.99,.575,.02]} radius={.008} smoothness={3} castShadow userData={{action}}><meshStandardMaterial color="#141719" metalness={.6} roughness={.35}/></RoundedBox>
   <mesh position={[0,0,.0105]} userData={{action}}><planeGeometry args={[.972,.547]}/><meshStandardMaterial color="#0a1113" roughness={.12} metalness={.2}/></mesh>
   <RoundedBox args={[.36,.22,.04]} radius={.012} smoothness={3} position={[0,-.02,-.028]}><meshStandardMaterial color="#1b1e20" metalness={.5} roughness={.4}/></RoundedBox>
   <group position={[0,0,-.045]}>
    <Text position={[-.44,.235,.057]} anchorX="left" fontSize={.042} color={tone}>{title}</Text>
    {children}
   </group>
  </group>
  <mesh position={[0,-.25,-.07]} castShadow><boxGeometry args={[.05,.42,.02]}/><meshStandardMaterial color="#8d9296" metalness={.9} roughness={.25}/></mesh>
  <mesh position={[0,-.46,-.02]} scale={[1,1,.6]} castShadow receiveShadow><cylinderGeometry args={[.16,.17,.012,40]}/><meshStandardMaterial color="#8d9296" metalness={.9} roughness={.25}/></mesh>
 </group>;
}
function WorkDesk({world,room,pane,index,task,lead,stale,previewActive,onEnter,onGlance}:{world:string;room:RoomLayout;pane:Pane;index:number;task:string|null;lead:boolean;stale:boolean;previewActive:boolean;onEnter:()=>void;onGlance:()=>void}){
 const tone=stale?statusColor.unknown:statusColor[pane.agent_status]||statusColor.unknown;
 return <group position={[room.centerX,0,deskZ(room,index)]} rotation={[0,deskAngle(room),0]}>
  <RoundedBox args={[2.15,.095,.86]} radius={.035} smoothness={4} position={[0,.76,0]} castShadow receiveShadow><meshStandardMaterial color="#5e3e2d" roughness={.36}/></RoundedBox>
  {[[-.88,-.28],[.88,-.28],[-.88,.28],[.88,.28]].map(([x,z])=><Block key={`${x}:${z}`} position={[x,.38,z]} size={[.065,.72,.07]} color="#232a2c" metalness={.7}/>)}
  <DeskMonitor position={[-.56,1.23,-.16]} title={pane.agent?(pane.name&&pane.name!==pane.agent?`${pane.name.toUpperCase()} · ${pane.agent.toUpperCase()}`:pane.agent.toUpperCase()):'SHELL'} tone={tone} action={`status:${pane.pane_id}`} onOpen={onGlance}>
   {stale&&<Text position={[0,.2,.057]} fontSize={.042} color="#e8a17d">HERDR DISCONNECTED · LAST SEEN</Text>}
   {pane.agent?<><Text position={[0,.1,.057]} fontSize={pane.agent_status.length>7?.085:.11} color={tone}>{statusWords[pane.agent_status]||pane.agent_status.toUpperCase()}</Text>
   <Text position={[0,-.1,.057]} fontSize={.05} maxWidth={.84} textAlign="center" color="#c6d8cf">{task?task.slice(0,60):'No assigned task card'}</Text></>:<><Text position={[0,.1,.057]} fontSize={.1} color="#b7d3c4">TOOL STATION</Text>
   <Text position={[0,-.1,.057]} fontSize={.05} maxWidth={.84} textAlign="center" color="#c6d8cf">No agent here · click the right screen to use it</Text></>}
  </DeskMonitor>
  <DeskMonitor position={[.56,1.23,-.16]} title="LIVE HERDR PANE" tone="#b7d3c4" action={`terminal:${pane.pane_id}`} onOpen={onEnter}><TerminalScreen world={world} pane={pane} active={previewActive}/></DeskMonitor>
  <mesh position={[0,.815,.23]} rotation={[-Math.PI/2,0,0]} receiveShadow><planeGeometry args={[.46,.15]}/><meshStandardMaterial color="#2b3132" roughness={.55}/></mesh>
  <mesh position={[.95,.79,0]} castShadow><sphereGeometry args={[.035,12,8]}/><meshStandardMaterial color={tone} emissive={tone} emissiveIntensity={.9}/></mesh>
  <Model name={index%2?'office_notepads':'stationery_supplies'} position={[-.82,.81,.18]} scale={index%2?.35:.78}/>
  {pane.agent?<Model name="modern_arm_chair_01" position={[0,0,.8]} rotation={[0,Math.PI,0]} scale={.95} center/>:<group position={[.95,0,-.1]}><Block position={[0,.36,0]} size={[.42,.72,.5]} color="#1b1f21" metalness={.4} roughness={.5}/>{[.15,.3,.45,.6].map(y=><Block key={y} position={[0,y,.252]} size={[.36,.05,.005]} color="#2b3134"/>)}<mesh position={[.14,.62,.254]}><sphereGeometry args={[.012,8,6]}/><meshBasicMaterial color="#7fe3a0"/></mesh></group>}
  <group position={[0,.83,.42]} rotation={[-.35,0,0]}><Block position={[0,0,0]} size={[.62,.1,.012]} color={lead?brass:'#2a2b28'} metalness={lead?.6:.2}/><Text position={[0,0,.008]} fontSize={.042} maxWidth={.6} color={lead?'#241c10':'#d8ccb2'}>{(lead?'POINT PERSON · ':pane.agent?'':'TOOL · ')+(pane.label||pane.agent||pane.pane_id)}</Text></group>
 </group>;
}
// Hides heavy set dressing when the camera is far away; walls, desks and screens stay visible.
function Near({center,radius,children}:{center:[number,number];radius:number;children:ReactNode}){
 const group=useRef<THREE.Group>(null);const {camera}=useThree();
 useFrame(()=>{if(group.current)group.current.visible=Math.hypot(camera.position.x-center[0],camera.position.z-center[1])<radius});
 return <group ref={group}>{children}</group>;
}
function OuterWall({room,wall}:{room:RoomLayout;wall:THREE.Material}){
 const x=room.side*OUTER_X;const {centerZ:z,depth}=room;
 return <group>
  <Block position={[x,.45,z]} size={[.17,.9,depth]} material={wall}/><Block position={[x,3.15,z]} size={[.17,.7,depth]} material={wall}/>
  <Glass position={[x,1.85,z]} size={[.04,1.9,depth]}/>
  <Block position={[x-room.side*.02,2.79,z]} size={[.14,.05,depth]} color="#303c3e" metalness={.7}/>
  {Array.from({length:Math.floor(depth/1.9)+1},(_,index)=>{const offset=-depth/2+index*(depth/Math.floor(depth/1.9));return <Block key={index} position={[x,1.85,z+offset]} size={[.1,1.9,.07]} color="#303c3e" metalness={.7}/>})}
  <Block position={[x-room.side*.08,.92,z]} size={[.2,.05,depth]} color="#cfc8b8" roughness={.4}/>
 </group>;
}
function Department({style,view,viewIntensity,room,world,taskLinks,attention,history,onAttention,live,previewActive,stale,lush,onDesk,onWorkspace,onTeamUpdate,onHandWork,onStyle,onWorklog,wall,floor,ceiling}:{onHandWork?:(workspace:string)=>void;style?:{rug:string;decor:string[]};view:string;viewIntensity:number;room:RoomLayout;attention:Attention[];history:Attention[];onAttention:(item:Attention)=>void;onStyle?:()=>void;onWorklog?:()=>void;onTeamUpdate?:OfficeProps['onTeamUpdate'];world:string;taskLinks:OfficeProps['taskLinks'];live:Set<string>;previewActive:boolean;stale:boolean;lush:boolean;onDesk:(pane:Pane,index:number,kind:'status'|'terminal')=>void;onWorkspace:(id:string)=>void;wall:THREE.Material;floor:THREE.Material;ceiling:string}){
 const {centerX:x,centerZ:z,side,workspace,deskPanes,panes,depth}=room;
 const inner=side*INNER_X;const panel=depth/2-.94;const facing=side===-1?Math.PI/2:-Math.PI/2;
 const linked=(pane:Pane)=>taskLinks.find(task=>task.pane===pane.pane_id)?.title||null;
 const roomAction=`room:${workspace.workspace_id}`;
 const leadPane=panes.find(pane=>pane.pane_id===room.lead&&pane.agent);
 const terminals=new Set(panes.map(pane=>pane.terminal_id));
 const reviews=attention.filter(item=>item.state!=='resolved'&&terminals.has(item.terminal)&&(item.kind==='review'||item.kind==='done'));
 const recent=[...attention,...history].filter(item=>terminals.has(item.terminal)&&(item.summary||item.kind!=='done')).sort((a,b)=>b.created-a.created).filter((item,index,list)=>list.findIndex(other=>other.id===item.id)===index);
 const building=taskLinks.some(task=>panes.some(pane=>pane.pane_id===task.pane));
 const phase=reviews.length?{label:`IN REVIEW · ${reviews.length} to check`,tone:'#d9b36a'}:building?{label:'BUILDING · board cards in progress',tone:'#8bd5a8'}:panes.some(pane=>pane.agent_status==='working')?{label:'WORKING',tone:'#a8c6d1'}:{label:'QUIET',tone:'#9aa6a2'};
 return <group>
  <Block position={[x,-.09,z]} size={[6.2,.18,depth]} material={floor}/><Block position={[x,3.47,z]} size={[6.2,.16,depth]} color={ceiling}/>
  <OuterWall room={room} wall={wall}/>
  {onHandWork&&!stale&&<group position={[side*1.3,0,z+1.45]} rotation={[0,side===-1?Math.PI/2:-Math.PI/2,0]} userData={{action:`inbox:${workspace.workspace_id}`}} onClick={event=>{event.stopPropagation();onHandWork(workspace.workspace_id)}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
   <mesh position={[0,.5,0]}><cylinderGeometry args={[.03,.03,1,10]}/><meshStandardMaterial color="#2a2d2c" metalness={.7}/></mesh><mesh position={[0,.02,0]}><cylinderGeometry args={[.2,.2,.04,20]}/><meshStandardMaterial color="#2a2d2c" metalness={.7}/></mesh>
   <Block position={[0,1.02,0]} size={[.52,.05,.38]} color="#b8894e" roughness={.5} action={`inbox:${workspace.workspace_id}`}/>
   {[-.24,.24].map(x=><Block key={x} position={[x,1.08,0]} size={[.03,.1,.38]} color="#9a6f3c" action={`inbox:${workspace.workspace_id}`}/>)}
   <Block position={[0,1.07,.02]} size={[.3,.012,.24]} color="#f4efe4" action={`inbox:${workspace.workspace_id}`}/>
   <Text position={[0,1.28,0]} fontSize={.06} letterSpacing={.1} color="#e8c893">INBOX</Text><Text position={[0,1.2,0]} fontSize={.035} color="#c9d4ce">hand work to this team</Text>
  </group>}
  <Suspense fallback={null}><ViewCard name={view} room={room} intensity={viewIntensity}/></Suspense>
  <mesh position={[x+side*.3,.006,z]} rotation={[-Math.PI/2,0,0]} receiveShadow><planeGeometry args={[4.4,depth-1.2]}/><meshStandardMaterial color={(style&&rugColors[style.rug])||['#4d5552','#5b5047','#46505a','#55503f'][room.index%4]} roughness={.98}/></mesh>
  {style&&style.decor.length>0&&<Near center={[x,z]} radius={24}><RoomDecor room={room} decor={style.decor}/></Near>}
  <Block position={[x,1.75,z-depth/2+.07]} size={[6.2,3.5,.14]} material={wall}/><Block position={[x,1.75,z+depth/2-.07]} size={[6.2,3.5,.14]} material={wall}/>
  {[-1,1].map(sign=><group key={sign}><Glass position={[inner,1.67,z+sign*(.94+panel/2)]} size={[.045,3.12,panel]} marked/></group>)}
  <Block position={[inner,3.37,z]} size={[.09,.21,depth]} color="#9c8a6a" metalness={.45}/><Block position={[inner,.09,z]} size={[.09,.16,depth]} color="#9c8a6a" metalness={.45}/>
  <Block position={[inner,1.73,z-.94]} size={[.08,3.3,.055]} color="#8c7b60" metalness={.48}/><Block position={[inner,1.73,z+.94]} size={[.08,3.3,.055]} color="#8c7b60" metalness={.48}/>
  <group position={[inner-side*.09,2.72,z]} rotation={[0,facing,0]} userData={{action:roomAction}} onClick={event=>{event.stopPropagation();onWorkspace(workspace.workspace_id)}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
   <Block position={[0,0,-.02]} size={[1.75,.46,.03]} color="#22292a" metalness={.3} action={roomAction}/>
   <Text position={[0,.06,.005]} fontSize={.14} maxWidth={1.6} color="#e9dfc6">{(workspace.label||'Department').slice(0,26)}</Text>
   <Text position={[0,-.12,.005]} fontSize={.06} maxWidth={1.6} color="#a9c1b5">{`${deskPanes.length} desk${deskPanes.length===1?'':'s'} · open department ↗`}</Text>
   <Block position={[0,-.33,-.02]} size={[1.75,.14,.03]} color="#1a1f1f"/><Text position={[0,-.33,.005]} fontSize={.055} color={phase.tone}>{phase.label}</Text>
  </group>
  <group position={[x,1.85,z-depth/2+.16]}>
   <Block position={[0,0,0]} size={[3.4,1.3,.04]} color="#f1efe8" roughness={.3}/>
   <Block position={[0,-.68,.05]} size={[3.4,.04,.1]} color="#9aa1a1" metalness={.5}/>
   <Text position={[-1.58,.47,.03]} anchorX="left" fontSize={.085} color="#8a6a3c">{room.role==='architect'?'OFFICE ARCHITECT · GOAL':room.role==='worklog'?'WORKLOG SPECIALIST · GOAL':'GOAL'}</Text>
   <Text position={[-1.58,.3,.03]} anchorX="left" anchorY="top" fontSize={.105} maxWidth={1.55} lineHeight={1.25} color="#2b3534">{(room.goal||'No goal written yet. Open the department to set one.').slice(0,120)}</Text>
   <Text position={[-1.58,-.5,.03]} anchorX="left" fontSize={.06} maxWidth={1.55} color="#5d6b66">{team(room)}</Text>
   <Block position={[.08,-.02,.025]} size={[.012,1.12,.01]} color="#c9c4b6"/>
   <WorkNotes items={recent} onOpen={onAttention}/>
   {leadPane&&onTeamUpdate&&<group position={[1.05,-.42,.08]} userData={{action:`bell:${workspace.workspace_id}`}} onClick={event=>{event.stopPropagation();onTeamUpdate(workspace.workspace_id,leadPane)}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
    <mesh position={[0,.06,0]} castShadow userData={{action:`bell:${workspace.workspace_id}`}}><sphereGeometry args={[.07,20,12,0,Math.PI*2,0,Math.PI/2]}/><meshStandardMaterial color="#c8a15a" metalness={.85} roughness={.25} side={THREE.DoubleSide}/></mesh>
    <mesh position={[0,.14,0]}><sphereGeometry args={[.015,10,8]}/><meshStandardMaterial color="#c8a15a" metalness={.85} roughness={.25}/></mesh>
    <mesh position={[0,.055,0]}><cylinderGeometry args={[.09,.09,.012,24]}/><meshStandardMaterial color="#3b2f25" roughness={.6}/></mesh>
    <Text position={[0,-.06,0]} fontSize={.04} color="#6b5733">TEAM UPDATE</Text>
   </group>}
  </group>
  {deskPanes.map((pane,index)=><WorkDesk key={pane.terminal_id} world={world} room={room} pane={pane} index={index} task={linked(pane)} lead={room.lead===pane.pane_id} stale={stale} previewActive={previewActive&&live.has(pane.terminal_id)} onEnter={()=>onDesk(pane,index,'terminal')} onGlance={()=>onDesk(pane,index,'status')}/>)}
  {panes.length>deskPanes.length&&<Text position={[x,2.9,z+depth/2-.16]} rotation={[0,Math.PI,0]} fontSize={.15} color="#384947" userData={{action:roomAction}} onClick={event=>{event.stopPropagation();onWorkspace(workspace.workspace_id)}}>+ {panes.length-deskPanes.length} more panes in department view</Text>}
  {!panes.length&&<Text position={[x,1.4,z]} rotation={[0,facing,0]} fontSize={.18} color="#75887e">Room ready for work</Text>}
  {room.role==='worklog'&&onWorklog&&<group position={[side*6.2,0,z-depth/2+1.6]} rotation={[0,side===-1?Math.PI/2:-Math.PI/2,0]} userData={{action:'worklog'}} onClick={event=>{event.stopPropagation();onWorklog()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
   <mesh position={[0,.74,0]} castShadow userData={{action:'worklog'}}><boxGeometry args={[1.2,.05,.7]}/><meshStandardMaterial color="#3b3430" roughness={.5}/></mesh>
   <mesh position={[0,.37,0]}><boxGeometry args={[.08,.72,.08]}/><meshStandardMaterial color="#303030" metalness={.6}/></mesh>
   <mesh position={[-.3,.95,-.05]} castShadow><cylinderGeometry args={[.05,.06,.34,16]}/><meshStandardMaterial color="#1d1f22" metalness={.7} roughness={.3}/></mesh>
   <mesh position={[-.3,1.14,-.05]}><sphereGeometry args={[.07,16,12]}/><meshStandardMaterial color="#6d7378" metalness={.8} roughness={.35}/></mesh>
   <mesh position={[.2,.78,0]} rotation={[-Math.PI/2,0,0]}><planeGeometry args={[.5,.34]}/><meshStandardMaterial color="#f0ebe0"/></mesh>
   <Text position={[.2,.785,0]} rotation={[-Math.PI/2,0,0]} fontSize={.035} maxWidth={.46} color="#3a3128">WORKLOG · recordings into reviewed actionables</Text>
  </group>}
  {room.role==='architect'&&onStyle&&<group position={[side*6.2,0,z-depth/2+1.6]} rotation={[0,side===-1?Math.PI/2:-Math.PI/2,0]} userData={{action:'style'}} onClick={event=>{event.stopPropagation();onStyle()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
   <mesh position={[0,.95,0]} rotation={[-.45,0,0]} castShadow userData={{action:'style'}}><boxGeometry args={[1.3,.04,.9]}/><meshStandardMaterial color="#d8d2c2" roughness={.6}/></mesh>
   <mesh position={[0,.975,.01]} rotation={[-.45-Math.PI/2,0,0]}><planeGeometry args={[1.15,.75]}/><meshStandardMaterial color="#2c4a6b" roughness={.8}/></mesh>
   <Text position={[0,1.0,.02]} rotation={[-.45-Math.PI/2+Math.PI,Math.PI,0]} fontSize={.06} color="#dbe7f2">DRAFTING DESK · World style</Text>
   <mesh position={[0,.45,-.2]}><boxGeometry args={[.08,.9,.08]}/><meshStandardMaterial color="#303030" metalness={.6}/></mesh>
  </group>}
  {reviews.length>0&&<group position={[side*2.35,0,z-depth/2+1.05]}>
   <mesh position={[0,.72,0]} castShadow receiveShadow><boxGeometry args={[.9,.05,1.3]}/><meshStandardMaterial color="#5e3e2d" roughness={.4}/></mesh>
   <mesh position={[0,.36,0]}><boxGeometry args={[.06,.7,.06]}/><meshStandardMaterial color="#2a2d2c" metalness={.6}/></mesh>
   {reviews.slice(0,4).map((item,index)=><group key={item.id} position={[0,.75+index*.012,-.4+index*.27]} rotation={[-Math.PI/2,0,(index-1.5)*.08]}><Block position={[0,0,0]} size={[.34,.24,.01]} color={index%2?'#e7f3f8':'#f5ecc1'}/><Text position={[0,0,.008]} fontSize={.028} maxWidth={.3} color="#333">{item.title.slice(0,40)}</Text></group>)}
  </group>}
  {!style?.decor.length&&<Near center={[x,z]} radius={depth/2+14}>
  <Model name="drawer_cabinet" position={[side*6.9,0,z+depth/2-.55]} rotation={[0,Math.PI,0]} scale={.8}/>
  <Model name="potted_plant_02" position={[side*7.2,0,z-depth/2+.6]} scale={1.3}/>
  {lush&&<><Model name="potted_plant_02" position={[side*2.2,0,z-depth/2+.55]} scale={1.2}/><Model name="planter_box_01" position={[side*7.3,0,z]} rotation={[0,Math.PI/2,0]}/></>}
  <Model name="book_encyclopedia_set_01" position={[side*6.9-.25,1.505,z+depth/2-.6]} rotation={[0,Math.PI,0]} scale={.9}/>
  </Near>}
 </group>;
}
function team(room:RoomLayout){
 const agents=room.panes.filter(pane=>pane.agent);
 const lead=room.panes.find(pane=>pane.pane_id===room.lead);
 if(lead)return `Point person: ${lead.label||lead.agent||lead.pane_id} · owner-designated, not an observed hierarchy`;
 if(agents.length===1)return 'Solo agent';
 if(agents.length>1)return `${agents.length} independent agents · no lead designated`;
 return 'No agents observed';
}
function ProjectWall({z,groups,tasks,archived,onTopic,onBoard,onArchive}:{z:number;groups:OfficeProps['boardGroups'];tasks:OfficeProps['boardTasks'];archived:number;onTopic:(id:string)=>void;onBoard:()=>void;onArchive:()=>void}){
 const shown=groups.slice(0,3);
 return <group>
  <group position={[0,1.72,z+.09]}>
   <Block position={[0,0,0]} size={[3.1,1.5,.05]} color="#a8845c" roughness={.9} action="board"/>
   <Text position={[-1.45,.62,.04]} anchorX="left" fontSize={.075} color="#2d2418">PROJECT WALL · MARKDOWN TOPICS</Text>
   {shown.map((group,index)=>{const x=-1+index*1;const cards=tasks.filter(task=>task.group===group.id).slice(0,3);const action=`topic:${group.id}`;
    return <group key={group.id} position={[x,0,.04]} userData={{action}} onClick={event=>{event.stopPropagation();onTopic(group.id)}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
     <Block position={[0,.02,0]} size={[.92,1.2,.012]} color="#c49d6e" roughness={.95} action={action}/>
     <Text position={[0,.47,.012]} fontSize={.07} maxWidth={.85} color="#2a2117">{group.name.toUpperCase().slice(0,20)}</Text>
     {cards.map((task,row)=><group key={task.id} position={[0,.22-row*.3,.012]} rotation={[0,0,(row-1)*.04]}><Block position={[0,0,0]} size={[.8,.24,.006]} color={['#f5ecc1','#e2efdc','#f2dccd'][row]}/><Text position={[0,0,.005]} fontSize={.042} maxWidth={.72} color="#333">{task.title.slice(0,46)}</Text></group>)}
     {!cards.length&&<Text position={[0,.05,.012]} fontSize={.05} color="#3b3024">No cards</Text>}
    </group>})}
   {!shown.length&&<Text position={[0,0,.04]} fontSize={.09} color="#2d2418" onClick={event=>{event.stopPropagation();onBoard()}}>No topics yet · open the board</Text>}
   {groups.length>3&&<Text position={[1.45,-.66,.04]} anchorX="right" fontSize={.05} color="#2d2418">+ {groups.length-3} more topics on the board</Text>}
  </group>
  <group position={[-1.6,0,z+1.2]} rotation={[0,Math.PI/2,0]} userData={{action:'archive'}} onClick={event=>{event.stopPropagation();onArchive()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
   <Block position={[0,1.2,-.02]} size={[1.62,2.5,.08]} color="#3a332b" metalness={.55} roughness={.4} action="archive"/>
   {[-.3,.3].map(x=><Block key={x} position={[x,1.09,.03]} size={[.59,2.16,.03]} color="#b9bdc0" metalness={.92} roughness={.22} action="archive"/>)}
   <Block position={[0,1.09,.047]} size={[.01,2.16,.01]} color="#4a4d50" metalness={.8}/>
   <Block position={[0,2.34,.04]} size={[1.3,.22,.03]} color="#15191a"/>
   <Text position={[-.3,2.34,.058]} fontSize={.07} color="#e8c890">ARCHIVE</Text>
   <Text position={[.38,2.34,.058]} fontSize={.09} color="#ff9f5a">{archived>0?String(archived):'—'}</Text>
   <group position={[.98,1.15,.02]}><Block position={[0,0,0]} size={[.14,.3,.02]} color="#8f8a82" metalness={.85} roughness={.3} action="archive"/><mesh position={[0,.05,.015]} rotation={[Math.PI/2,0,0]}><cylinderGeometry args={[.028,.028,.01,20]}/><meshStandardMaterial color="#ffd9a0" emissive="#ffb35c" emissiveIntensity={.9}/></mesh><mesh position={[0,-.05,.015]} rotation={[Math.PI/2,0,0]}><cylinderGeometry args={[.028,.028,.01,20]}/><meshStandardMaterial color="#d0d0d0" metalness={.8}/></mesh></group>
   <Text position={[0,-.02,.4]} rotation={[-Math.PI/2,0,0]} fontSize={.05} color="#6d6a62">{`${archived} archived department${archived===1?'':'s'}`}</Text>
  </group>
 </group>;
}
// Polls the in-memory Chrome frame while mirroring is live and the scene is active.
const reticleUv={x:.5,y:.5};
// Inside the desktop app WebKit has no Pointer Lock, so the app grabs and hides the cursor itself.
type TauriInternals={invoke:(command:string,args?:Record<string,unknown>)=>Promise<unknown>};
const tauri=()=>(window as unknown as {__TAURI_INTERNALS__?:TauriInternals}).__TAURI_INTERNALS__;
const nativeLook={on:false};
// A coffee from the lounge bar: a minute of quicker walking.
const coffeeBoost={until:0};
// Actions for objects whose data lives in the scene (dev servers): registered by the scene, found by the crosshair.
const extraActions=new Map<string,Action>();
// Look mode the owner chose: a modal pauses it, closing the modal restores it; only Esc or leaving the window turns it off.
const lookWanted={on:false};
async function setNativeLook(on:boolean){const api=tauri();if(!api)return false;try{await api.invoke('plugin:window|set_cursor_grab',{label:'main',value:on});await api.invoke('plugin:window|set_cursor_visible',{label:'main',value:!on});nativeLook.on=on;if(on)lookWanted.on=true;const canvas=document.querySelector('.fpv-scene canvas') as HTMLElement|null;if(canvas)canvas.style.pointerEvents=on?'none':'';return true}catch{return false}}
function chromeInput(event:Record<string,unknown>){return fetch('/api/chrome/input',{method:'POST',headers:{Authorization:`Bearer ${token()}`,'Content-Type':'application/json'},body:JSON.stringify(event)}).then(response=>response.json()).then(result=>Boolean(result.queued)).catch(()=>false)}
const macKeys:Record<string,number>={a:0,s:1,d:2,f:3,h:4,g:5,z:6,x:7,c:8,v:9,b:11,q:12,w:13,e:14,r:15,y:16,t:17,'1':18,'2':19,'3':20,'4':21,'6':22,'5':23,'=':24,'9':25,'7':26,'-':27,'8':28,'0':29,']':30,o:31,u:32,'[':33,i:34,p:35,l:37,j:38,"'":39,k:40,';':41,'\\':42,',':43,'/':44,n:45,m:46,'.':47};
const specialKeys:Record<string,number>={Enter:36,Backspace:51,Tab:48,Delete:117,ArrowLeft:123,ArrowRight:124,ArrowDown:125,ArrowUp:126,Home:115,End:119,PageUp:116,PageDown:121};
function useChromeFrame(active:boolean){
 const [texture,setTexture]=useState<THREE.Texture|null>(null);
 useEffect(()=>{
  if(!active){setTexture(null);return}
  let disposed=false;let busy=false;let current:THREE.Texture|null=null;
  const tick=async()=>{if(busy||disposed)return;busy=true;try{
   const state=await fetch('/api/chrome',{headers:{Authorization:`Bearer ${token()}`}}).then(response=>response.json());
   if(state.wanted&&state.status==='live'){const response=await fetch('/api/chrome/frame.jpg',{headers:{Authorization:`Bearer ${token()}`},cache:'no-store'});if(response.status===200){const bitmap=await createImageBitmap(await response.blob());if(disposed){bitmap.close();return}const next=new THREE.Texture(bitmap as unknown as HTMLImageElement);next.colorSpace=THREE.SRGBColorSpace;next.flipY=false;next.anisotropy=16;next.generateMipmaps=true;next.minFilter=THREE.LinearMipmapLinearFilter;next.magFilter=THREE.LinearFilter;next.needsUpdate=true;const old=current;current=next;setTexture(next);old?.dispose()}}
   else if(current){current.dispose();current=null;setTexture(null)}
  }catch{}finally{busy=false}};
  tick();const timer=setInterval(tick,170);
  return()=>{disposed=true;clearInterval(timer);current?.dispose()};
 },[active]);
 return texture;
}
function useWallArt(world:string,name:string|null|undefined){
 const [texture,setTexture]=useState<THREE.Texture|null>(null);
 useEffect(()=>{
  let disposed=false;let loaded:THREE.Texture|null=null;setTexture(null);
  if(!name)return;
  fetch(`/api/worlds/${encodeURIComponent(world)}/appearance/assets/${encodeURIComponent(name)}`,{headers:{Authorization:`Bearer ${token()}`},cache:'no-store'})
   .then(response=>{if(!response.ok)throw Error('Wall art unavailable');return response.blob()})
   .then(blob=>{if(disposed)return;const url=URL.createObjectURL(blob);loaded=new THREE.TextureLoader().load(url,next=>{URL.revokeObjectURL(url);if(disposed){next.dispose();return}next.colorSpace=THREE.SRGBColorSpace;setTexture(next)},undefined,()=>URL.revokeObjectURL(url))})
   .catch(()=>{});
  return()=>{disposed=true;loaded?.dispose()};
 },[world,name]);
 return texture;
}
function usePresentationTexture(url:string|null|undefined){
 const [texture,setTexture]=useState<THREE.Texture|null>(null);
 useEffect(()=>{let disposed=false;let loaded:THREE.Texture|null=null;setTexture(null);if(url)loaded=new THREE.TextureLoader().load(url,next=>{if(disposed){next.dispose();return}next.colorSpace=THREE.SRGBColorSpace;setTexture(next)});return()=>{disposed=true;loaded?.dispose()}},[url]);
 return texture;
}
// A scoreboard over the CEO door: what the team finished today, what the owner answered, and today's most productive desk.
// Resolutions the service writes by itself; they are housekeeping, not the owner's answers.
const automaticNotes=new Set(['Pane closed in Herdr','Replaced by a newer update from this desk','The agent is no longer blocked',"Covered by this desk's own report",'Assistant replies stay in its own pane']);
function TodayBoard({attention,history,panes}:{attention:Attention[];history:Attention[];panes:Pane[]}){
 const start=new Date();start.setHours(0,0,0,0);const since=start.getTime();
 const all=[...attention,...history].filter((item,index,list)=>list.findIndex(other=>other.id===item.id)===index);
 const finished=all.filter(item=>item.created>=since&&(item.kind==='done'||item.kind==='review'));
 const answered=all.filter(item=>(item.resolved_at||0)>=since&&(item.resolution||'').trim()&&!automaticNotes.has((item.resolution||'').trim()));
 const waiting=attention.filter(item=>item.state==='pending').length;
 const tally=new Map<string,number>();for(const item of finished)tally.set(item.terminal,(tally.get(item.terminal)||0)+1);
 const best=[...tally.entries()].sort((a,b)=>b[1]-a[1])[0];const bestPane=best?panes.find(pane=>pane.terminal_id===best[0]):null;
 const stat=(x:number,value:number,label:string,color:string)=><group position={[x,0,0]}><Text position={[0,.06,0]} fontSize={.26} color={color}>{String(value)}</Text><Text position={[0,-.17,0]} fontSize={.055} letterSpacing={.12} color="#a9b8b0">{label}</Text></group>;
 return <group position={[0,2.78,.13]}>
  <Block position={[0,0,-.03]} size={[3.3,.84,.05]} color="#172023" metalness={.3} roughness={.5}/>
  <Text position={[-1.52,.3,0]} anchorX="left" fontSize={.06} letterSpacing={.16} color="#d1b98e">{`TODAY · ${start.toLocaleDateString(undefined,{weekday:'long'}).toUpperCase()}`}</Text>
  {stat(-.95,finished.length,'FINISHED','#8bd5a8')}{stat(-.15,answered.length,'ANSWERED','#e8c893')}{stat(.65,waiting,'WAITING','#f0a58a')}
  <Text position={[1.52,.3,0]} anchorX="right" fontSize={.05} color="#a9c8b5">{bestPane?`★ ${(bestPane.name||bestPane.agent||'agent')} · ${best![1]} done`:'★ first finish wins'}</Text>
 </group>;
}
function CEO({props,pending,working,wall,wood,floor,ceiling,lush}:{props:OfficeProps;pending:number;working:number;wall:THREE.Material;wood:THREE.Material;floor:THREE.Material;ceiling:string;lush:boolean}){
 const {world,boardCounts,assistantConnected,presentation,onDashboard,onBoard,onAssistant}=props;
 const art=useWallArt(world.id,props.appearance.wall_art);const shown=usePresentationTexture(presentation?.imageUrl);const chrome=useChromeFrame(props.previewActive&&!props.stale);
 const away=world.dnd?(world.away_mode==='sleep'?'NAPPING · BACK SOON':'DO NOT DISTURB'):null;
 const decision=props.attention.find(item=>item.state==='pending'&&item.kind==='decision')||null;
 const delivered=props.attention.filter(item=>item.state==='pending'&&(item.artifacts?.length||0)>0);
 const doorTitles=props.attention.filter(item=>item.state==='pending').map(item=>item.title);
 const statusCounts=props.snapshot.panes.filter(pane=>pane.agent).reduce<Record<string,number>>((counts,pane)=>{counts[pane.agent_status]=(counts[pane.agent_status]||0)+1;return counts},{});
 return <group>
  <Block position={[0,-.09,4.5]} size={[11,.18,9]} material={floor}/><Block position={[0,3.47,4.5]} size={[11,.16,9]} color={ceiling}/>
  <TodayBoard attention={props.attention} history={props.history} panes={props.snapshot.panes}/>
  {props.owner&&<><group position={[.95,.84,4.02]} rotation={[-.35,Math.PI,0]}><Block position={[0,0,0]} size={[.5,.1,.02]} color="#2a2724" metalness={.5}/><Text position={[0,0,.012]} fontSize={.045} color="#d9c08a">{props.owner.name.toUpperCase()} · CEO</Text></group>
   <Text position={[-1.6,2.25,-.1]} rotation={[0,Math.PI,0]} fontSize={.09} letterSpacing={.1} color="#8f7648">{`${props.owner.name.toUpperCase()}'S OFFICE`}</Text></>}
  {props.onClerk&&<group position={[4.75,0,4.55]} rotation={[0,-Math.PI/2,0]} userData={{action:'clerk'}} onClick={event=>{event.stopPropagation();props.onClerk!()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
   <mesh position={[0,.55,0]}><cylinderGeometry args={[.05,.08,1.1,12]}/><meshStandardMaterial color="#2a2d2c" metalness={.7}/></mesh>
   <Block position={[0,1.15,0]} size={[.5,.34,.05]} color="#172023" metalness={.3} action="clerk"/>
   <Text position={[0,1.24,.03]} fontSize={.045} letterSpacing={.1} color="#d1b98e">BOARD CLERK</Text>
   <Text position={[0,1.12,.03]} fontSize={.034} maxWidth={.44} color="#c9d4ce">Tell me what to add</Text>
   <mesh position={[0,1.04,.03]}><planeGeometry args={[.3,.012]}/><meshBasicMaterial color="#8bd5a8"/></mesh>
  </group>}
  <Block position={[-5.5,1.74,4.5]} size={[.18,3.48,9]} material={wall}/><Block position={[5.5,1.74,4.5]} size={[.18,3.48,9]} material={wall}/>
  {[-1,1].map(side=><group key={side}>
   <Block position={[side*5.38,.13,4.5]} size={[.08,.25,8.8]} color="#70583e" roughness={.45}/>
   <Block position={[side*5.39,3.23,4.5]} size={[.09,.05,8.8]} color="#b49a6a" metalness={.48}/>
   {[1.2,2.68,5.78,7.24].map(z=><Block key={z} position={[side*5.39,1.61,z]} size={[.038,2.97,.024]} color="#b8ad95" roughness={.52}/>)}
  </group>)}
  <Block position={[-4.45,1.72,9]} size={[2.1,3.44,.16]} material={wall}/><Block position={[4.45,1.72,9]} size={[2.1,3.44,.16]} material={wall}/>
  <Block position={[0,.52,9]} size={[6.8,1.04,.17]} material={wall}/><Block position={[0,3.31,9]} size={[6.8,.33,.17]} material={wall}/>
  <Glass position={[0,2.0925,9]} size={[6.8,2.105,.04]}/>
  <Suspense fallback={null}><ViewPlane name={views[props.appearance.view]||views.city} arc={2} position={[0,1.9,15]} rotation={Math.PI} width={16} intensity={1.2}/></Suspense>
  {[-1.13,1.13].map(x=><Block key={x} position={[x,2.0925,8.96]} size={[.07,2.105,.1]} color="#303c3e" metalness={.72}/>)}
  {[-3.36,3.36].map(x=><Block key={x} position={[x,2.0925,8.95]} size={[.09,2.2,.14]} color="#303c3e" metalness={.72}/>)}
  <Block position={[0,3.14,8.95]} size={[6.82,.07,.14]} color="#303c3e" metalness={.72}/>
  <Block position={[0,1.06,8.9]} size={[6.9,.05,.28]} color={brass} metalness={.65} roughness={.35}/>
  <Block position={[0,3.16,5.15]} size={[4.1,.055,.72]} color="#d9d5ca" roughness={.38}/><Block position={[0,3.117,5.15]} size={[3.84,.014,.48]} color="#fff4df" roughness={.5}/>
  {[-3.36,3.36].map(x=><group key={x}><Block position={[x,1.74,0]} size={[4.28,3.48,.16]} material={wall}/><Block position={[x,.13,.09]} size={[4.28,.25,.03]} color="#70583e" roughness={.45}/><Block position={[x,3.23,.09]} size={[4.28,.05,.03]} color="#b49a6a" metalness={.48}/></group>)}
  <Block position={[0,3.39,0]} size={[2.5,.12,.16]} color="#76664e" metalness={.42}/>
  <Block position={[-1.22,1.7,0]} size={[.09,3.38,.15]} color={brass} metalness={.6}/><Block position={[1.22,1.7,0]} size={[.09,3.38,.15]} color={brass} metalness={.6}/>
  {away&&<group position={[0,2.62,-.1]} rotation={[0,Math.PI,0]}><Block position={[0,0,0]} size={[1.5,.28,.03]} color={world.away_mode==='sleep'?'#324252':'#7a3b2c'}/><Text position={[0,0,.02]} fontSize={.1} color="#f6ead6">{away}</Text></group>}
  <mesh position={[0,.006,3.7]} rotation={[-Math.PI/2,0,0]} receiveShadow><planeGeometry args={[5.2,3.6]}/><meshStandardMaterial color="#6c5a4a" roughness={.97}/></mesh>
  <mesh position={[0,.008,3.7]} rotation={[-Math.PI/2,0,0]} receiveShadow><planeGeometry args={[4.9,3.3]}/><meshStandardMaterial color="#8e7b66" roughness={.98}/></mesh>
  <mesh position={[-3.55,.006,6.9]} rotation={[-Math.PI/2,0,0]} receiveShadow><planeGeometry args={[3.2,2.4]}/><meshStandardMaterial color="#3f4a47" roughness={.98}/></mesh>
  <RoundedBox args={[3.55,.16,1.25]} radius={.06} smoothness={4} position={[0,.79,3.1]} castShadow receiveShadow material={wood}/>
  <Block position={[-1.48,.37,3.04]} size={[.09,.7,1.0]} color="#20282a" metalness={.7}/><Block position={[1.48,.37,3.04]} size={[.09,.7,1]} color="#20282a" metalness={.7}/>
  <Block position={[0,.43,2.72]} size={[2.75,.55,.1]} material={wood}/>
  <CurvedCommand position={[0,1.24,2.86]} worldName={world.name} doorTitles={doorTitles} statusCounts={statusCounts} board={boardCounts?`${boardCounts.planned} planned · ${boardCounts.active} active`:'Board unavailable'} onOpen={onDashboard}/>
  <Model name="desk_lamp_arm_01" position={[-1.37,.88,3.03]} rotation={[0,.4,0]} scale={.75}/>
  <Model name="stationery_supplies" position={[1.24,.88,3.34]} rotation={[0,-.35,0]}/>
  <Model name="standing_picture_frame_01" position={[1.5,.87,2.95]} rotation={[0,.74,0]} scale={1.2}/>
  <Model name="modern_arm_chair_01" position={[0,0,4.65]} rotation={[0,Math.PI,0]} scale={1.02}/>
  <Model name="sofa_02" position={[-4.7,0,6.9]} rotation={[0,Math.PI/2,0]}/>
  <Model name="modern_coffee_table_01" position={[-3.55,0,6.9]}/>
  <Model name="mid_century_lounge_chair" position={[-2.35,0,6.9]} rotation={[0,-Math.PI/2,0]}/>
  <Model name="ceramic_vase_03" position={[-3.55,.39,7.15]}/>
  <Model name="modern_ceiling_lamp_01" position={[-3.55,2.3,6.9]}/>
  <MeetingTable decision={decision} wood={wood} onOpen={props.onAttention}/>
  <group position={[.95,.87,3.35]} userData={{action:'inbox'}} onClick={event=>{event.stopPropagation();if(delivered[0])props.onAttention(delivered[0])}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
   <Block position={[0,.03,0]} size={[.36,.06,.26]} color="#2c2621" metalness={.3} action="inbox"/>
   {delivered.slice(0,5).map((_,index)=><Block key={index} position={[0,.065+index*.012,0]} size={[.3,.008,.21]} color={index%2?'#f1ece0':'#e6dfd0'}/>)}
   <Text position={[0,.14+Math.min(delivered.length,5)*.012,0]} rotation={[-Math.PI/2,0,Math.PI]} fontSize={.035} color="#3a3128">{delivered.length?`${delivered.length} DELIVERABLE${delivered.length===1?'':'S'}`:'INBOX EMPTY'}</Text>
  </group>
  <Model name="potted_plant_02" position={[4.6,0,7.6]} scale={1.45}/>
  <Model name="potted_plant_02" position={[-4.75,0,1.1]} scale={1.18}/>
  {lush&&<><Model name="potted_plant_02" position={[4.75,0,1.05]} scale={1.3}/><Model name="planter_box_01" position={[-4.9,0,8.55]}/></>}
  <group position={[4.9,0,8.55]} rotation={[0,Math.PI,0]}><Model name="side_table_01" position={[0,0,0]}/><Model name="potted_plant_04" position={[0,.55,0]} scale={1.3}/></group>
  <group position={[5.4,2.55,1.2]} rotation={[0,-Math.PI/2,0]}><Model name="wall_clock" position={[0,0,0]} scale={1.2}/></group>
  <group position={[-5.37,1.68,3.95]} rotation={[0,Math.PI/2,0]}>
   <FramedPanel position={[0,0,0]} width={2.35} height={1.36} action="dashboard" onOpen={onDashboard}>
    {chrome?<><mesh position={[0,0,.012]} scale={[1,-1,1]} userData={{action:'chrome'}} onClick={event=>{event.stopPropagation();if(event.uv)chromeInput({kind:'click',u:event.uv.x,v:event.uv.y})}}><planeGeometry args={[2.3,1.3]}/><meshBasicMaterial map={chrome} toneMapped={false}/></mesh><Text position={[1.05,.58,.03]} anchorX="right" fontSize={.05} color="#ff8a70">● CHROME LIVE</Text></>:presentation?shown?<mesh position={[0,0,.012]}><planeGeometry args={[2.3,1.3]}/><meshBasicMaterial map={shown} toneMapped={false}/></mesh>
     :<><Text position={[-1.05,.52,.025]} anchorX="left" fontSize={.08} color="#bfa67d">{`ON SCREEN · ${presentation.path.split('/').pop()}`}</Text><Text position={[-1.05,.4,.025]} anchorX="left" anchorY="top" fontSize={.07} maxWidth={2.1} lineHeight={1.3} color="#e1e8e2">{(presentation.text||'Preview unavailable').slice(0,700)}</Text></>
    :<>
     <Text position={[-1.05,.48,.025]} anchorX="left" fontSize={.095} color="#bfa67d">OPERATIONS</Text>
     <Text position={[-1.05,.11,.025]} anchorX="left" fontSize={.22} color="#e8f2e9">{working} {working===1?'agent':'agents'} at work</Text>
     <Text position={[-1.05,-.2,.025]} anchorX="left" fontSize={.14} color={pending?'#f0c0a0':'#acd6bd'}>{pending} at your door</Text>
     <Text position={[-1.05,-.48,.025]} anchorX="left" fontSize={.1} color="#8ba99a">Open full dashboard  ↗</Text>
    </>}
   </FramedPanel>
  </group>
  <group position={[5.37,1.66,3.87]} rotation={[0,-Math.PI/2,0]} userData={{action:'board'}} onClick={event=>{event.stopPropagation();onBoard()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
   <RoundedBox args={[2.42,1.7,.13]} radius={.025} smoothness={3} castShadow userData={{action:'board'}}><meshStandardMaterial color="#65462f" roughness={.67}/></RoundedBox>
   <Block position={[0,0,.08]} size={[2.28,1.57,.025]} color="#c9b68d" action="board"/>
   <Text position={[0,.6,.103]} fontSize={.15} color="#302d26">TASK BOARD</Text>
   <Text position={[0,.12,.103]} fontSize={.13} color="#343f36">{boardCounts?`${boardCounts.planned} planned   /   ${boardCounts.active} active`:'Board unavailable'}</Text>
   {props.boardTasks.slice(0,3).map((task,index)=><group key={task.id} position={[-.75+index*.75,-.28,.1]} rotation={[0,0,(index-1)*.05]}><Block position={[0,0,0]} size={[.62,.42,.01]} color={['#f4e9b8','#dcecd9','#f0d9c9'][index]}/><Text position={[0,0,.01]} fontSize={.045} maxWidth={.55} color="#333">{task.title.slice(0,48)}</Text></group>)}
   {!props.boardTasks.length&&<Text position={[0,-.43,.103]} fontSize={.1} color="#4f5b48">Open Markdown cards ↗</Text>}
  </group>
  {art&&<group position={[5.38,1.85,6.85]} rotation={[0,-Math.PI/2,0]}><Block position={[0,0,-.03]} size={[1.62,1.12,.05]} color="#2d2620" metalness={.3}/><mesh position={[0,0,.001]}><planeGeometry args={[1.5,1]}/><meshStandardMaterial map={art} roughness={.6}/></mesh></group>}
  {!assistantConnected&&<group position={[4.3,0,5.2]} rotation={[0,-2.2,0]} userData={{action:'assistant'}} onClick={event=>{event.stopPropagation();onAssistant()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
   <RoundedBox args={[1.3,.06,.62]} radius={.02} smoothness={3} position={[0,.74,0]} castShadow material={wood}/>
   <Block position={[0,.36,0]} size={[1.2,.7,.05]} color="#2a2624" action="assistant"/>
   <Model name="modern_arm_chair_01" position={[0,0,-.75]} scale={.9} center/>
   <group position={[0,.95,.1]} rotation={[-.3,Math.PI,0]}><Block position={[0,0,0]} size={[.9,.26,.02]} color="#1f2a28" action="assistant"/><Text position={[0,.04,.012]} fontSize={.055} color="#e4d3ae">ASSISTANT DESK</Text><Text position={[0,-.06,.012]} fontSize={.035} color="#9fb8ab">Nobody here yet · click to choose a Herdr pane</Text></group>
  </group>}
  {assistantConnected&&<group position={[4.85,0,5.75]} userData={{action:'assistant'}} onClick={event=>{event.stopPropagation();onAssistant()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}><Model name="classic_laptop" position={[0,.55,0]} rotation={[0,-2.3,0]} scale={.7}/><mesh position={[0,.6,0]} userData={{action:'assistant'}}><boxGeometry args={[.8,1.2,.8]}/><meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false}/></mesh><Model name="side_table_01" position={[0,0,0]}/></group>}
 </group>;
}
function MeetingTable({decision,wood,onOpen}:{decision:Attention|null;wood:THREE.Material;onOpen:(item:Attention)=>void}){
 const options=decision?.options.slice(0,4)||[];
 return <group position={[2.9,0,7.05]} userData={decision?{action:`visit:${decision.id}`}:undefined} onClick={decision?event=>{event.stopPropagation();onOpen(decision)}:undefined} onPointerOver={decision?()=>hover(true):undefined} onPointerOut={decision?()=>hover(false):undefined}>
  <mesh position={[0,.74,0]} castShadow receiveShadow material={wood}><cylinderGeometry args={[.78,.78,.05,40]}/></mesh>
  <mesh position={[0,.37,0]} castShadow><cylinderGeometry args={[.06,.09,.72,16]}/><meshStandardMaterial color="#2e2a27" metalness={.6} roughness={.35}/></mesh>
  <mesh position={[0,.02,0]} receiveShadow><cylinderGeometry args={[.36,.4,.04,32]}/><meshStandardMaterial color="#2e2a27" metalness={.6} roughness={.35}/></mesh>
  {decision?<>
   <group position={[0,.772,0]} rotation={[-Math.PI/2,0,0]}><Text position={[0,.04,0]} fontSize={.055} maxWidth={1.1} textAlign="center" color="#2d2418">{`DECISION · ${decision.title.slice(0,50)}`}</Text></group>
   {options.map((option,index)=>{const angle=(index/Math.max(options.length,1))*Math.PI*2+Math.PI/4;return <group key={index} position={[Math.cos(angle)*.5,.772,Math.sin(angle)*.5]} rotation={[-Math.PI/2,0,-angle-Math.PI/2]}><Block position={[0,0,0]} size={[.36,.24,.004]} color={['#f5ecc1','#e2efdc','#f2dccd','#dfe6f2'][index]}/><Text position={[0,0,.004]} fontSize={.032} maxWidth={.32} color="#333">{`${index+1}. ${option.slice(0,60)}`}</Text></group>})}
  </>:<Model name="binder_notebook" position={[-.2,.77,-.05]} rotation={[0,.3,0]} scale={.8}/>}
  {[0,1,2].map(index=>{const angle=index*2.1+.4;return <Model key={index} name="modern_arm_chair_01" position={[Math.cos(angle)*1.15,0,Math.sin(angle)*1.15]} rotation={[0,Math.atan2(-Math.cos(angle),-Math.sin(angle)),0]} scale={.82} center/>})}
 </group>;
}
// The architect's easel beside the planning table: who designs the office and what they are doing, or an invitation to hire one.
function ArchitectEasel({world,panes,pending,onStyle}:{world:OfficeProps['world'];panes:Pane[];pending:number;onStyle:()=>void}){
 const studio=world.rooms.find(room=>room.role==='architect'&&!room.archived_at);const pane=studio?panes.find(item=>item.workspace_id===studio.workspace_id&&item.agent):null;
 const line=!studio?'No architect yet':!pane?'Architect is away':pane.agent_status==='working'?'Designing right now…':pending?`${pending} design${pending===1?'':'s'} to review`:'Free · ask for a new look';
 return <group position={[2.35,0,.75]} rotation={[0,-.25,0]} userData={{action:"style"}} onClick={event=>{event.stopPropagation();onStyle()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
  {[-.28,.28].map(x=><Block key={x} position={[x,.8,0]} size={[.04,1.6,.04]} color="#6d4a35"/>)}<Block position={[0,.75,-.25]} size={[.04,1.5,.04]} color="#6d4a35"/>
  <Block position={[0,1.28,.03]} size={[.8,.62,.03]} color="#f4efe4" action="style"/>
  <Text position={[0,1.5,.05]} fontSize={.05} letterSpacing={.12} color="#8a6a3c">OFFICE ARCHITECT</Text>
  <Text position={[0,1.36,.05]} fontSize={.075} maxWidth={.72} color="#2b3534">{pane?(pane.name||pane.agent||'architect'):'Hire one'}</Text>
  <Text position={[0,1.22,.05]} fontSize={.045} maxWidth={.72} color={pane?.agent_status==='working'?'#3b8a55':'#6b5a45'}>{line}</Text>
  {[['#c98d6b',-.2],['#6b8fa8',0],['#8aa56b',.2]].map(([color,x])=><Block key={String(x)} position={[x as number,1.07,.05]} size={[.16,.1,.005]} color={color as string}/>)}
 </group>;
}
function PlanningTable({layout,panes,onJump}:{layout:OfficeLayout;panes:Pane[];onJump:(room:RoomLayout)=>void}){
 const depth=9-layout.hallEnd;const fit=Math.min(1.55/depth,.9/16);const middle=(9+layout.hallEnd)/2;
 return <group position={[3.9,0,1.65]}>
  <RoundedBox args={[1.75,.06,1.02]} radius={.02} smoothness={3} position={[0,.76,0]} castShadow receiveShadow><meshStandardMaterial color="#2f2a26" roughness={.4} metalness={.2}/></RoundedBox>
  <mesh position={[0,.38,0]} castShadow><cylinderGeometry args={[.05,.07,.74,12]}/><meshStandardMaterial color="#2e2a27" metalness={.6} roughness={.35}/></mesh>
  <group position={[0,.79,0]} rotation={[0,-Math.PI/2,0]} scale={[fit,fit*.6,fit]}><group position={[0,0,-middle]}>
   <mesh position={[0,0,4.5]}><boxGeometry args={[11,.3,9]}/><meshStandardMaterial color="#c9b48e"/></mesh>
   <mesh position={[0,0,layout.hallEnd/2]}><boxGeometry args={[3.2,.3,-layout.hallEnd]}/><meshStandardMaterial color="#8d8a80"/></mesh>
   {layout.rooms.map(room=>{const staff=room.deskPanes.filter(pane=>pane.agent);return <group key={room.workspace.workspace_id} position={[room.centerX,0,room.centerZ]} userData={{action:`plan:${room.workspace.workspace_id}`}} onClick={event=>{event.stopPropagation();onJump(room)}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
    <mesh position={[0,.4,0]} userData={{action:`plan:${room.workspace.workspace_id}`}}><boxGeometry args={[6,.8,room.depth-.3]}/><meshStandardMaterial color="#e9e4d8" transparent opacity={.85}/></mesh>
    {staff.map((pane,index)=><mesh key={pane.pane_id} position={[0,1.2,(index-(staff.length-1)/2)*1.6]}><sphereGeometry args={[.55,12,8]}/><meshStandardMaterial color={statusColor[panes.find(item=>item.pane_id===pane.pane_id)?.agent_status||'unknown']||statusColor.unknown} emissive={statusColor[pane.agent_status]||statusColor.unknown} emissiveIntensity={.35}/></mesh>)}
   </group>})}
  </group></group>
  <Text position={[0,.795,.46]} rotation={[-Math.PI/2,0,0]} fontSize={.035} color="#d6c39c">PLANNING TABLE · click a room to go there</Text>
 </group>;
}
// The CEO's curved ultrawide: live summary drawn on a canvas mapped onto a cylinder segment.
function CurvedCommand({position,worldName,doorTitles,statusCounts,board,onOpen}:{position:[number,number,number];worldName:string;doorTitles:string[];statusCounts:Record<string,number>;board:string;onOpen:()=>void}){
 const radius=1.55,arc=1.32,height=.66;
 const [texture]=useState(()=>{const canvas=document.createElement('canvas');canvas.width=3072;canvas.height=900;const next=new THREE.CanvasTexture(canvas);next.colorSpace=THREE.SRGBColorSpace;next.anisotropy=8;next.wrapS=THREE.RepeatWrapping;next.repeat.x=-1;next.offset.x=1;return next});
 useEffect(()=>{
  const canvas=texture.image as HTMLCanvasElement;const context=canvas.getContext('2d');if(!context)return;
  const gradient=context.createLinearGradient(0,0,0,900);gradient.addColorStop(0,'#0e1a1d');gradient.addColorStop(1,'#081012');context.fillStyle=gradient;context.fillRect(0,0,3072,900);
  context.fillStyle='#d1b98e';context.font='600 64px Manrope, sans-serif';context.fillText(`LITTLE HQ  /  COMMAND  ·  ${worldName.slice(0,40)}`,110,130);
  const column=(x:number,heading:string,color:string,lines:{text:string;color?:string}[])=>{context.fillStyle=color;context.font='700 54px Manrope, sans-serif';context.fillText(heading,x,260);context.font='48px Manrope, sans-serif';lines.slice(0,6).forEach((line,index)=>{context.fillStyle=line.color||'#ece6da';context.fillText(line.text,x,350+index*80)})};
  column(110,'AT YOUR DOOR','#e8b894',doorTitles.length?doorTitles.map(title=>({text:`•  ${title.slice(0,38)}`})):[{text:'Nobody waiting',color:'#9fb8ab'}]);
  column(1250,'THE FLOOR','#a9c8b5',Object.keys(statusCounts).length?Object.entries(statusCounts).map(([status,count])=>({text:`${count}  ${(statusWords[status]||status).toLowerCase()}`,color:statusColor[status]||'#ccc'})):[{text:'No agents on the floor',color:'#9fb8ab'},{text:'Hire one from the dashboard',color:'#8ba99a'}]);
  column(2150,'BOARD','#c9b68d',[{text:board},{text:''},{text:''},{text:'Open dashboard  ↗',color:'#8ba99a'}]);
  texture.needsUpdate=true;
 },[texture,worldName,doorTitles.join('|'),JSON.stringify(statusCounts),board]);
 useEffect(()=>()=>texture.dispose(),[texture]);
 return <group position={position} userData={{action:'desk'}} onClick={event=>{event.stopPropagation();onOpen()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
  <group position={[0,0,radius]}>
   <mesh userData={{action:'desk'}}><cylinderGeometry args={[radius,radius,height,64,1,true,Math.PI-arc/2,arc]}/><meshBasicMaterial map={texture} side={THREE.BackSide} toneMapped={false}/></mesh>
   <mesh><cylinderGeometry args={[radius+.012,radius+.012,height+.03,64,1,true,Math.PI-arc/2-.006,arc+.012]}/><meshStandardMaterial color="#111416" metalness={.6} roughness={.35} side={THREE.DoubleSide}/></mesh>
  </group>
  <mesh position={[0,-.36,-.06]} castShadow><boxGeometry args={[.07,.36,.03]}/><meshStandardMaterial color="#8d9296" metalness={.9} roughness={.25}/></mesh>
  <mesh position={[0,-.44,.02]} scale={[1.6,1,.8]} castShadow receiveShadow><cylinderGeometry args={[.17,.18,.014,48]}/><meshStandardMaterial color="#8d9296" metalness={.9} roughness={.25}/></mesh>
 </group>;
}
function WalkRig({layout,actions,active,focus,reducedMotion,storageKey,onNear,onLock,onRoom}:{layout:OfficeLayout;actions:Map<string,Action>;active:boolean;focus:{current:Focus|null};reducedMotion:boolean;storageKey:string;onNear:(action:Action|null)=>void;onLock:(locked:boolean)=>void;onRoom:(id:string|null)=>void}){
 const {camera,gl,scene}=useThree();const keys=useRef(new Set<string>());const yaw=useRef(.12);const pitch=useRef(0);const near=useRef<Action|null>(null);const dragging=useRef(false);
 const raycaster=useMemo(()=>{const caster=new THREE.Raycaster();caster.far=3.6;return caster},[]);
 const probe=useRef(0);const room=useRef<string|null>(null);const saved=useRef(0);
 // Test/automation hook: place the camera directly (x, z, yaw, pitch).
 useEffect(()=>{(window as unknown as {__cam?:(x:number,z:number,y:number,p:number)=>void;__lhqCamera?:THREE.Camera}).__cam=(x,z,y,p)=>{camera.position.set(x,1.68,z);yaw.current=y;pitch.current=p};(window as unknown as {__lhqCamera?:THREE.Camera;__lhqLayout?:OfficeLayout}).__lhqCamera=camera;(window as unknown as {__lhqLayout?:OfficeLayout}).__lhqLayout=layout},[camera,layout]);
 const tween=useRef<{from:THREE.Vector3;to:THREE.Vector3;fromYaw:number;toYaw:number;fromPitch:number;toPitch:number;start:number;duration:number;then?:()=>void}|null>(null);
 const home=useRef<{position:THREE.Vector3;yaw:number;pitch:number}|null>(null);
 useEffect(()=>{
  camera.rotation.order='YXZ';camera.position.set(.9,1.68,6.4);pitch.current=-.06;
  try{const stored=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(stored&&zoneAt(stored.x,stored.z,layout)){camera.position.set(stored.x,1.68,stored.z);yaw.current=stored.yaw;pitch.current=stored.pitch}}catch{}
  camera.rotation.set(pitch.current,yaw.current,0);
 },[camera,storageKey]);// eslint-disable-line react-hooks/exhaustive-deps
 const travel=useCallback((position:THREE.Vector3,nextYaw:number,nextPitch:number,then?:()=>void)=>{
  let turn=nextYaw-yaw.current;turn=Math.atan2(Math.sin(turn),Math.cos(turn));
  tween.current={from:camera.position.clone(),to:position,fromYaw:yaw.current,toYaw:yaw.current+turn,fromPitch:pitch.current,toPitch:nextPitch,start:performance.now(),duration:reducedMotion?0:Math.min(650,260+camera.position.distanceTo(position)*90),then};
 },[camera,reducedMotion]);
 useEffect(()=>{
  const lock=()=>{const on=document.pointerLockElement===gl.domElement||nativeLook.on;if(on)lookWanted.on=true;else if(active)lookWanted.on=false;onLock(on)};
  // While the app holds the cursor, a click uses whatever the crosshair names (like E).
  const lockedClick=(event:MouseEvent)=>{if(nativeLook.on&&event.button===0&&active&&near.current){event.preventDefault();near.current.run()}};
  window.addEventListener('mousedown',lockedClick);
  const releaseNative=(event:KeyboardEvent)=>{if(event.key==='Escape'){lookWanted.on=false;if(nativeLook.on)setNativeLook(false).then(()=>onLock(false))}};
  document.addEventListener('keydown',releaseNative);
  let lastX=0,lastY=0;
  const move=(event:MouseEvent)=>{
   const locked=document.pointerLockElement===gl.domElement||nativeLook.on;
   const dx=locked?event.movementX:event.clientX-lastX,dy=locked?event.movementY:event.clientY-lastY;lastX=event.clientX;lastY=event.clientY;
   if(tween.current||!locked&&!dragging.current)return;
   if(Math.abs(dx)>150||Math.abs(dy)>150)return; // pointer re-entered the window: ignore the jump
   yaw.current-=dx*.0022;pitch.current=THREE.MathUtils.clamp(pitch.current-dy*.0022,-1.2,1.2);
  };
  const down=(event:KeyboardEvent)=>{
   if(!active||event.metaKey||event.ctrlKey||event.altKey||event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement)return;
   const key=event.key.toLowerCase();keys.current.add(key);
   if(key==='e'&&near.current){event.preventDefault();near.current.run();return}
   if(key==='0'||key==='h'){event.preventDefault();travel(new THREE.Vector3(0,1.62,4.95),0,-.12);return}
   const digit=Number(key);
   if(digit>=1&&digit<=9){const target=layout.rooms[digit-1];if(target){event.preventDefault();travel(new THREE.Vector3(target.side*.55,1.68,target.centerZ),target.side===-1?Math.PI/2:-Math.PI/2,-.05)}}
  };
  const up=(event:KeyboardEvent)=>keys.current.delete(event.key.toLowerCase());
  const blur=()=>keys.current.clear();
  const pointerDown=(event:PointerEvent)=>{if(event.button===0){dragging.current=true;lastX=event.clientX;lastY=event.clientY}};const pointerUp=()=>{dragging.current=false};
  document.addEventListener('pointerlockchange',lock);document.addEventListener('pointermove',move);document.addEventListener('keydown',down);document.addEventListener('keyup',up);window.addEventListener('blur',blur);gl.domElement.addEventListener('pointerdown',pointerDown);window.addEventListener('pointerup',pointerUp);
  return()=>{document.removeEventListener('pointerlockchange',lock);document.removeEventListener('keydown',releaseNative);window.removeEventListener('mousedown',lockedClick);document.removeEventListener('pointermove',move);document.removeEventListener('keydown',down);document.removeEventListener('keyup',up);window.removeEventListener('blur',blur);gl.domElement.removeEventListener('pointerdown',pointerDown);window.removeEventListener('pointerup',pointerUp)};
 },[active,gl.domElement,onLock,layout,travel]);
 useEffect(()=>{
  if(!active){if(document.pointerLockElement===gl.domElement)document.exitPointerLock();if(nativeLook.on)setNativeLook(false).then(()=>onLock(false));return}
  if(!lookWanted.on||nativeLook.on||document.pointerLockElement===gl.domElement)return;
  // The click that closed the modal still counts as a user gesture, so the browser allows re-locking right away.
  if(tauri())setNativeLook(true).then(ok=>{if(ok)onLock(true)});else{try{const result=gl.domElement.requestPointerLock() as unknown as Promise<void>|undefined;result?.catch?.(()=>{})}catch{/* next click locks */}}
 },[active,gl.domElement,onLock]);
 useEffect(()=>{const blur=()=>{lookWanted.on=false;if(nativeLook.on)setNativeLook(false).then(()=>onLock(false))};window.addEventListener('blur',blur);return()=>window.removeEventListener('blur',blur)},[onLock]);
 useEffect(()=>()=>{if(document.pointerLockElement===gl.domElement)document.exitPointerLock()},[gl.domElement]);
 // Returning from a work surface walks the camera back to where the owner stood before the monitor zoom.
 useEffect(()=>{if(active&&home.current){const back=home.current;home.current=null;travel(back.position,back.yaw,back.pitch)}},[active,travel]);
 useFrame((_,delta)=>{
  const request=focus.current;
  if(request){focus.current=null;if(!request.stay)home.current={position:camera.position.clone(),yaw:yaw.current,pitch:pitch.current};const d=request.target.clone().sub(request.position);travel(request.position,Math.atan2(-d.x,-d.z),Math.atan2(d.y,Math.hypot(d.x,d.z)),request.then)}
  const motion=tween.current;
  if(motion){const t=motion.duration?Math.min(1,(performance.now()-motion.start)/motion.duration):1;const ease=t<.5?2*t*t:1-Math.pow(-2*t+2,2)/2;camera.position.lerpVectors(motion.from,motion.to,ease);yaw.current=motion.fromYaw+(motion.toYaw-motion.fromYaw)*ease;pitch.current=motion.fromPitch+(motion.toPitch-motion.fromPitch)*ease;if(t>=1){tween.current=null;motion.then?.()}}
  camera.rotation.set(pitch.current,yaw.current,0,'YXZ');
  if(active&&!motion){const forward=Number(keys.current.has('w')||keys.current.has('arrowup'))-Number(keys.current.has('s')||keys.current.has('arrowdown'));const strafe=Number(keys.current.has('d')||keys.current.has('arrowright'))-Number(keys.current.has('a')||keys.current.has('arrowleft'));const length=Math.hypot(forward,strafe)||1;const speed=(keys.current.has('shift')?4.2:2.8)*(Date.now()<coffeeBoost.until?1.6:1)*Math.min(delta,.05)/length;const dx=(Math.sin(yaw.current)*-forward+Math.cos(yaw.current)*strafe)*speed;const dz=(-Math.cos(yaw.current)*forward-Math.sin(yaw.current)*strafe)*speed;const before:[number,number]=[camera.position.x,camera.position.z];if(walkable(before[0]+dx,before[1],before,layout))camera.position.x+=dx;const afterX:[number,number]=[camera.position.x,camera.position.z];if(walkable(afterX[0],afterX[1]+dz,afterX,layout))camera.position.z+=dz}
  const now=performance.now();
  if(now-probe.current>110){
   probe.current=now;let candidate:Action|null=null;
   if(active&&!motion){raycaster.setFromCamera(new THREE.Vector2(0,0),camera);for(const hit of raycaster.intersectObjects(scene.children,true)){let object:THREE.Object3D|null=hit.object;let id:string|undefined;while(object&&!id){id=object.userData?.action;object=object.parent}if(id==='chrome'&&hit.uv)reticleUv.x=hit.uv.x,reticleUv.y=hit.uv.y;candidate=id?(actions.get(id)||extraActions.get(id))||null:null;break}}
   if(candidate?.id!==near.current?.id){near.current=candidate;onNear(candidate)}
   const zone=zoneAt(camera.position.x,camera.position.z,layout);const id=zone?.kind==='room'?zone.id||null:null;if(id!==room.current){room.current=id;onRoom(id)}
   if(now-saved.current>1000&&!motion&&active){saved.current=now;sessionStorage.setItem(storageKey,JSON.stringify({x:camera.position.x,z:camera.position.z,yaw:yaw.current,pitch:pitch.current}))}
  }
 });
 return null;
}
// The assistant keeps a step behind and to the right of the owner while following.
function useCompanion(active:boolean,layout:OfficeLayout){
 const {camera}=useThree();const [place,setPlace]=useState<Place|null>(null);const last=useRef(0);
 useFrame(({clock})=>{
  if(!active||clock.elapsedTime-last.current<1.1)return;last.current=clock.elapsedTime;
  const yaw=camera.rotation.y;const x=camera.position.x+Math.sin(yaw)*1.3+Math.cos(yaw)*.7;const z=camera.position.z+Math.cos(yaw)*1.3-Math.sin(yaw)*.7;
  const spot=zoneAt(x,z,layout)?{x,z}:{x:camera.position.x+Math.sin(yaw)*1.1,z:camera.position.z+Math.cos(yaw)*1.1};
  if(!zoneAt(spot.x,spot.z,layout))return;
  setPlace(current=>current&&Math.hypot(current.x-spot.x,current.z-spot.z)<.6?current:{x:spot.x,z:spot.z,facing:Math.atan2(camera.position.x-spot.x,camera.position.z-spot.z),pose:'standing'});
 });
 useEffect(()=>{if(!active)setPlace(null)},[active]);
 return place;
}
function routeThrough(layout:OfficeLayout){
 return (from:THREE.Vector3,to:Place)=>{
  const points:THREE.Vector3[]=[];const a=zoneAt(from.x,from.z,layout);const b=zoneAt(to.x,to.z,layout);
  const roomOf=(id?:string)=>layout.rooms.find(room=>room.workspace.workspace_id===id);
  const same=a?.kind===b?.kind&&a?.id===b?.id;
  const toHallEnd=[new THREE.Vector3(0,0,layout.hallEnd+.7),new THREE.Vector3(0,0,layout.hallEnd-.9)];
  if(a?.kind==='lounge'&&!same)points.push(...[...toHallEnd].reverse());
  if(a?.kind==='room'&&!same){const room=roomOf(a.id);if(room)points.push(new THREE.Vector3(room.side*2.7,0,from.z),new THREE.Vector3(room.side*2.2,0,room.centerZ),new THREE.Vector3(room.side*.7,0,room.centerZ))}
  if(b?.kind==='lounge'&&!same)points.push(...toHallEnd);
  if(b?.kind==='room'&&!same){const room=roomOf(b.id);if(room)points.push(new THREE.Vector3(room.side*.7,0,room.centerZ),new THREE.Vector3(room.side*2.2,0,room.centerZ),new THREE.Vector3(room.side*2.7,0,to.z))}
  if(same&&b?.kind==='room'){const room=roomOf(b.id);if(room)points.push(new THREE.Vector3(room.side*2.7,0,from.z),new THREE.Vector3(room.side*2.7,0,to.z))}
  points.push(new THREE.Vector3(to.x,0,to.z));
  return points;
 };
}
// Progressive detail above each seated worker: a name/state tag from across the room, and up close the task
// title plus the last thing the agent said (read-only pane gist), so a glance rarely needs the real terminal.
const toolWords:Record<string,string>={reading:'📄 reading files',editing:'✏️ editing code',testing:'🧪 running tests or a build',web:'🌐 searching the web',shell:'⌨️ running commands'};
const compact=(value:number)=>value>=1e6?`${(value/1e6).toFixed(1)}M`:value>=1e3?`${Math.round(value/1e3)}k`:String(value);
function PersonCard({world,pane,seat,stale,tokens,tool,holds}:{world:string;pane:Pane;seat:{x:number;z:number};stale:boolean;tokens?:{input:number;cached:number;output:number;turns:number};tool?:string;holds?:string[]}){
 const {camera}=useThree();const [range,setRange]=useState<'hidden'|'tag'|'card'>('hidden');const scale=.68;const current=useRef(range);
 const [gist,setGist]=useState<{message:string;activity:string|null}|null>(null);
 useFrame(()=>{const distance=Math.hypot(camera.position.x-seat.x,camera.position.z-seat.z);const next=distance<5.2?'card':distance<14?'tag':'hidden';if(next!==current.current){current.current=next;setRange(next)}});
 useEffect(()=>{if(range!=='card'||stale)return;let live=true;const load=()=>api<{message:string;activity:string|null}>(`/worlds/${world}/panes/${encodeURIComponent(pane.pane_id)}/gist`).then(value=>{if(live)setGist(value)}).catch(()=>{});load();const timer=setInterval(load,8000);return()=>{live=false;clearInterval(timer)}},[range,stale,world,pane.pane_id]);
 if(range==='hidden')return null;
 const tone=stale?statusColor.unknown:statusColor[pane.agent_status]||statusColor.unknown;
 const name=(pane.name||pane.agent||'agent').toUpperCase();const state=stale?'LAST SEEN':(statusWords[pane.agent_status]||pane.agent_status.toUpperCase());
 const task=(pane.title||pane.label||'').slice(0,60);
 if(range==='tag')return <group><mesh position={[0,0,-.01]}><planeGeometry args={[1.1,.2]}/><meshBasicMaterial color="#141c1d" transparent opacity={.78}/></mesh><Text position={[0,0,0]} fontSize={.07} color={tone}>{`${name} · ${state}`}</Text></group>;
 const said=gist?.message?gist.message.slice(0,170)+(gist.message.length>170?'…':''):stale?'Herdr is disconnected; showing the last observation.':'Reading the pane…';
 return <group scale={scale} position={[0,.12,0]}>
  <mesh position={[0,-.12,-.01]}><planeGeometry args={[1.7,.78]}/><meshBasicMaterial color="#141c1d" transparent opacity={.9}/></mesh>
  <mesh position={[0,.26,-.005]}><planeGeometry args={[1.7,.025]}/><meshBasicMaterial color={tone}/></mesh>
  <Text position={[-.78,.17,0]} anchorX="left" fontSize={.075} color={tone}>{`${name} · ${state}`}</Text>
  {task&&<Text position={[-.78,.06,0]} anchorX="left" fontSize={.058} maxWidth={1.56} color="#e9dfc6">{task}</Text>}
  <Text position={[-.78,-.03,0]} anchorX="left" anchorY="top" fontSize={.052} maxWidth={1.56} lineHeight={1.3} color="#cfd9d3">{said}</Text>
  <Text position={[-.78,-.45,0]} anchorX="left" fontSize={.046} color="#9fc4b0">{[pane.agent_status==='working'&&tool&&toolWords[tool],gist?.activity].filter(Boolean).join(' · ').slice(0,60)}</Text>
  {holds&&holds.length>0&&<Text position={[.78,.17,0]} anchorX="right" fontSize={.044} color="#e8c893">{`holds ${holds.join(', ').slice(0,34)}`}</Text>}
  {tokens&&<Text position={[.78,-.45,0]} anchorX="right" fontSize={.042} color="#8aa39a">{`${compact(tokens.output)} out · ${compact(tokens.input+tokens.cached)} in`}</Text>}
 </group>;
}
// The department's own output pinned to its wall: newest reports and finished turns first, answered ones marked.
const noteColors:Record<string,string>={decision:'#f4d9c6',blocked:'#f2cdc4',review:'#dbe9f1',fyi:'#e5e8f2',done:'#e0efd9'};
function WorkNotes({items,onOpen}:{items:Attention[];onOpen:(item:Attention)=>void}){
 return <group position={[.2,0,.03]}>
  <Text position={[0,.47,0]} anchorX="left" fontSize={.085} color="#8a6a3c">{items.length?'LATELY IN THIS ROOM':'LATELY'}</Text>
  {!items.length&&<Text position={[0,.28,0]} anchorX="left" anchorY="top" fontSize={.06} maxWidth={1.35} color="#7a857f">Reports and finished work from this team get pinned here.</Text>}
  {items.slice(0,3).map((item,row)=>{const action=`visit:${item.id}`;return <group key={item.id} position={[.7,.22-row*.31,.004]} rotation={[0,0,(row%2?.018:-.014)]} userData={{action}} onClick={event=>{event.stopPropagation();onOpen(item)}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
   <Block position={[0,0,0]} size={[1.42,.27,.006]} color={noteColors[item.kind]||'#f5ecc1'} action={action}/>
   <Text position={[-.66,.06,.006]} anchorX="left" fontSize={.042} color="#6b5a45">{`${(kindWords[item.kind]||'UPDATE')}${item.state==='resolved'?' · DONE':''} · ${ago(item.created)}`}</Text>
   <Text position={[-.66,-.04,.006]} anchorX="left" fontSize={.05} maxWidth={1.3} color="#2b2b2b">{item.title.slice(0,48)}</Text>
  </group>})}
 </group>;
}
const ago=(time:number)=>{const minutes=Math.max(0,Math.round((Date.now()-time)/60000));return minutes<1?'just now':minutes<60?`${minutes}m ago`:minutes<1440?`${Math.round(minutes/60)}h ago`:`${Math.round(minutes/1440)}d ago`};
// Architect-chosen dressing for a department: a rug colour and up to four catalogue pieces in fixed free corners.
const rugColors:Record<string,string>={slate:'#4d5552',sand:'#8a7c66',moss:'#4f5e46',clay:'#7a5446',navy:'#3a4a63',plum:'#5b4659'};
function RoomDecor({room,decor}:{room:RoomLayout;decor:string[]}){
 const s=room.side;const back=room.centerZ-room.depth/2+.75;const front=room.centerZ+room.depth/2-.75;
 const slots:[number,number,number][]=[[s*7.15,back,-s*Math.PI/2],[s*7.15,front,-s*Math.PI/2],[s*2.35,back,s*Math.PI/2],[s*7.15,room.centerZ,-s*Math.PI/2]];
 return <group>{decor.slice(0,4).map((item,index)=>{const [x,z,turn]=slots[index];return <group key={`${item}${index}`} position={[x,0,z]} rotation={[0,turn,0]}>
  {item==='plants'&&<><Model name="potted_plant_04" position={[-.35,0,0]}/><Model name="potted_plant_02" position={[.35,0,0]}/></>}
  {item==='bookshelf'&&<><Model name="drawer_cabinet" position={[0,0,0]} center/><Model name="book_encyclopedia_set_01" position={[0,.82,0]} scale={.9}/></>}
  {item==='sofa'&&<Model name="sofa_02" position={[0,0,.2]} scale={.85} center/>}
  {item==='lamp'&&<><mesh position={[0,.8,0]}><cylinderGeometry args={[.02,.02,1.6,10]}/><meshStandardMaterial color="#2a2d2c" metalness={.7}/></mesh><mesh position={[0,1.65,0]}><coneGeometry args={[.22,.3,24,1,true]}/><meshStandardMaterial color="#efe3c8" emissive="#f3d9a4" emissiveIntensity={.6} side={THREE.DoubleSide}/></mesh><mesh position={[0,.02,0]}><cylinderGeometry args={[.16,.16,.04,20]}/><meshStandardMaterial color="#2a2d2c"/></mesh></>}
  {item==='art'&&<group position={[0,1.7,-.2]}><Block position={[0,0,0]} size={[1.1,.8,.04]} color="#2f2a24"/><Block position={[0,0,.025]} size={[.98,.68,.01]} color={['#c98d6b','#6b8fa8','#8aa56b','#b58ac4'][room.index%4]}/><Block position={[-.18,.08,.032]} size={[.34,.3,.01]} color="#efe6d4"/></group>}
  {item==='trophy'&&<><Model name="side_table_01" position={[0,0,0]} center/><mesh position={[0,.72,0]}><cylinderGeometry args={[.09,.05,.18,20]}/><meshStandardMaterial color="#d4a94a" metalness={.9} roughness={.2}/></mesh><mesh position={[0,.6,0]}><cylinderGeometry args={[.06,.08,.06,16]}/><meshStandardMaterial color="#3a2f24"/></mesh></>}
  {item==='coffee'&&<><Model name="side_table_01" position={[0,0,0]} center/>{[-.08,.08].map(dx=><mesh key={dx} position={[dx,.6,0]}><cylinderGeometry args={[.035,.028,.09,12]}/><meshStandardMaterial color="#f3efe6"/></mesh>)}</>}
  {item==='whiteboard'&&<group><Block position={[0,1.35,0]} size={[1.3,.85,.04]} color="#f4f4f0" roughness={.2}/><Block position={[-.5,.5,0]} size={[.04,1,.04]} color="#8a9090" metalness={.6}/><Block position={[.5,.5,0]} size={[.04,1,.04]} color="#8a9090" metalness={.6}/>{[0,1,2].map(row=><Block key={row} position={[-.2+row*.1,1.5-row*.18,.025]} size={[.6-row*.15,.03,.005]} color={['#3b6fb0','#b03b3b','#3b8a55'][row]}/>)}</group>}
 </group>})}</group>;
}
// Walks from the empty desk to the lift carrying a box, then is removed.
function LeavingPerson({item,route,reducedMotion}:{item:{id:string;model:string;from:Place;to:Place};route:(from:THREE.Vector3,to:Place)=>THREE.Vector3[];reducedMotion:boolean}){
 const [place,setPlace]=useState<Place>(item.from);useEffect(()=>{const timer=window.setTimeout(()=>setPlace(item.to),1800);return()=>window.clearTimeout(timer)},[item.to]);
 return <Person id={`leaving-${item.id}`} model={item.model} place={place} route={route} reducedMotion={reducedMotion} label={<VisitLabelText text="PACKED UP · HEADING OUT"/>} labelY={2.02}/>;
}
function VisitLabelText({text}:{text:string}){return <group><mesh position={[0,0,-.01]}><planeGeometry args={[1.25,.2]}/><meshBasicMaterial color="#2c2a28" transparent opacity={.86}/></mesh><Text fontSize={.06} color="#e8c893">{text}</Text></group>}
// A short burst of paper confetti when work lands.
function Confetti({at}:{at:[number,number,number]}){
 const mesh=useRef<THREE.InstancedMesh>(null);const count=90;
 const pieces=useMemo(()=>Array.from({length:count},()=>({v:new THREE.Vector3((Math.random()-.5)*2.4,Math.random()*2+1,(Math.random()-.5)*2.4),r:new THREE.Euler(Math.random()*6,Math.random()*6,Math.random()*6),s:Math.random()*8+4})),[]);
 const colors=useMemo(()=>{const palette=['#e8c547','#e86a5c','#5cb3e8','#7fd18b','#c58be8','#f4efe4'];const array=new Float32Array(count*3);const c=new THREE.Color();for(let i=0;i<count;i++){c.set(palette[i%palette.length]);c.toArray(array,i*3)}return array},[]);
 const start=useRef(performance.now());const dummy=useMemo(()=>new THREE.Object3D(),[]);
 useFrame(()=>{if(!mesh.current)return;const t=(performance.now()-start.current)/1000;
  pieces.forEach((piece,i)=>{dummy.position.set(at[0]+piece.v.x*t,at[1]+piece.v.y*t-4.9*t*t*.35,at[2]+piece.v.z*t);dummy.rotation.set(piece.r.x+t*piece.s,piece.r.y+t*piece.s*.7,piece.r.z);dummy.scale.setScalar(Math.max(0,1-t/3));dummy.updateMatrix();mesh.current!.setMatrixAt(i,dummy.matrix)});
  mesh.current.instanceMatrix.needsUpdate=true});
 return <instancedMesh ref={mesh} args={[undefined,undefined,count]} frustumCulled={false}><planeGeometry args={[.05,.03]}><instancedBufferAttribute attach="attributes-color" args={[colors,3]}/></planeGeometry><meshBasicMaterial vertexColors side={THREE.DoubleSide}/></instancedMesh>;
}
// The brass gong by the CEO door: E bangs it; it also rings by itself when a card is accepted as done.
function Gong({onRing}:{onRing:()=>void}){
 const disc=useRef<THREE.Mesh>(null);const swing=useRef(0);
 useFrame((_,delta)=>{swing.current=Math.max(0,swing.current-delta*.6);if(disc.current)disc.current.rotation.x=Math.PI/2+Math.sin(performance.now()/90)*.08*swing.current});
 const ring=()=>{swing.current=1;onRing()};
 return <group position={[-2.55,0,.75]} rotation={[0,.35,0]} userData={{action:'gong'}} onClick={event=>{event.stopPropagation();ring()}} onPointerOver={()=>hover(true)} onPointerOut={()=>hover(false)}>
  {[-.42,.42].map(x=><Block key={x} position={[x,.8,0]} size={[.06,1.6,.06]} color="#3a2a1e"/>)}<Block position={[0,1.6,0]} size={[.95,.07,.08]} color="#3a2a1e"/>
  <mesh ref={disc} position={[0,1.05,0]} rotation={[Math.PI/2,0,0]} castShadow userData={{action:'gong'}}><cylinderGeometry args={[.34,.34,.025,40]}/><meshStandardMaterial color="#c9a04a" metalness={.9} roughness={.28}/></mesh>
  <mesh position={[0,1.05,.02]} rotation={[Math.PI/2,0,0]}><cylinderGeometry args={[.11,.11,.03,30]}/><meshStandardMaterial color="#a67f34" metalness={.9} roughness={.35}/></mesh>
  <Text position={[0,.2,.05]} fontSize={.05} letterSpacing={.12} color="#d9c08a">SHIP GONG</Text>
 </group>;
}
// A small spinning globe beside a worker who is searching the web.
function Globe({at}:{at:[number,number,number]}){
 const globe=useRef<THREE.Mesh>(null);useFrame((_,delta)=>{if(globe.current)globe.current.rotation.y+=delta*1.6});
 return <group position={at}><mesh position={[0,.02,0]}><cylinderGeometry args={[.05,.06,.03,16]}/><meshStandardMaterial color="#2a2d2c" metalness={.6}/></mesh><mesh ref={globe} position={[0,.14,0]}><sphereGeometry args={[.1,24,16]}/><meshStandardMaterial color="#3f7cb8" roughness={.45} emissive="#12314d" emissiveIntensity={.4} wireframe={false}/></mesh><mesh position={[0,.14,0]}><sphereGeometry args={[.102,12,8]}/><meshBasicMaterial color="#8fd0a8" wireframe transparent opacity={.5}/></mesh></group>;
}
// Screen-edge pins toward people who need the owner but are out of view.
export type Pin={id:string;x:number;y:number;angle:number;off:boolean;tone:'need'|'done';label:string};
function PinTracker({people,onPins}:{people:{pane:Pane;place:Place;visit?:{item:Attention}}[];onPins:(pins:Pin[])=>void}){
 const {camera,size}=useThree();const last=useRef(0);const v=useMemo(()=>new THREE.Vector3(),[]);
 useFrame(({clock})=>{if(clock.elapsedTime-last.current<.3)return;last.current=clock.elapsedTime;
  const pins:Pin[]=[];
  for(const {pane,place,visit} of people){
   const need=visit&&visit.item.state==='pending'?(['decision','blocked'].includes(visit.item.kind)?'need':'done'):pane.agent_status==='blocked'?'need':null;if(!need)continue;
   v.set(place.x,1.6,place.z).project(camera);const behind=v.z>1;let x=v.x,y=v.y;if(behind){x=-x;y=-y}
   const off=behind||Math.abs(x)>.95||Math.abs(y)>.9;
   // Off-screen (or behind): slide the pin along its direction until it touches the screen edge.
   if(off){if(Math.hypot(x,y)<.05)y=-1;const scale=Math.max(Math.abs(x)/.92,Math.abs(y)/.72);x/=scale;y/=scale}
   pins.push({id:pane.terminal_id,x:(x+1)/2*size.width,y:(1-y)/2*size.height,angle:Math.atan2(-y,x),off,tone:need as 'need'|'done',label:pane.name||pane.agent||'agent'});
  }
  // Merge pins that would overlap into one ("aria +2"), keeping the most urgent tone.
  const merged:Pin[]=[];
  for(const pin of pins){const near=pin.off&&merged.find(other=>other.off&&Math.hypot(other.x-pin.x,other.y-pin.y)<90);if(near){const extra=Number(near.label.match(/\+(\d+)$/)?.[1]||0)+1;near.label=`${near.label.replace(/ \+\d+$/,'')} +${extra}`;if(pin.tone==='need')near.tone='need'}else merged.push({...pin})}
  onPins(merged)});
 return null;
}
function VisitLabel({item,parked}:{item:Attention;parked:boolean}){
 return <group>
  <mesh position={[0,0,-.01]}><planeGeometry args={[1.25,.34]}/><meshBasicMaterial color={parked?'#2c3d42':'#3a2a1e'} transparent opacity={.86}/></mesh>
  <Text position={[0,.07,0]} fontSize={.065} color={parked?'#9fc4cc':'#f0c49a'}>{`${kindWords[item.kind]||'UPDATE'} · ${parked?'WAITING':'AT YOUR DOOR'}`}</Text>
  <Text position={[0,-.06,0]} fontSize={.056} maxWidth={1.15} color="#f1ece2">{item.title.slice(0,44)}</Text>
 </group>;
}
function Scene({props,assistantTerminal,layout,actions,live,focus,reducedMotion,follow,sound,looks,typingLock,perf,onPerf,onNear,onLock,onRoom,onDesk,onPins,gongRef,coffeeRef,shootRef,dartsRef}:{dartsRef:{current:(()=>void)|null};onPins:(pins:Pin[])=>void;gongRef:{current:(()=>void)|null};coffeeRef:{current:(()=>void)|null};shootRef:{current:(()=>void)|null};props:OfficeProps;assistantTerminal:string|null;follow:boolean;sound:OfficeSound|null;looks:Record<string,string>;typingLock:boolean;perf:boolean;onPerf:(sample:string)=>void;layout:OfficeLayout;actions:Map<string,Action>;live:Set<string>;focus:{current:Focus|null};reducedMotion:boolean;onNear:(action:Action|null)=>void;onLock:(locked:boolean)=>void;onRoom:(id:string|null)=>void;onDesk:(room:RoomLayout,pane:Pane,index:number,kind:'status'|'terminal')=>void}){
 const mood=timeOfDay(moods[props.appearance.palette]||moods.sage);const lush=props.appearance.greenery==='lush';
 const floor=useSurface('wood_floor',[3.2,2.4],.38,'#ffffff');const wall=useSurface('plastered_wall_02',[2,1],.84,mood.wall);const wood=useSurface('walnut_veneer',[2.1,2.1],.4,'#ffffff');
 const {rooms,hallEnd,hallWalls}=layout;
 const {pending,parked}=useMemo(()=>attentionVisits(props.attention,props.snapshot.panes),[props.attention,props.snapshot.panes]);
 const working=props.snapshot.panes.filter(pane=>pane.agent_status==='working').length;
 const route=useMemo(()=>routeThrough(layout),[layout]);
 const assistantItem=assistantTerminal?props.attention.find(item=>item.state==='pending'&&item.terminal===assistantTerminal)||null:null;
 const companion=useCompanion(follow,layout);
 const fixtures=useMemo(()=>{const list=[[-2.7,3.35,3.2],[2.7,3.35,3.2],[-2.7,3.35,7.1],[2.7,3.35,7.1]].map(([x,y,z])=>new THREE.Vector3(x,y,z));for(let z=-2;z>hallEnd;z-=4)list.push(new THREE.Vector3(0,3.36,z));for(const [x,dz] of [[-2.8,-2],[2.8,-2],[-2.8,-5.2],[2.8,-5.2]])list.push(new THREE.Vector3(x,3.36,hallEnd+dz));for(const room of rooms)room.deskPanes.forEach((_,index)=>list.push(new THREE.Vector3(...deskPoint(room,index,0,3.37,.3))));for(const room of rooms)if(!room.deskPanes.length)list.push(new THREE.Vector3(room.centerX,3.37,room.centerZ));return list},[rooms,hallEnd]);
 const autoLooks=useMemo(()=>assignLooks(props.snapshot.panes.map(pane=>pane.terminal_id)),[props.snapshot.panes]);
 const [clock,setClock]=useState(()=>Date.now());
 useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),5000);return()=>clearInterval(timer)},[]);
 // Remember who was working so a finished turn triggers a short cheer.
 const cheers=useRef(new Map<string,number>());const lastStatus=useRef(new Map<string,string>());
 const [bursts,setBursts]=useState<{id:number;x:number;y:number;z:number}[]>([]);
 const burst=useCallback((x:number,y:number,z:number)=>{const id=Math.random();setBursts(list=>[...list.slice(-6),{id,x,y,z}]);window.setTimeout(()=>setBursts(list=>list.filter(item=>item.id!==id)),3200)},[]);
 useEffect(()=>{for(const pane of props.snapshot.panes){const before=lastStatus.current.get(pane.terminal_id);if(before==='working'&&pane.agent_status==='done'){cheers.current.set(pane.terminal_id,Date.now()+6000);setClock(Date.now());const room=rooms.find(item=>item.deskPanes.includes(pane));if(room){const seat=seatFor(room,room.deskPanes.indexOf(pane));burst(seat.x,2.1,seat.z);sound?.cheer()}}lastStatus.current.set(pane.terminal_id,pane.agent_status)}},[props.snapshot.panes]);
 // What each working agent is doing, from its pane's newest tool line, so the office can act it out.
 const [tools,setTools]=useState<Record<string,string>>({});
 useEffect(()=>{if(props.stale||!props.previewActive)return;let live=true;
  const load=()=>{const working=props.snapshot.panes.filter(pane=>pane.agent&&pane.agent_status==='working').slice(0,8);
   Promise.all(working.map(pane=>api<{tool:string|null}>(`/worlds/${props.world.id}/panes/${encodeURIComponent(pane.pane_id)}/gist`).then(value=>[pane.terminal_id,value.tool||''] as const).catch(()=>[pane.terminal_id,''] as const))).then(entries=>{if(live)setTools(Object.fromEntries(entries))})};
  load();const timer=setInterval(load,7000);return()=>{live=false;clearInterval(timer)}},[props.snapshot.panes,props.stale,props.previewActive,props.world.id]);
 // Token use per Claude worker, shown on its card.
 const [tokens,setTokens]=useState<Record<string,{input:number;cached:number;output:number;turns:number}>>({});
 useEffect(()=>{if(props.stale||props.snapshot.demo)return;let live=true;const load=()=>api<Record<string,{input:number;cached:number;output:number;turns:number}>>(`/worlds/${props.world.id}/tokens`).then(value=>{if(live)setTokens(value)}).catch(()=>{});load();const timer=setInterval(load,60000);return()=>{live=false;clearInterval(timer)}},[props.world.id,props.stale,props.snapshot.demo]);
 // A soft ding when someone new arrives at the door.
 const seenDoor=useRef<Set<string>|null>(null);
 useEffect(()=>{const ids=new Set(props.attention.filter(item=>item.state==='pending').map(item=>item.id));if(seenDoor.current&&[...ids].some(id=>!seenDoor.current!.has(id)))sound?.ding();seenDoor.current=ids},[props.attention,sound]);
 // The gong: rung by hand, or by itself when a card is accepted as completed. Confetti everywhere, free workers cheer.
 const ringGong=useCallback(()=>{sound?.gong();burst(-2.5,2.6,.9);burst(0,2.8,4.5);const until=Date.now()+5000;for(const pane of props.snapshot.panes)if(pane.agent&&['idle','done'].includes(pane.agent_status))cheers.current.set(pane.terminal_id,until);for(const room of rooms)burst(room.centerX,2.8,room.centerZ);setClock(Date.now())},[sound,burst,props.snapshot.panes,rooms]);
 useEffect(()=>{gongRef.current=ringGong;return()=>{gongRef.current=null}},[ringGong,gongRef]);
 const completed=useRef<number|null>(null);
 useEffect(()=>{const count=props.boardTasks.filter(task=>task.state==='completed').length;if(completed.current!==null&&count>completed.current)ringGong();completed.current=count},[props.boardTasks,ringGong]);
 // Only furniture and walls cast shadows (people use contact shadows), so the shadow map is refreshed every few
 // seconds instead of every frame; this was the largest single cost per frame.
 const {gl:renderer}=useThree();
 useEffect(()=>{renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;const timer=setInterval(()=>{renderer.shadowMap.needsUpdate=true},4000);return()=>{clearInterval(timer);renderer.shadowMap.autoUpdate=true}},[renderer]);
 useEffect(()=>{renderer.shadowMap.needsUpdate=true},[renderer,layout,props.appearance]);
 const [machine,setMachine]=useState<Machine|null>(null);const [resources,setResources]=useState<Resource[]>([]);const [shipped,setShipped]=useState<Shipped|null>(null);
 useEffect(()=>{if(props.stale||!props.previewActive)return;let live=true;
  const fast=()=>{api<Machine>('/machine').then(value=>{if(live)setMachine(value)}).catch(()=>{});api<Resource[]>('/resources').then(value=>{if(live)setResources(value)}).catch(()=>{})};
  const slow=()=>api<Shipped>('/shipped').then(value=>{if(live)setShipped(value)}).catch(()=>{});
  fast();slow();const a=setInterval(fast,15000);const b=setInterval(slow,180000);return()=>{live=false;clearInterval(a);clearInterval(b)}},[props.stale,props.previewActive]);
 const held=useMemo(()=>{const map:Record<string,string[]>={};for(const item of resources)if(item.owner.terminal)(map[item.owner.terminal]||=[]).push(item.label);return map},[resources]);
 const [services,setServices]=useState<Service[]>([]);
 useEffect(()=>{if(props.stale||props.snapshot.demo||!props.previewActive)return;let live=true;const load=()=>api<Service[]>(`/worlds/${props.world.id}/services`).then(value=>{if(live)setServices(value)}).catch(()=>{});load();const timer=setInterval(load,15000);return()=>{live=false;clearInterval(timer)}},[props.world.id,props.stale,props.snapshot.demo,props.previewActive]);
 const openService=useCallback((url:string)=>{api('/open-local','POST',{url}).catch(()=>{})},[]);
 useEffect(()=>{for(const key of [...extraActions.keys()])if(key.startsWith('service:'))extraActions.delete(key);for(const service of services)extraActions.set(`service:${service.port}`,{id:`service:${service.port}`,label:`Open ${service.title||service.command} (:${service.port}) from ${service.name}`,run:()=>openService(service.url)})},[services,openService]);
 const [hoop,setHoop]=useState(()=>{try{return {...JSON.parse(localStorage.getItem('littlehq.hoop')||''),flight:0,hit:false}}catch{return {made:0,taken:0,flight:0,hit:false}}});
 const shoot=useCallback(()=>setHoop((current:{made:number;taken:number;flight:number;hit:boolean})=>{if(performance.now()-current.flight<1700)return current;const hit=Math.random()<.55;const next={made:current.made+(hit?1:0),taken:current.taken+1,flight:performance.now(),hit};localStorage.setItem('littlehq.hoop',JSON.stringify({made:next.made,taken:next.taken}));if(hit)window.setTimeout(()=>sound?.cheer(),900);return next}),[sound]);
 const [darts,setDarts]=useState(()=>({hits:[] as {x:number;y:number}[],last:0,best:Number(localStorage.getItem('littlehq.darts.best')||0)}));
 const throwDart=useCallback(()=>setDarts(current=>{
  // Gaussian-ish spread around the bull; score by ring like a real board (double, triple, bull).
  const spread=.09;const gx=(Math.random()+Math.random()+Math.random()-1.5)*spread,gy=(Math.random()+Math.random()+Math.random()-1.5)*spread;const r=Math.hypot(gx,gy);
  const segment=[20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5][Math.floor(((Math.atan2(gx,gy)/(Math.PI*2)+1+1/40)%1)*20)];
  const points=r<.007?50:r<.017?25:r>.17?0:r>.16?segment*2:r>.097&&r<.107?segment*3:segment;
  const hits=current.hits.length>=3?[{x:gx,y:gy}]:[...current.hits,{x:gx,y:gy}];const last=current.hits.length>=3?points:current.last+points;
  const best=hits.length===3?Math.max(current.best,last):current.best;localStorage.setItem('littlehq.darts.best',String(best));if(points>=50)sound?.cheer();
  return {hits,last,best}}),[sound]);
 useEffect(()=>{dartsRef.current=throwDart},[throwDart,dartsRef]);
 const coffee=useCallback(()=>{sound?.coffee();coffeeBoost.until=Date.now()+60000;window.dispatchEvent(new CustomEvent('littlehq-coffee'))},[sound]);
 useEffect(()=>{coffeeRef.current=coffee;shootRef.current=shoot},[coffee,shoot,coffeeRef,shootRef]);
 // A worker whose pane closes packs a box and walks out to the lift instead of vanishing.
 const [leavers,setLeavers]=useState<{id:string;model:string;from:Place;to:Place}[]>([]);
 const known=useRef(new Map<string,{place:Place;model:string}>());
 useEffect(()=>{if(props.stale)return;
  const now=new Map<string,{place:Place;model:string}>();
  for(const room of rooms)room.deskPanes.forEach((pane,index)=>{if(pane.agent)now.set(pane.terminal_id,{place:{...seatFor(room,index),pose:'box'},model:looks[pane.terminal_id]||props.appearance.looks?.find(entry=>entry.terminal===pane.terminal_id)?.person||assignLooks(props.snapshot.panes.map(item=>item.terminal_id))[pane.terminal_id]||'eng_m2'})});
  const gone=[...known.current.entries()].filter(([id])=>!now.has(id)&&!props.snapshot.panes.some(pane=>pane.terminal_id===id));
  if(known.current.size&&gone.length){const exit:Place={x:4.7,z:layout.hallEnd-2.4,facing:Math.PI/2,pose:'box'};
   setLeavers(list=>[...list,...gone.map(([id,info])=>({id,model:info.model,from:info.place,to:exit}))]);
   window.setTimeout(()=>setLeavers(list=>list.filter(item=>!gone.some(([id])=>id===item.id))),30000)}
  known.current=now},[props.snapshot.panes,props.stale,rooms,layout.hallEnd]);// eslint-disable-line react-hooks/exhaustive-deps
 const people=useMemo(()=>{
  const away=new Map<string,{place:Place;item:Attention;parked:boolean;labelled:boolean;labelY:number}>();
  pending.forEach((visit,index)=>{const slot=doorSlot(index);away.set(visit.pane.terminal_id,{place:{...slot,pose:'carrying'},item:visit.item,parked:false,labelled:index<2,labelY:2.02})});
  const perRoom=new Map<string,number>();
  for(const visit of parked){const room=rooms.find(item=>item.workspace.workspace_id===visit.pane.workspace_id);if(!room)continue;const count=perRoom.get(room.workspace.workspace_id)||0;perRoom.set(room.workspace.workspace_id,count+1);away.set(visit.pane.terminal_id,{place:{...entranceSlot(room,count),pose:'carrying'},item:visit.item,parked:true,labelled:count===0,labelY:2.02})}
  // Ambient life, never a status claim: a free (idle or finished) worker takes a coffee break for a while in each
  // few minutes, and a worker whose turn just finished cheers first. Working and blocked people stay at their desks.
  const spots=loungeSpots(layout);let spot=0;
  return rooms.flatMap(room=>room.deskPanes.map((pane,index)=>({room,pane,index}))).filter(({pane})=>pane.agent).map(({room,pane,index})=>{
   const visit=away.get(pane.terminal_id);const seat=seatFor(room,index);
   if(visit)return {pane,place:visit.place,visit};
   const acted=pane.agent_status==='working'?({reading:'reading',testing:'leanback'} as Record<string,Pose>)[tools[pane.terminal_id]||'']:undefined;
   const base={...seat,pose:props.stale?'still' as const:acted||poseForStatus(pane.agent_status)};
   if(props.stale||reducedMotion)return {pane,place:base,visit};
   if((cheers.current.get(pane.terminal_id)||0)>clock)return {pane,place:{...seat,pose:'cheer' as const},visit};
   const free=pane.agent_status==='idle'||pane.agent_status==='done';
   const cycle=(clock/1000+hashOf(pane.terminal_id)%150)%150;
   if(free&&cycle<80&&spot<spots.length){const at=spots[spot++];return {pane,place:{x:at.x,z:at.z,facing:at.facing,pose:at.seated?'break' as const:'sip' as const},visit,onBreak:true}}
   return {pane,place:base,visit};
  });
 },[rooms,pending,parked,props.stale,layout,clock,reducedMotion,tools]);
 return <>
  <color attach="background" args={['#c4c8c4']}/><Environment files={`${asset}/${views[props.appearance.view]||views.city}_2k.hdr`} environmentIntensity={mood.sky+.06} environmentRotation={[0,viewTurn[props.appearance.view]||0,0]}/>
  <Backdrop name={views[props.appearance.view]||views.city} turn={viewTurn[props.appearance.view]||0} intensity={mood.sky*2.2}/>
  <ambientLight intensity={mood.ambient}/><hemisphereLight args={['#dce8ee','#756d5f',.55]}/>
  <LightPool fixtures={fixtures} color={mood.light} intensity={mood.lamp}/>
  {fixtures.map((fixture,index)=><Fixture key={index} position={[fixture.x,fixture.y+.08,fixture.z]}/>)}
  {props.onStyle&&<ArchitectEasel world={props.world} panes={props.snapshot.panes} pending={props.attention.filter(item=>item.state==='pending'&&item.title==='Office appearance ready for review').length} onStyle={props.onStyle}/>}
  <PlanningTable layout={layout} panes={props.snapshot.panes} onJump={room=>{focus.current={position:new THREE.Vector3(room.side*.55,1.68,room.centerZ),target:new THREE.Vector3(room.centerX,1.3,room.centerZ),then:()=>{},stay:true}}}/>
  <CEO props={props} pending={pending.length} working={working} wall={wall} wood={wood} floor={floor} ceiling={mood.ceiling} lush={lush}/>
  <Block position={[0,-.09,hallEnd/2]} size={[3.2,.18,-hallEnd]} material={floor}/><Block position={[0,3.48,hallEnd/2]} size={[3.32,.15,-hallEnd]} color={mood.ceiling}/>
  {hallWalls.map(segment=><Block key={`${segment.side}:${segment.from}`} position={[segment.side*1.66,1.75,(segment.from+segment.to)/2]} size={[.12,3.5,segment.from-segment.to]} material={wall}/>)}
  <mesh position={[0,.006,hallEnd/2]} rotation={[-Math.PI/2,0,0]} receiveShadow><planeGeometry args={[1.6,-hallEnd-.6]}/><meshStandardMaterial color="#35403d" roughness={.98}/></mesh>
  <Lounge hallEnd={hallEnd} loungeEnd={layout.loungeEnd} wall={wall} floor={floor} ceiling={mood.ceiling} view={views[props.appearance.view]||views.city} viewIntensity={mood.sky*2.2} name={props.world.name} services={services} onService={openService} onCoffee={coffee} onHoop={shoot} hoop={hoop} onDarts={throwDart} darts={darts}/>
  <HolidayDecor/>
  <MachineMonitor machine={machine} resources={resources}/>
  <ShippedWall shipped={shipped}/>
  {raining()&&!reducedMotion&&<Rain hallEnd={hallEnd} loungeEnd={layout.loungeEnd}/>}
  <Suspense fallback={null}>{leavers.map(item=><LeavingPerson key={item.id} item={item} route={route} reducedMotion={reducedMotion}/>)}</Suspense>
  <group position={[3.5,0,hallEnd-.09]} rotation={[0,Math.PI,0]}><ProjectWall z={0} groups={props.boardGroups} tasks={props.boardTasks} archived={props.archivedCount||0} onTopic={props.onTopic} onBoard={props.onBoard} onArchive={props.onArchive}/></group>
  {rooms.map(room=><Department key={room.workspace.workspace_id} style={props.appearance.rooms?.find(entry=>entry.workspace===room.workspace.workspace_id)} view={views[props.appearance.view]||views.city} viewIntensity={mood.sky*2.2} room={room} world={props.world.id} taskLinks={props.taskLinks} attention={props.attention} history={props.history} onAttention={props.onAttention} live={live} previewActive={props.previewActive} stale={!!props.stale} lush={lush} onDesk={(pane,index,kind)=>onDesk(room,pane,index,kind)} onWorkspace={props.onWorkspace} onTeamUpdate={props.onTeamUpdate} onHandWork={props.onHandWork} onStyle={props.onStyle} onWorklog={props.onWorklog} wall={wall} floor={floor} ceiling={mood.ceiling}/>)}
  <Suspense fallback={null}>{people.map(({pane,place,visit,onBreak})=><Person key={pane.terminal_id} id={pane.terminal_id} model={looks[pane.terminal_id]||props.appearance.looks?.find(entry=>entry.terminal===pane.terminal_id)?.person||autoLooks[pane.terminal_id]} place={place} route={route} reducedMotion={reducedMotion} action={visit?`visit:${visit.item.id}`:`person:${pane.pane_id}`} onClick={visit?()=>props.onAttention(visit.item):()=>props.onGlance(pane)} label={visit?(visit.labelled?<VisitLabel item={visit.item} parked={visit.parked}/>:undefined):<PersonCard world={props.world.id} pane={pane} seat={place} stale={!!props.stale} tokens={tokens[pane.terminal_id]} tool={tools[pane.terminal_id]} holds={held[pane.terminal_id]}/>} labelY={visit?visit.labelY:onBreak?2.05:2.2}/>)}</Suspense>
  {props.assistantConnected&&<Suspense fallback={null}><Person id="assistant" model="exec_f1" place={follow&&companion?companion:{x:4.3,z:5.0,facing:-2.55,pose:assistantItem?'carrying':'standing'}} route={route} reducedMotion={reducedMotion} action={assistantItem?`visit:${assistantItem.id}`:'assistant'} onClick={assistantItem?()=>props.onAttention(assistantItem):props.onAssistant} labelY={2.0} label={assistantItem?<VisitLabel item={assistantItem} parked={false}/>:<group><mesh position={[0,0,-.01]}><planeGeometry args={[.75,.2]}/><meshBasicMaterial color="#1f2a28" transparent opacity={.85}/></mesh><Text fontSize={.075} color="#e4d3ae">ASSISTANT</Text></group>}/></Suspense>}
  {perf&&<PerfProbe onSample={onPerf}/>}
  {sound&&!props.stale&&<SoundListener sound={sound} layout={layout}/>}
  {bursts.map(item=><Confetti key={item.id} at={[item.x,item.y,item.z]}/>)}
  <Gong onRing={ringGong}/>
  {people.filter(({pane,visit})=>!visit&&pane.agent_status==='working'&&tools[pane.terminal_id]==='web').map(({pane,place})=><Globe key={pane.terminal_id} at={[place.x+Math.sin(place.facing)*-.55+Math.cos(place.facing)*.55,.98,place.z+Math.cos(place.facing)*-.55-Math.sin(place.facing)*.55]}/>)}
  <PinTracker people={people} onPins={onPins}/>
  <WalkRig layout={layout} actions={actions} active={props.previewActive&&!typingLock} focus={focus} reducedMotion={reducedMotion} storageKey={`littlehq.fpv.camera.${props.world.id}`} onNear={onNear} onLock={onLock} onRoom={onRoom}/>
 </>;
}
preloadPeople();
function SoundListener({sound,layout}:{sound:OfficeSound;layout:OfficeLayout}){
 const {camera}=useThree();const last=useRef(0);
 const sources=useMemo(()=>layout.rooms.flatMap(room=>room.deskPanes.map((pane,index)=>({pane,seat:seatFor(room,index)}))).filter(({pane})=>pane.agent_status==='working').map(({seat})=>({x:seat.x,z:seat.z})),[layout]);
 const was=useRef(new THREE.Vector3());
 useFrame(({clock})=>{if(clock.elapsedTime-last.current<.25)return;last.current=clock.elapsedTime;const moving=camera.position.distanceTo(was.current)>.12;was.current.copy(camera.position);sound.update(camera.position.x,camera.position.z,sources,moving)});
 return null;
}
function PerfProbe({onSample}:{onSample:(sample:string)=>void}){
 const {gl}=useThree();const frames=useRef(0);const start=useRef(performance.now());const worst=useRef(0);const last=useRef(performance.now());
 useFrame(()=>{const now=performance.now();worst.current=Math.max(worst.current,now-last.current);last.current=now;frames.current++;
  if(now-start.current>1000){const info=gl.info;onSample(`${Math.round(frames.current*1000/(now-start.current))} fps · worst ${worst.current.toFixed(0)} ms · ${info.render.calls} draws · ${(info.render.triangles/1000).toFixed(0)}k tris · ${info.memory.geometries} geo · ${info.memory.textures} tex · ${info.programs?.length||0} shaders`);frames.current=0;worst.current=0;start.current=now}});
 return null;
}
function Loading(){const {active,progress}=useProgress();return active?<div className="fpv-loading" role="status"><div>WALKING IN · {Math.round(progress)}%<span><i style={{width:`${progress}%`}}/></span></div></div>:null}
export function FirstPersonOffice(props:OfficeProps){
 const [near,setNear]=useState<Action|null>(null);const [locked,setLocked]=useState(false);const [lookFallback,setLookFallback]=useState(false);const [room,setRoom]=useState<string|null>(null);
 const canvas=useRef<HTMLDivElement>(null);const focus=useRef<Focus|null>(null);
 const gongRef=useRef<(()=>void)|null>(null);const coffeeRef=useRef<(()=>void)|null>(null);const shootRef=useRef<(()=>void)|null>(null);const dartsRef=useRef<(()=>void)|null>(null);
 const [liftOpen,setLiftOpen]=useState(false);const [helpOpen,setHelpOpen]=useState(false);
 // B: braindump. A thought goes to the assistant's notes (it reads them in its briefing), or becomes a board card.
 const [dumpOpen,setDumpOpen]=useState(false);const [dumpText,setDumpText]=useState('');const [dumpNotes,setDumpNotes]=useState<string[]>([]);const [dumpBusy,setDumpBusy]=useState(false);
 const [toast,setToast]=useState('');useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),2600);return()=>clearTimeout(timer)},[toast]);
 useEffect(()=>{if(!dumpOpen)return;api<{notes:string[]}>('/notes').then(value=>setDumpNotes(value.notes.slice(0,6))).catch(()=>{})},[dumpOpen]);
 const saveDump=async(asCard:boolean)=>{const text=dumpText.trim();if(!text)return;setDumpBusy(true);try{if(asCard)await api(`/worlds/${props.world.id}/tasks`,'POST',{title:text.split('\n')[0].slice(0,120),notes:text.split('\n').slice(1).join('\n')});else await api('/notes','POST',{text});setDumpText('');setDumpOpen(false);setToast(asCard?'Added to the board':'Noted · your assistant will see it')}catch(e){setToast((e as Error).message)}finally{setDumpBusy(false)}};
 // ⌥1–4 glide to a saved view; ⌥⇧1–4 saves where you stand and what you look at (per office, on this Mac).
 const viewsKey=`littlehq.views.${props.world.id}`;
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if(!event.altKey||event.metaKey||event.ctrlKey||!props.previewActive)return;const slot=event.code.match(/^Digit([1-4])$/)?.[1];if(!slot)return;event.preventDefault();
   const camera=(window as unknown as {__lhqCamera?:THREE.Camera}).__lhqCamera;if(!camera)return;const views=JSON.parse(localStorage.getItem(viewsKey)||'{}') as Record<string,{p:number[];t:number[]}>;
   if(event.shiftKey){const dir=new THREE.Vector3();camera.getWorldDirection(dir);const target=camera.position.clone().add(dir.multiplyScalar(3));views[slot]={p:camera.position.toArray(),t:target.toArray()};localStorage.setItem(viewsKey,JSON.stringify(views));setToast(`Saved view ${slot} · ⌥${slot} brings you back`)}
   else{const view=views[slot];if(!view){setToast(`No view ${slot} yet · ⌥⇧${slot} saves one`);return}focus.current={position:new THREE.Vector3(...view.p),target:new THREE.Vector3(...view.t),then:()=>{},stay:true};setToast(`View ${slot}`)}};
  document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key)},[viewsKey,props.previewActive]);
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement||event.metaKey||event.ctrlKey||event.altKey)return;if(event.key.toLowerCase()==='b'&&props.previewActive){event.preventDefault();setDumpOpen(true)}};document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key)},[props.previewActive]);
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement)return;if(event.key==='?')setHelpOpen(value=>!value);else if(event.key==='Escape')setHelpOpen(false)};document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key)},[]);
 const [buzz,setBuzz]=useState(0);useEffect(()=>{const start=()=>setBuzz(60);window.addEventListener('littlehq-coffee',start);return()=>window.removeEventListener('littlehq-coffee',start)},[]);useEffect(()=>{if(buzz<=0)return;const timer=setTimeout(()=>setBuzz(value=>value-1),1000);return()=>clearTimeout(timer)},[buzz]);
 const [pins,setPins]=useState<Pin[]>([]);const setPinsThrottled=useCallback((next:Pin[])=>setPins(current=>JSON.stringify(current)===JSON.stringify(next)?current:next),[]);
 // Plan limits of the Claude account the workers run on (5-hour and weekly), read without starting a conversation.
 const [limits,setLimits]=useState<{available:boolean;windows:{label:string;pct:number;resets_at?:string}[]}|null>(null);
 useEffect(()=>{if(props.snapshot.demo)return;let live=true;const load=()=>api<{available:boolean;windows:{label:string;pct:number;resets_at?:string}[]}>('/usage/limits').then(value=>{if(live)setLimits(value)}).catch(()=>{});load();const timer=setInterval(load,120000);return()=>{live=false;clearInterval(timer)}},[props.snapshot.demo]);

 const [tour,setTour]=useState<{index:number;caption:string}|null>(null);
 const [follow,setFollow]=useState(false);
 const [typing,setTyping]=useState(false);
 useEffect(()=>{
  const key=(event:KeyboardEvent)=>{
   if(event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement)return;
   if(!typing){if(event.key.toLowerCase()==='y'&&!event.metaKey&&props.previewActive){event.preventDefault();fetch('/api/chrome',{headers:{Authorization:`Bearer ${token()}`}}).then(response=>response.json()).then(state=>{if(state.wanted&&state.status==='live')setTyping(true)}).catch(()=>{})}return}
   event.preventDefault();event.stopImmediatePropagation();
   if(event.key==='Escape'){setTyping(false);return}
   const mods=[event.metaKey&&'cmd',event.shiftKey&&'shift',event.altKey&&'alt',event.ctrlKey&&'ctrl'].filter(Boolean).join(',');
   if(specialKeys[event.key]!==undefined)chromeInput({kind:'key',code:specialKeys[event.key],mods});
   else if((event.metaKey||event.ctrlKey)&&macKeys[event.key.toLowerCase()]!==undefined)chromeInput({kind:'key',code:macKeys[event.key.toLowerCase()],mods});
   else if(event.key.length===1)chromeInput({kind:'type',text:event.key}).then(ok=>{if(!ok)setTyping(false)});
  };
  document.addEventListener('keydown',key,true);return()=>document.removeEventListener('keydown',key,true);
 },[typing,props.previewActive]);
 const looksKey=`littlehq.fpv.looks.${props.world.id}`;
 const [looks,setLooks]=useState<Record<string,string>>(()=>{try{return JSON.parse(localStorage.getItem(looksKey)||'{}')}catch{return {}}});
 const nearRef=useRef<Action|null>(null);nearRef.current=near;
 useEffect(()=>{const key=(event:KeyboardEvent)=>{
  if(event.key.toLowerCase()!=='c'||event.metaKey||event.ctrlKey||!props.previewActive||event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement)return;
  const id=nearRef.current?.id;if(!id?.startsWith('person:'))return;
  const pane=props.snapshot.panes.find(item=>`person:${item.pane_id}`===id);if(!pane)return;
  setLooks(current=>{const now=current[pane.terminal_id]||assignLooks(props.snapshot.panes.map(item=>item.terminal_id))[pane.terminal_id];const next={...current,[pane.terminal_id]:PEOPLE[(PEOPLE.indexOf(now)+1)%PEOPLE.length]};localStorage.setItem(looksKey,JSON.stringify(next));return next});
 };document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key)},[props.previewActive,props.snapshot.panes,looksKey]);
 const [soundOn,setSoundOn]=useState(()=>localStorage.getItem('littlehq.fpv.sound')==='on');const soundRef=useRef(new OfficeSound());
 const [welcome,setWelcome]=useState(()=>localStorage.getItem('littlehq.fpv.welcomed')!=='1');
 const closeWelcome=()=>{localStorage.setItem('littlehq.fpv.welcomed','1');setWelcome(false)};
 const [perf,setPerf]=useState(false);const [perfSample,setPerfSample]=useState('');
 useEffect(()=>{const toggle=(event:KeyboardEvent)=>{if(event.key==='`'&&!(event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement))setPerf(value=>!value)};document.addEventListener('keydown',toggle);return()=>document.removeEventListener('keydown',toggle)},[]);
 const reducedMotion=useReducedMotion();const visible=usePageVisible();
 useEffect(()=>{const sound=soundRef.current;if(soundOn&&props.previewActive&&visible)sound.start();else sound.stop();return()=>sound.stop()},[soundOn,props.previewActive,visible]);
 const toggleSound=useCallback(()=>setSoundOn(value=>{localStorage.setItem('littlehq.fpv.sound',value?'off':'on');return !value}),[]);
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.key.toLowerCase()==='m'&&!event.metaKey&&!(event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement))toggleSound()};document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key)},[toggleSound]);
 // The pane chosen as the assistant is shown only as the assistant, never as a desk worker too.
 const assistantTerminal=props.assistantBinding&&props.assistantBinding.session===props.world.session?props.assistantBinding.terminal:null;
 const officeSnapshot=useMemo(()=>{if(!assistantTerminal)return props.snapshot;const panes=props.snapshot.panes.filter(pane=>pane.terminal_id!==assistantTerminal);const emptied=new Set(props.snapshot.panes.filter(pane=>pane.terminal_id===assistantTerminal).map(pane=>pane.workspace_id).filter(id=>!panes.some(pane=>pane.workspace_id===id)));return {...props.snapshot,panes,workspaces:props.snapshot.workspaces.filter(space=>!emptied.has(space.workspace_id))}},[props.snapshot,assistantTerminal]);
 const officeProps=useMemo(()=>({...props,snapshot:officeSnapshot}),[props,officeSnapshot]);
 const layout=useMemo(()=>layoutOffice(props.world,officeSnapshot,props.appearance),[props.world,officeSnapshot,props.appearance]);
 // N: glide to whoever has waited longest at the door (then the next), or a blocked worker at their desk.
 const nextIndex=useRef(0);
 const goNext=useCallback(()=>{
  const visits=attentionVisits(props.attention,props.snapshot.panes).pending.map((visit,index)=>({created:visit.item.created,slot:doorSlot(index)})).sort((a,b)=>a.created-b.created);
  if(visits.length){const pick=visits[nextIndex.current++%visits.length];focus.current={position:new THREE.Vector3(pick.slot.x*.3,1.68,Math.min(.9,pick.slot.z+1.6)),target:new THREE.Vector3(pick.slot.x,1.5,pick.slot.z),then:()=>{},stay:true};return}
  for(const target of layout.rooms){const index=target.deskPanes.findIndex(pane=>pane.agent_status==='blocked');if(index>=0){const seat=seatFor(target,index);focus.current={position:new THREE.Vector3(seat.x-target.side*1.2,1.68,seat.z+.4),target:new THREE.Vector3(seat.x,1.3,seat.z),then:()=>{},stay:true};return}}
 },[props.attention,props.snapshot.panes,layout]);
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.key.toLowerCase()==='n'&&!event.metaKey&&!event.ctrlKey&&props.previewActive&&!(event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement)){event.preventDefault();goNext()}};document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key)},[goNext,props.previewActive]);
 const live=useMemo(()=>livePreviewSet(layout,room,props.previewActive&&visible&&!props.stale),[layout,room,props.previewActive,visible]);
const focusDistance=()=>{const camera=(window as unknown as {__lhqCamera?:THREE.Camera}).__lhqCamera;return camera?Math.hypot(camera.position.x+5.37,camera.position.z-3.95):99};
 const onDesk=useCallback((target:RoomLayout,pane:Pane,index:number,kind:'status'|'terminal')=>{
  const x=kind==='status'?-.56:.56;
  focus.current={position:new THREE.Vector3(...deskPoint(target,index,x,1.36,.62)),target:new THREE.Vector3(...deskPoint(target,index,x,1.23,-.16)),then:()=>kind==='status'?props.onGlance(pane):props.onEnter(pane)};
 },[props.onGlance,props.onEnter]);
 const actions=useMemo(()=>{
  const map=new Map<string,Action>();const add=(id:string,label:string,run:()=>void)=>map.set(id,{id,label,run});
  add('dashboard','View CEO dashboard',props.onDashboard);
  add('gong','Bang the ship gong',()=>gongRef.current?.());
  if(props.onClerk)add('clerk','Tell the board clerk what to add',props.onClerk);
  add('coffee','Grab a coffee (walk faster for a minute)',()=>coffeeRef.current?.());
  add('hoop','Shoot a basket',()=>shootRef.current?.());
  add('darts','Throw a dart',()=>dartsRef.current?.());
  add('lift','Take the lift to another floor',()=>setLiftOpen(true));
  add('chrome','Use Chrome here · click to click · Y to type',()=>{if(Math.abs(focusDistance())>1.8){focus.current={position:new THREE.Vector3(-3.72,1.68,3.95),target:new THREE.Vector3(-5.37,1.68,3.95),then:()=>{},stay:true}}else chromeInput({kind:'click',u:reticleUv.x,v:reticleUv.y})});add('desk','View CEO operations screen',props.onDashboard);add('board','Open Markdown task board',props.onBoard);
  add('assistant',props.assistantConnected?'Talk to assistant':'Set up your assistant',props.onAssistant);
  add('archive','Take the lift to the archive floor',props.onArchive);
  if(props.onStyle)add('style','Open the architect drafting desk',props.onStyle);
  if(props.onWorklog)add('worklog','Open Worklog intake',props.onWorklog);
  const firstDelivered=props.attention.find(item=>item.state==='pending'&&(item.artifacts?.length||0)>0);if(firstDelivered)add('inbox',`Open deliverable: ${firstDelivered.title}`,()=>props.onAttention(firstDelivered));
  for(const group of props.boardGroups)add(`topic:${group.id}`,`Open ${group.name} topic cards`,()=>props.onTopic(group.id));
  for(const item of props.attention)add(`visit:${item.id}`,`Review: ${item.title}`,()=>props.onAttention(item));
  for(const target of layout.rooms){
   const lead=target.panes.find(pane=>pane.pane_id===target.lead&&pane.agent);if(lead&&props.onTeamUpdate){const ring=props.onTeamUpdate;add(`bell:${target.workspace.workspace_id}`,`Ring for a team update from ${lead.label||lead.agent}`,()=>ring(target.workspace.workspace_id,lead))}
   add(`plan:${target.workspace.workspace_id}`,`Walk to ${target.workspace.label||'department'}`,()=>{focus.current={position:new THREE.Vector3(target.side*.55,1.68,target.centerZ),target:new THREE.Vector3(target.centerX,1.3,target.centerZ),then:()=>{},stay:true}});
   if(props.onHandWork)add(`inbox:${target.workspace.workspace_id}`,`Hand work to ${target.workspace.label||'this team'}`,()=>props.onHandWork!(target.workspace.workspace_id));
   add(`room:${target.workspace.workspace_id}`,`Open ${target.workspace.label||'department'} workspace`,()=>props.onWorkspace(target.workspace.workspace_id));
   target.deskPanes.forEach((pane,index)=>{const name=pane.agent||pane.label||'terminal';add(`status:${pane.pane_id}`,`Glance at ${name}`,()=>onDesk(target,pane,index,'status'));add(`terminal:${pane.pane_id}`,`Enter ${name} live pane`,()=>onDesk(target,pane,index,'terminal'));add(`person:${pane.pane_id}`,`Ask ${name} for a quick update · C to change look`,()=>props.onGlance(pane))});
  }
  return map;
 },[layout,props.attention,props.assistantConnected,props.boardGroups,props.onArchive,props.onTopic,props.onDashboard,props.onBoard,props.onAssistant,props.onAttention,props.onWorkspace,props.onGlance,onDesk]);
 const stops=useMemo(()=>[{caption:'',at:null as RoomLayout|'lounge'|null},...layout.rooms.map(room=>({caption:'',at:room as RoomLayout|'lounge'|null})),{caption:'',at:'lounge' as const}],[layout]);
 const describe=useCallback((room:RoomLayout|'lounge'|null)=>{
  if(room==='lounge'){const free=props.snapshot.panes.filter(pane=>pane.agent&&['idle','done'].includes(pane.agent_status)).length;return free?`The lounge. ${free} ${free===1?'worker is':'workers are'} free for new work; hand them something through a department inbox.`:'The lounge. Everyone is busy right now.'}
  if(!room){const waiting=props.attention.filter(item=>item.state==='pending');return waiting.length?`${waiting.length} waiting at your door. First: ${waiting[0].title}.`:'Nobody is waiting at your door.'}
  const agents=room.panes.filter(pane=>pane.agent);const counts=agents.reduce<Record<string,number>>((all,pane)=>{all[pane.agent_status]=(all[pane.agent_status]||0)+1;return all},{});
  const parts=Object.entries(counts).map(([status,count])=>`${count} ${(statusWords[status]||status).toLowerCase()}`);
  return `${room.workspace.label||'Department'}${room.goal?` · ${room.goal}`:''}. ${agents.length?parts.join(', '):'No agents observed'}${props.stale?' (last observation)':''}.`;
 },[props.attention,props.stale,props.snapshot.panes]);
 useEffect(()=>{
  if(!tour)return;const stop=stops[tour.index];if(!stop){setTour(null);return}
  const room=stop.at;
  focus.current=room==='lounge'?{position:new THREE.Vector3(0,1.68,layout.hallEnd-.8),target:new THREE.Vector3(1.5,1.3,layout.loungeEnd+1),then:()=>{},stay:true}:room?{position:new THREE.Vector3(room.side*.55,1.68,room.centerZ),target:new THREE.Vector3(room.centerX,1.3,room.centerZ),then:()=>{},stay:true}:{position:new THREE.Vector3(0,1.66,1.4),target:new THREE.Vector3(0,1.4,-2),then:()=>{},stay:true};
  const caption=describe(room);setTour(current=>current&&{...current,caption});
  if(soundOn&&'speechSynthesis' in window){const local=speechSynthesis.getVoices().find(voice=>voice.localService&&voice.lang.startsWith('en'));if(local){speechSynthesis.cancel();const line=new SpeechSynthesisUtterance(caption);line.voice=local;line.rate=1.05;speechSynthesis.speak(line)}}
  const timer=setTimeout(()=>setTour(current=>current&&{index:current.index+1,caption:''}),reducedMotion?6000:4500);
  const stopTour=(event:KeyboardEvent)=>{if(event.key.toLowerCase()!=='t')setTour(null)};
  document.addEventListener('keydown',stopTour);
  return()=>{clearTimeout(timer);document.removeEventListener('keydown',stopTour);if('speechSynthesis' in window)speechSynthesis.cancel()};
 },[tour?.index]);// eslint-disable-line react-hooks/exhaustive-deps
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.key.toLowerCase()==='t'&&props.previewActive&&!(event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement))setTour(current=>current?null:{index:0,caption:''})};document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key)},[props.previewActive]);
 const requestLook=()=>{if(tauri()){setNativeLook(true).then(ok=>{if(ok)setLocked(true);else setLookFallback(true)});return}const element=canvas.current?.querySelector('canvas');if(!element?.requestPointerLock){setLookFallback(true);return}try{Promise.resolve(element.requestPointerLock()).catch(()=>setLookFallback(true))}catch{setLookFallback(true)}};
 const mood=timeOfDay(moods[props.appearance.palette]||moods.sage);
 const pending=props.attention.filter(item=>item.state==='pending').length;
 const waitingNeed=props.attention.filter(item=>item.state==='pending'&&['decision','blocked'].includes(item.kind)).length;const waitingDone=pending-waitingNeed;
 return <div className="fpv-scene" ref={canvas}>
  <Canvas shadows frameloop={props.previewActive&&visible?'always':'demand'} camera={{position:[.9,1.68,6.4],fov:70,near:.06,far:140}} gl={{antialias:true,alpha:false,toneMapping:THREE.NeutralToneMapping,toneMappingExposure:mood.exposure}} dpr={[1,1.6]}><Scene props={officeProps} assistantTerminal={assistantTerminal} layout={layout} actions={actions} live={live} focus={focus} reducedMotion={reducedMotion} follow={follow&&props.assistantConnected} looks={looks} typingLock={typing} sound={soundOn&&props.previewActive&&visible?soundRef.current:null} perf={perf} onPerf={setPerfSample} onNear={setNear} onLock={setLocked} onRoom={setRoom} onDesk={onDesk} onPins={setPinsThrottled} gongRef={gongRef} coffeeRef={coffeeRef} shootRef={shootRef} dartsRef={dartsRef}/></Canvas>
  <div className="fpv-vignette" aria-hidden="true"/>
  <Loading/>
  {typing&&<div className="fpv-stale" role="status" style={{background:'#1f2f2ae6',borderColor:'#8fd0a888'}}>Typing into the mirrored Chrome window · Esc to stop</div>}
  {welcome&&<div className="fpv-welcome" role="dialog" aria-label="Welcome to your office"><span>WELCOME TO YOUR OFFICE</span><p>Every person here is an agent Herdr reports in this session; their pose is their observed state. Workers who need you wait at your door.</p><ul><li><kbd>W A S D</kbd> walk · <kbd>Shift</kbd> faster · drag or <b>Click to look</b></li><li><kbd>E</kbd> or click: use what the crosshair names</li><li><kbd>1–9</kbd> jump to a department · <kbd>H</kbd> your desk · <kbd>T</kbd> tour</li><li><kbd>N</kbd> go to whoever needs you · <kbd>/</kbd> search every terminal · <kbd>⌘K</kbd> jump anywhere</li><li>Drop work in a team's <b>inbox</b>, bang the <b>gong</b> when you ship, grab a coffee in the lounge</li></ul><button onClick={closeWelcome}>Start</button></div>}
  {tour?.caption&&<div className="fpv-tour" role="status" aria-live="polite"><span>OFFICE TOUR · {tour.index+1}/{stops.length}</span>{tour.caption}<small>Any key stops the tour</small></div>}
  {perf&&<div className="fpv-perf">{perfSample||'Measuring…'} · {live.size} live previews</div>}
  {props.stale&&<div className="fpv-stale" role="status">Herdr disconnected · showing the last observation{props.lastObserved?` from ${new Date(props.lastObserved).toLocaleTimeString()}`:''}. Desks are not live.</div>}
  <div className="fpv-top"><div className="fpv-title">{props.owner&&<img className="fpv-owner" src={`${asset}/people/portraits/${props.owner.person}.jpg`} alt="" onError={e=>{(e.target as HTMLImageElement).style.display='none'}}/>}<div><span className="fpv-kicker">LITTLE HQ / {props.world.session.toUpperCase()}</span><strong>{props.world.name}</strong>{props.owner&&<small className="fpv-owner-name">{props.owner.name} · CEO</small>}</div></div><div className="fpv-top-actions">{props.assistantConnected&&<button onClick={()=>setFollow(value=>!value)}>{follow?'Assistant: wait here':'Assistant: follow me'}</button>}<button onClick={()=>setTour(current=>current?null:{index:0,caption:''})}>{tour?'Stop tour':'Tour'} <kbd>T</kbd></button><button onClick={props.onJump}>Jump <kbd>⌘K</kbd></button><button onClick={props.onDashboard}>Dashboard</button><button onClick={props.onBoard}>Tasks</button><button onClick={props.onOverview}>Overview</button></div></div>
  <div className="fpv-reticle" aria-hidden="true">+</div>
  {near&&<button className="fpv-interact" onClick={near.run}><kbd>E</kbd> {near.label}</button>}
  {dumpOpen&&<div className="fpv-dump" role="dialog" aria-label="Braindump" onMouseDown={e=>e.target===e.currentTarget&&setDumpOpen(false)}><div><span>BRAINDUMP</span><textarea autoFocus rows={3} value={dumpText} maxLength={2000} placeholder="A thought, an idea, something to remember…" onChange={e=>setDumpText(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')setDumpOpen(false);if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();saveDump(e.metaKey||e.ctrlKey)}}}/><div className="fpv-dump-actions"><button disabled={dumpBusy||!dumpText.trim()} onClick={()=>saveDump(false)}>Keep as note <kbd>↵</kbd></button><button disabled={dumpBusy||!dumpText.trim()} onClick={()=>saveDump(true)}>Make a card <kbd>⌘↵</kbd></button></div>{dumpNotes.length>0&&<ul>{dumpNotes.map((note,index)=><li key={index}>{note.replace(/^- /,'')}</li>)}</ul>}<small>Notes go to your assistant's briefing as context, never as tasks.</small></div></div>}
  {toast&&<div className="fpv-toast" role="status">{toast}</div>}
  {helpOpen&&<div className="fpv-help" role="dialog" aria-label="Keyboard shortcuts" onClick={()=>setHelpOpen(false)}><div><span>KEYS</span>{[['W A S D','walk · Shift faster'],['Click or drag','look around · Esc lets go'],['E or click','use what the crosshair names'],['N','go to whoever waited longest'],['1–9 · H','glide to a department · your desk'],['/','search every terminal'],['⌘K','jump anywhere'],['T','office tour'],['C','change a person\'s look'],['M','sound on or off'],['Y','type into the mirrored Chrome (at the TV)'],['`','performance readout'],['B','braindump a thought'],['⌥1–4 · ⌥⇧1–4','go to · save a view'],['?','this list']].map(([keys,what])=><p key={keys}><kbd>{keys}</kbd><small>{what}</small></p>)}</div></div>}
  {liftOpen&&<div className="fpv-lift" role="dialog" aria-label="Lift"><div><span>LIFT · FLOORS</span><button onClick={()=>setLiftOpen(false)} aria-label="Close">×</button></div>{(props.floors||[]).map(floor=><button key={floor.id} className={floor.id===props.world.id?'here':''} onClick={()=>{setLiftOpen(false);if(floor.id!==props.world.id)props.onFloor?.(floor.id)}}><strong>{floor.name}</strong><small>{floor.id===props.world.id?'You are here':floor.session}</small>{floor.pending>0&&<em>🙋 {floor.pending}</em>}</button>)}<button onClick={()=>{setLiftOpen(false);props.onArchive()}}><strong>Archive floor</strong><small>{props.archivedCount||0} archived rooms</small></button></div>}
  {buzz>0&&<div className="fpv-buzz">☕ {buzz}s of quick walking</div>}
  {props.previewActive&&<div className="fpv-pins" aria-hidden>{pins.filter(pin=>pin.off).map(pin=><span key={pin.id} className={'fpv-pin '+pin.tone} style={{left:pin.x,top:pin.y}}><i style={{transform:`rotate(${-pin.angle}rad)`}}>➤</i>{pin.label}</span>)}</div>}<div className="fpv-bottom"><div><span className="fpv-live">{props.snapshot.demo?'SYNTHETIC OFFICE':'LIVE HERDR OFFICE'}</span><span>{plural(layout.rooms.length,'department')} · {plural(officeSnapshot.panes.length,'desk')}</span>{pending>0&&<button className="fpv-waiting" onClick={goNext} title="Go to the one who waited longest (N)">{waitingNeed>0&&<b className="need">🙋 {waitingNeed} waiting</b>}{waitingDone>0&&<b className="done">✅ {waitingDone} done</b>}<kbd>N</kbd></button>}{limits?.available&&<span className="fpv-limits" title="Claude plan use, read from Claude Code without starting a conversation">{limits.windows.map(window=><i key={window.label} className={window.pct>=80?'hot':window.pct>=50?'warm':''}>{window.label} {Math.round(window.pct)}%<em style={{width:`${Math.min(100,window.pct)}%`}}/></i>)}</span>}</div><div><button onClick={requestLook}>{locked?'Mouse captured':lookFallback?'Drag to look':'Click to look'}</button><span>W A S D · Shift</span><span>1–9 departments · H your desk · ? all keys</span><button onClick={toggleSound}>{soundOn?'Sound on':'Sound off'} · M</button><span>Esc release mouse</span></div></div>
 </div>;
}
