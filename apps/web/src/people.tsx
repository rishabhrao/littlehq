import {useEffect,useMemo,useRef,type ReactNode} from 'react';
import {useFrame,useThree} from '@react-three/fiber';
import {Billboard,useGLTF} from '@react-three/drei';
import * as THREE from 'three';
import {clone as cloneRig} from 'three/examples/jsm/utils/SkeletonUtils.js';

// CC0 MakeHuman people (see docs/first-person-assets.md), posed procedurally from observed agent state.
export const PEOPLE=['exec_m1','exec_f1','eng_m2','eng_f2','exec_m3','eng_f3','eng_m4','exec_f4'];
const asset='/assets/fpv/people';
export function personModel(key:string){let hash=2166136261;for(const char of key){hash^=char.charCodeAt(0);hash=Math.imul(hash,16777619)}return PEOPLE[(hash>>>0)%PEOPLE.length]}
// Stable per-terminal looks that avoid repeats until all bundled people are in use.
export function assignLooks(ids:string[]):Record<string,string>{
 const looks:Record<string,string>={};const used=new Set<string>();
 for(const id of [...ids].sort()){let model=personModel(id);if(used.size<PEOPLE.length)for(let step=0;used.has(model)&&step<PEOPLE.length;step++)model=PEOPLE[(PEOPLE.indexOf(model)+1)%PEOPLE.length];used.add(model);looks[id]=model}
 return looks;
}
export function preloadPeople(){for(const name of PEOPLE)useGLTF.preload(`${asset}/${name}.glb`)}

const folderAim={body:new THREE.Quaternion(),hand:new THREE.Quaternion(),at:new THREE.Vector3(),offset:new THREE.Vector3(),tilt:new THREE.Quaternion().setFromEuler(new THREE.Euler(-.08,0,.03)),read:new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.05,0,0))};
const glanceTmp={at:new THREE.Vector3(),dir:new THREE.Vector3(),fwd:new THREE.Vector3(),up:new THREE.Vector3(0,1,0),q:new THREE.Quaternion(),turn:new THREE.Quaternion(),parent:new THREE.Quaternion()};
export type Pose='typing'|'break'|'finished'|'stuck'|'waiting'|'still'|'standing'|'carrying'|'cheer'|'sip'|'reading'|'leanback'|'box';
export type Place={x:number;z:number;facing:number;pose:Pose};
export function poseForStatus(status:string):Pose{return ({working:'typing',idle:'break',done:'finished',blocked:'stuck',waiting:'waiting'} as Record<string,Pose>)[status]||'still'}
const seatedPoses=new Set<Pose>(['typing','break','finished','stuck','waiting','still','reading','leanback']);

type Rest={local:THREE.Quaternion;parent:THREE.Quaternion;parentInv:THREE.Quaternion;dir:THREE.Vector3|null;parentName:string|null};
type RigInfo={rest:Map<string,Rest>;order:string[];hipY:number;shin:number;ankle:number};
const AIM:Record<string,string>={upperarm_l:'lowerarm_l',upperarm_r:'lowerarm_r',lowerarm_l:'hand_l',lowerarm_r:'hand_r',hand_l:'middle_01_l',hand_r:'middle_01_r',thigh_l:'calf_l',thigh_r:'calf_r',calf_l:'foot_l',calf_r:'foot_r',foot_l:'ball_l',foot_r:'ball_r'};
const KEY=['pelvis','spine_01','spine_02','spine_03','neck_01','head','clavicle_l','clavicle_r','upperarm_l','upperarm_r','lowerarm_l','lowerarm_r','hand_l','hand_r','thigh_l','thigh_r','calf_l','calf_r','foot_l','foot_r'];
const identity=new THREE.Quaternion();
const infoCache=new WeakMap<THREE.Object3D,RigInfo>();

function rigInfo(scene:THREE.Object3D):RigInfo{
 const cached=infoCache.get(scene);if(cached)return cached;
 scene.updateMatrixWorld(true);
 const rootInv=scene.matrixWorld.clone().invert();
 const local=(object:THREE.Object3D)=>new THREE.Matrix4().multiplyMatrices(rootInv,object.matrixWorld);
 const worldQ=(object:THREE.Object3D)=>{const q=new THREE.Quaternion();local(object).decompose(new THREE.Vector3(),q,new THREE.Vector3());return q};
 const worldP=(object:THREE.Object3D)=>new THREE.Vector3().setFromMatrixPosition(local(object));
 const bones=new Map<string,THREE.Bone>();const order:string[]=[];
 scene.traverse(object=>{if((object as THREE.Bone).isBone&&!bones.has(object.name)){bones.set(object.name,object as THREE.Bone);order.push(object.name)}});
 const rest=new Map<string,Rest>();
 for(const name of order){
  const bone=bones.get(name)!;const parent=bone.parent?worldQ(bone.parent):new THREE.Quaternion();const child=bones.get(AIM[name]);
  rest.set(name,{local:bone.quaternion.clone(),parent,parentInv:parent.clone().invert(),dir:child?worldP(child).sub(worldP(bone)).normalize():null,parentName:bone.parent&&(bone.parent as THREE.Bone).isBone?bone.parent.name:null});
 }
 const at=(name:string)=>bones.get(name)?worldP(bones.get(name)!):new THREE.Vector3();
 const info={rest,order,hipY:at('thigh_l').y,shin:at('calf_l').distanceTo(at('foot_l')),ankle:at('foot_l').y};
 infoCache.set(scene,info);return info;
}

type Target={q:Map<string,THREE.Quaternion>;lift:number};
const v=new THREE.Vector3();const axis=new THREE.Quaternion();
function poseTarget(info:RigInfo,pose:Pose|'walk',time:number,seed:number,stride:number,carry=false,boxed=false):Target{
 const q=new Map<string,THREE.Quaternion>();
 const aim=(name:string,x:number,y:number,z:number,twist=0)=>{const rest=info.rest.get(name);if(!rest?.dir)return;v.set(x,y,z).normalize();const result=new THREE.Quaternion().setFromUnitVectors(rest.dir,v);if(twist)result.premultiply(axis.setFromAxisAngle(v,twist));q.set(name,result)};
 const rot=(name:string,x:number,y=0,z=0)=>q.set(name,new THREE.Quaternion().setFromEuler(new THREE.Euler(x,y,z,'YXZ')));
 const both=(fn:(side:1|-1,suffix:'l'|'r')=>void)=>{fn(1,'l');fn(-1,'r')};
 const t=time+seed*7.3;const breathe=Math.sin(t*1.7)*.012;
 const seated=pose!=='walk'&&seatedPoses.has(pose as Pose);
 if(seated)both((s,x)=>{aim(`thigh_${x}`,.13*s,-.1,1);aim(`calf_${x}`,.05*s,-1,.14);aim(`foot_${x}`,.05*s,-.25,1)});
 switch(pose){
  case 'typing':{
   const glance=Math.sin(t*.37)>.85?.35:0;
   rot('spine_01',.1+breathe);rot('spine_02',.14+breathe);rot('spine_03',.18);rot('neck_01',.2,glance*.5);rot('head',.14,glance);
   both((s,x)=>{const tap=Math.max(0,Math.sin(t*(s>0?11:9.6)+s))*.1;aim(`upperarm_${x}`,.26*s,-.8,.5);aim(`lowerarm_${x}`,-.3*s,-.22,1,-1.1*s);aim(`hand_${x}`,-.12*s,-.32-tap,1,-1.1*s)});
   break}
  case 'break':{
   const look=Math.sin(t*.21)*.25;
   rot('spine_01',.06+breathe);rot('spine_02',.1);rot('neck_01',.35,look*.2);rot('head',.45,look*.3);
   both((s,x)=>{aim(`upperarm_${x}`,.18*s,-1,.28);aim(`lowerarm_${x}`,-.45*s,.08,1,-.7*s);aim(`hand_${x}`,-.45*s,.1,1,-.7*s)});
   break}
  case 'finished':{
   rot('spine_01',-.16+breathe);rot('spine_02',-.18);rot('spine_03',-.12);rot('neck_01',-.05);rot('head',-.12,Math.sin(t*.3)*.2);
   both((s,x)=>{aim(`upperarm_${x}`,.62*s,.7,-.25);aim(`lowerarm_${x}`,-.85*s,.15,-.5);aim(`hand_${x}`,-.6*s,-.5,-.6)});
   both((s,x)=>{aim(`thigh_${x}`,.16*s,-.05,1);aim(`calf_${x}`,.08*s,-.8,.6)});
   break}
  case 'stuck':{
   const sigh=Math.sin(t*.8)*.04;
   rot('spine_01',.22+sigh);rot('spine_02',.28);rot('spine_03',.22);rot('neck_01',.3,0,-.1);rot('head',.25,.1,-.25);
   aim('upperarm_l',.1,-.45,.9);aim('lowerarm_l',-.3,.9,.3);aim('hand_l',-.3,.9,-.1);
   aim('upperarm_r',-.3,-.85,.42);aim('lowerarm_r',.25,-.1,1,.9);aim('hand_r',.1,-.3,1,.9);
   break}
  case 'waiting':{
   rot('spine_01',-.05+breathe);rot('spine_02',-.04);rot('neck_01',.05,.35);rot('head',0,.35);
   both((s,x)=>{aim(`upperarm_${x}`,.22*s,-1,.18);aim(`lowerarm_${x}`,-1*s,.12,.45,-.6*s);aim(`hand_${x}`,-1*s,.05,.2)});
   break}
  case 'still':{
   rot('spine_01',.02);rot('spine_02',.02);rot('neck_01',.1);rot('head',.05);
   both((s,x)=>{aim(`upperarm_${x}`,.2*s,-1,.18);aim(`lowerarm_${x}`,-.2*s,-.55,1,-.9*s);aim(`hand_${x}`,-.15*s,-.75,1,-.9*s)});
   break}
  case 'standing':case 'carrying':{
   const sway=Math.sin(t*.9)*.02;
   rot('pelvis',0,0,sway);rot('spine_01',breathe,0,-sway);rot('neck_01',.05);rot('head',.02,Math.sin(t*.25)*.2);
   aim('upperarm_l',.14,-1,.02);aim('lowerarm_l',.06,-1,.1);aim('hand_l',.05,-1,.05);
   if(pose==='carrying'){aim('upperarm_r',-.2,-1,.06);aim('lowerarm_r',-.12,-1,.16);aim('hand_r',-.1,-1,.12,-1.4)}
   else{aim('upperarm_r',-.14,-1,.02);aim('lowerarm_r',-.06,-1,.1);aim('hand_r',-.05,-1,.05)}
   both((s,x)=>{aim(`thigh_${x}`,.06*s,-1,0);aim(`calf_${x}`,.03*s,-1,-.02);aim(`foot_${x}`,.04*s,-.3,1)});
   break}
  case 'reading':{
   // Reading files: a stack of papers held up in both hands, eyes down on it, an occasional page turn.
   const turn=Math.max(0,Math.sin(t*.9))**8*.25;
   rot('spine_01',.08+breathe);rot('spine_02',.1);rot('neck_01',.25);rot('head',.22,Math.sin(t*.4)*.08);
   both((s,x)=>{aim(`upperarm_${x}`,.2*s,-.75,.62);aim(`lowerarm_${x}`,-.35*s,.45,1,-.9*s);aim(`hand_${x}`,-.4*s,.55,1-(s>0?turn:0),-.9*s)});
   break}
  case 'leanback':{
   // Waiting on tests or a build: leaning back, hands laced behind the head.
   rot('spine_01',-.22+breathe);rot('spine_02',-.2);rot('spine_03',-.1);rot('neck_01',-.08);rot('head',-.1,Math.sin(t*.3)*.15);
   both((s,x)=>{aim(`upperarm_${x}`,.75*s,.6,-.1);aim(`lowerarm_${x}`,-.7*s,.45,-.55);aim(`hand_${x}`,-.6*s,.1,-.8)});
   break}
  case 'box':{
   // Leaving the office: a cardboard box of desk things held in front with both hands.
   rot('spine_01',-.05+breathe);rot('neck_01',.12);rot('head',.18);
   both((s,x)=>{aim(`upperarm_${x}`,.2*s,-.85,.45);aim(`lowerarm_${x}`,-.25*s,-.15,1,-.4*s);aim(`hand_${x}`,-.35*s,-.1,1,-.4*s)});
   both((s,x)=>{aim(`thigh_${x}`,.06*s,-1,0);aim(`calf_${x}`,.03*s,-1,-.02);aim(`foot_${x}`,.04*s,-.3,1)});
   break}
  case 'cheer':{
   // A short celebration when a turn finishes: both arms up with a little bounce.
   const bounce=Math.abs(Math.sin(t*6))*.06;
   rot('spine_01',-.08+breathe);rot('spine_02',-.1);rot('neck_01',-.15);rot('head',-.2,Math.sin(t*3)*.15);
   both((s,x)=>{aim(`upperarm_${x}`,.38*s,1,.12+bounce);aim(`lowerarm_${x}`,.18*s,1,.05);aim(`hand_${x}`,.12*s,1,0)});
   both((s,x)=>{aim(`thigh_${x}`,.06*s,-1,0);aim(`calf_${x}`,.03*s,-1,-.02);aim(`foot_${x}`,.04*s,-.3,1)});
   break}
  case 'sip':{
   // Coffee break: cup in the right hand, the left hand talking, head turning to whoever is near.
   const talk=Math.sin(t*2.3);const turn=Math.sin(t*.35)*.45;
   rot('spine_01',breathe);rot('neck_01',.04,turn*.5);rot('head',.02,turn);
   aim('upperarm_r',-.25,-1,.35);aim('lowerarm_r',.15,.25,1,-1.1);aim('hand_r',.1,.35,1,-1.1);
   aim('upperarm_l',.3,-1,.3+talk*.12);aim('lowerarm_l',-.1,-.15+talk*.25,1,.6);aim('hand_l',-.1,-.1+talk*.3,1,.6);
   both((s,x)=>{aim(`thigh_${x}`,.06*s,-1,0);aim(`calf_${x}`,.03*s,-1,-.02);aim(`foot_${x}`,.04*s,-.3,1)});
   break}
  case 'walk':{
   const phase=stride*Math.PI*2/1.3;
   rot('spine_01',.04,Math.sin(phase)*.06);rot('neck_01',.02);rot('head',0,-Math.sin(phase)*.05);
   both((s,x)=>{const swing=Math.sin(phase+(s>0?0:Math.PI));const lift=Math.max(0,Math.cos(phase+(s>0?0:Math.PI)));
    aim(`thigh_${x}`,.06*s,-1,.42*swing);aim(`calf_${x}`,.03*s,-1,.42*swing-.55*lift);aim(`foot_${x}`,.04*s,-.25,1);
    aim(`upperarm_${x}`,.14*s,-1,-.32*swing);aim(`lowerarm_${x}`,.06*s,-1,-.32*swing+.28);aim(`hand_${x}`,.05*s,-1,-.3*swing+.25)});
   if(carry){aim('upperarm_r',-.2,-1,.06);aim('lowerarm_r',-.12,-1,.16);aim('hand_r',-.1,-1,.12,-1.4)}
   if(boxed)both((s,x)=>{aim(`upperarm_${x}`,.2*s,-.85,.45);aim(`lowerarm_${x}`,-.25*s,-.15,1,-.4*s);aim(`hand_${x}`,-.35*s,-.1,1,-.4*s)});
   break}
 }
 // Fill unspecified key bones so every pose blends over the same set.
 const effective=new Map<string,THREE.Quaternion>();
 for(const name of info.order){const rest=info.rest.get(name)!;const own=q.get(name);const inherited=rest.parentName?effective.get(rest.parentName):undefined;const value=own||inherited||identity;effective.set(name,value);if(!own&&KEY.includes(name))q.set(name,value.clone())}
 const lift=seated?(info.ankle+info.shin)-info.hipY+.02:pose==='walk'?Math.abs(Math.sin(stride*Math.PI*2/1.3))*.025:0;
 return {q,lift};
}

function applyPose(bones:Map<string,THREE.Bone>,info:RigInfo,current:Map<string,THREE.Quaternion>){
 const effective=new Map<string,THREE.Quaternion>();const tmp=new THREE.Quaternion();
 for(const name of info.order){
  const rest=info.rest.get(name)!;const bone=bones.get(name);if(!bone)continue;
  const parent=rest.parentName?effective.get(rest.parentName)||identity:identity;const own=current.get(name)||parent;effective.set(name,own);
  tmp.copy(parent).invert().multiply(own);
  bone.quaternion.copy(rest.parentInv).multiply(tmp).multiply(rest.parent).multiply(rest.local);
 }
}

const clothTints=['#ffffff','#9fb0c8','#c9c1b3','#8a8f96','#b89a8e','#a7b59c','#d8cbb6','#7f8aa3'];
const hairTints=['#ffffff','#6b4a35','#3a2a20','#c9a77a','#9a9a9a','#8a5a3a'];
function tuneMaterials(root:THREE.Object3D,seed=0){
 root.traverse(object=>{
  const mesh=object as THREE.Mesh;if(!mesh.isMesh)return;
  // People are grounded by their contact shadow; drawing every skinned mesh again into the shadow map cost ~40% of the frame.
  mesh.castShadow=false;mesh.receiveShadow=true;mesh.frustumCulled=false;mesh.raycast=()=>{};
  const name=(mesh.name+' '+(Array.isArray(mesh.material)?'':mesh.material.name)).toLowerCase();
  const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
  mesh.material=materials.map(source=>{const base=source as THREE.MeshStandardMaterial;const material=new THREE.MeshPhysicalMaterial();THREE.MeshStandardMaterial.prototype.copy.call(material,base);
   const cutout=/eyebrow|eyelash|hair|short0|long0|bob0|braid|ponytail|afro/.test(name);
   material.transparent=false;material.depthWrite=true;material.alphaTest=cutout?.45:0;material.opacity=1;
   if(cutout)material.side=THREE.DoubleSide;
   const hair=/hair|short0|long0|bob0|braid|ponytail|afro/.test(name);const clothing=!cutout&&!/body|skin|eye|low-poly|teeth|tongue|shoe|boot|flat/.test(name);
   if(hair)material.color.multiply(new THREE.Color(hairTints[Math.floor(seed*97)%hairTints.length]));
   if(clothing)material.color.multiply(new THREE.Color(clothTints[Math.floor(seed*131)%clothTints.length]));
   material.roughness=/body|skin/.test(name)?.52:cutout?.7:.82;material.metalness=0;material.envMapIntensity=.7;
   // Realism: skin gets a soft warm sheen and a weak specular (no plastic shine); cloth gets fibre sheen;
   // hair, brows and lashes use alpha-to-coverage so their cut-out edges are antialiased, not jagged.
   if(/body|skin/.test(name)){material.sheen=.35;material.sheenRoughness=.6;material.sheenColor=new THREE.Color('#ffb59a');material.specularIntensity=.45;material.roughness=.5}
   else if(clothing){material.sheen=.3;material.sheenRoughness=.9;material.sheenColor=material.color.clone().multiplyScalar(.6);material.specularIntensity=.2}
   if(cutout){material.alphaToCoverage=true;material.alphaTest=.2;material.specularIntensity=.3}
   if(/eye|low-poly/.test(name)&&!cutout){material.roughness=.25;material.clearcoat=.6;material.clearcoatRoughness=.1;material.envMapIntensity=.4}
   return material})[0];
 });
}

// A soft radial shadow under each person grounds them on the floor (shadow maps alone leave them floating).
let contactTexture:THREE.Texture|null=null;
function contactShadow(){
 if(contactTexture)return contactTexture;
 const canvas=document.createElement('canvas');canvas.width=canvas.height=128;const context=canvas.getContext('2d')!;
 const gradient=context.createRadialGradient(64,64,4,64,64,62);gradient.addColorStop(0,'rgba(0,0,0,.75)');gradient.addColorStop(.45,'rgba(0,0,0,.35)');gradient.addColorStop(1,'rgba(0,0,0,0)');
 context.fillStyle=gradient;context.fillRect(0,0,128,128);contactTexture=new THREE.CanvasTexture(canvas);return contactTexture;
}
export type PersonProps={id:string;model:string;place:Place;route:(from:THREE.Vector3,to:Place)=>THREE.Vector3[];action?:string;onClick?:()=>void;reducedMotion:boolean;children?:ReactNode;label?:ReactNode;labelY?:number};

export function Person({id,model,place,route,action,onClick,reducedMotion,label,labelY=2.12}:PersonProps){
 const gltf=useGLTF(`${asset}/${model}.glb`);
 const info=useMemo(()=>rigInfo(gltf.scene),[gltf.scene]);
 const seed=useMemo(()=>{let hash=0;for(const char of id)hash=(hash*31+char.charCodeAt(0))|0;return (hash>>>0)%1000/1000},[id]);
 const {figure,bones,phone,folder,cup}=useMemo(()=>{
  const figure=cloneRig(gltf.scene);tuneMaterials(figure,seed);
  const bones=new Map<string,THREE.Bone>();figure.traverse(object=>{if((object as THREE.Bone).isBone)bones.set(object.name,object as THREE.Bone)});
  const phone=new THREE.Mesh(new THREE.BoxGeometry(.075,.15,.009),new THREE.MeshStandardMaterial({color:'#15191c',roughness:.25,metalness:.6}));
  const folder=new THREE.Mesh(new THREE.BoxGeometry(.24,.31,.018),new THREE.MeshStandardMaterial({color:'#e8dfcc',roughness:.8}));
  const cup=new THREE.Mesh(new THREE.CylinderGeometry(.038,.03,.1,14),new THREE.MeshStandardMaterial({color:'#f3efe6',roughness:.35}));
  for(const item of [phone,folder,cup]){item.castShadow=true;item.visible=false;item.raycast=()=>{}}
  return {figure,bones,phone,folder,cup};
 },[gltf.scene,seed]);
 useEffect(()=>{
  const hand=bones.get('hand_r');if(!hand)return;
  const scale=new THREE.Vector3();hand.getWorldScale(scale);const inverse=1/Math.max(scale.x,1e-4);
  phone.scale.setScalar(inverse);folder.scale.setScalar(inverse);cup.scale.setScalar(inverse);cup.position.set(0,.1*inverse,.04*inverse);phone.position.set(0,.1*inverse,.035*inverse);phone.rotation.set(0,0,0);folder.position.set(.02*inverse,.12*inverse,.05*inverse);
  hand.add(phone,folder,cup);
  return()=>{hand.remove(phone,folder,cup);cup.geometry.dispose();(cup.material as THREE.Material).dispose();phone.geometry.dispose();(phone.material as THREE.Material).dispose();folder.geometry.dispose();(folder.material as THREE.Material).dispose()};
 },[bones,phone,folder,cup]);
 const group=useRef<THREE.Group>(null);const lift=useRef<THREE.Group>(null);const {camera}=useThree();
 const state=useRef({position:new THREE.Vector3(place.x,0,place.z),facing:place.facing,path:[] as THREE.Vector3[],stride:0,current:new Map<string,THREE.Quaternion>(),glance:0,lift:0,key:'',initialized:false});
 const placeKey=`${place.x.toFixed(2)}:${place.z.toFixed(2)}`;
 useEffect(()=>{
  const s=state.current;
  if(!s.initialized||reducedMotion){s.position.set(place.x,0,place.z);s.facing=place.facing;s.path=[];s.initialized=true;return}
  if(s.key!==placeKey)s.path=route(s.position.clone(),place);
  s.key=placeKey;
 },[placeKey,reducedMotion]);// eslint-disable-line react-hooks/exhaustive-deps
 useFrame(({clock},delta)=>{
  const s=state.current;const dt=Math.min(delta,.05);
  let walking=false;
  if(s.path.length){
   const next=s.path[0];const dx=next.x-s.position.x,dz=next.z-s.position.z;const distance=Math.hypot(dx,dz);const step=1.35*dt;
   if(distance<=step){s.position.set(next.x,0,next.z);s.path.shift();s.stride+=distance}else{s.position.x+=dx/distance*step;s.position.z+=dz/distance*step;s.stride+=step}
   const heading=Math.atan2(dx,dz);let turn=heading-s.facing;turn=Math.atan2(Math.sin(turn),Math.cos(turn));s.facing+=turn*Math.min(1,dt*9);walking=true;
  }else{let turn=place.facing-s.facing;turn=Math.atan2(Math.sin(turn),Math.cos(turn));s.facing+=turn*Math.min(1,dt*5)}
  const pose=walking?'walk':place.pose;
  const target=poseTarget(info,pose,reducedMotion?0:clock.elapsedTime,seed,s.stride,place.pose==='carrying',place.pose==='box');
  const blend=s.current.size?1-Math.exp(-dt*(walking?12:5)):1;
  for(const [name,value] of target.q){const now=s.current.get(name);if(now)now.slerp(value,blend);else s.current.set(name,value.clone())}
  s.lift+=(target.lift-s.lift)*(s.current.size?Math.min(1,dt*6):1);
  applyPose(bones,info,s.current);
  // Coworkers glance at you: when you come close, the head turns toward the camera (limited, eased), then back.
  const head=bones.get('head');
  if(head&&head.parent&&group.current){
   head.getWorldPosition(glanceTmp.at);const toCamera=glanceTmp.dir.subVectors(camera.position,glanceTmp.at);const distance=toCamera.length();
   const forward=glanceTmp.fwd.set(Math.sin(s.facing),0,Math.cos(s.facing));
   let yaw=Math.atan2(forward.x*toCamera.z-forward.z*toCamera.x,forward.x*toCamera.x+forward.z*toCamera.z);yaw=-yaw;
   const wanted=!walking&&!reducedMotion&&distance<3.2&&Math.abs(yaw)<1.9&&!['cheer','box'].includes(place.pose)?THREE.MathUtils.clamp(yaw,-.75,.75):0;
   s.glance+=(wanted-s.glance)*Math.min(1,dt*3.5);
   if(Math.abs(s.glance)>.01){head.getWorldQuaternion(glanceTmp.q);glanceTmp.turn.setFromAxisAngle(glanceTmp.up,s.glance);glanceTmp.q.premultiply(glanceTmp.turn);head.parent.getWorldQuaternion(glanceTmp.parent);head.quaternion.copy(glanceTmp.parent.invert().multiply(glanceTmp.q))}
  }
  phone.visible=!walking&&place.pose==='break';cup.visible=place.pose==='sip';if(cup.visible&&cup.parent){cup.parent.getWorldQuaternion(folderAim.hand);cup.quaternion.copy(folderAim.hand.invert())}folder.visible=place.pose==='carrying'||(!walking&&place.pose==='reading');
  // The hand bone holds the folder edge-on (it read as a stick). Turn its face toward whoever the person faces, tilted back like a held file.
  // Carried like a real file: hanging beside the thigh, pinched at its top edge between thumb and fingers, face out.
  if(folder.visible&&group.current&&folder.parent&&place.pose==='reading'&&!walking){
   const hand=folder.parent;group.current.getWorldQuaternion(folderAim.body);hand.getWorldQuaternion(folderAim.hand);
   folderAim.at.set(0,1.02+s.lift,.36);group.current.localToWorld(folderAim.at);hand.worldToLocal(folderAim.at);folder.position.copy(folderAim.at);
   folder.quaternion.copy(folderAim.hand.invert()).multiply(folderAim.body).multiply(folderAim.read);
  }else if(folder.visible&&group.current&&folder.parent){
   const hand=folder.parent;group.current.getWorldQuaternion(folderAim.body);hand.getWorldQuaternion(folderAim.hand);hand.getWorldPosition(folderAim.at);
   const side=Math.sign(group.current.worldToLocal(folderAim.at.clone()).x)||-1;
   folderAim.offset.set(side*.01,-.19,.085).applyQuaternion(folderAim.body);
   hand.worldToLocal(folderAim.at.add(folderAim.offset));folder.position.copy(folderAim.at);
   folder.quaternion.copy(folderAim.hand.invert()).multiply(folderAim.body).multiply(folderAim.tilt)}
  if(group.current){group.current.position.copy(s.position);group.current.rotation.y=s.facing;group.current.visible=camera.position.distanceTo(s.position)<18}
  if(lift.current)lift.current.position.y=s.lift;
 });
 return <group ref={group} userData={action?{action}:undefined} onClick={onClick?event=>{event.stopPropagation();onClick()}:undefined} onPointerOver={onClick?()=>{document.body.style.cursor='pointer'}:undefined} onPointerOut={onClick?()=>{document.body.style.cursor='auto'}:undefined}>
  <group ref={lift}><primitive object={figure}/></group>
  {place.pose==='box'&&<group position={[0,1.02,.36]}><mesh castShadow><boxGeometry args={[.46,.28,.34]}/><meshStandardMaterial color="#b98a55" roughness={.9}/></mesh><mesh position={[.12,.2,-.04]}><sphereGeometry args={[.1,10,8]}/><meshStandardMaterial color="#4f7a45" roughness={.8}/></mesh><mesh position={[-.1,.18,.02]} rotation={[0,0,.2]}><boxGeometry args={[.12,.16,.02]}/><meshStandardMaterial color="#2f2a24"/></mesh><mesh position={[-.02,.16,-.08]}><cylinderGeometry args={[.04,.035,.09,10]}/><meshStandardMaterial color="#f3efe6"/></mesh></group>}
  <mesh position={[0,.012,0]} rotation={[-Math.PI/2,0,0]} renderOrder={1}><planeGeometry args={[1.1,1.1]}/><meshBasicMaterial map={contactShadow()} transparent depthWrite={false} opacity={.55} color="#000000"/></mesh>
  <mesh position={[0,seatedPoses.has(place.pose)?.7:.95,0]} scale={seatedPoses.has(place.pose)?[1,.72,1]:[1,1,1]} userData={action?{action}:undefined}><boxGeometry args={[.62,1.9,.5]}/><meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false}/></mesh>
  {label&&<Billboard position={[0,labelY,0]} scale={.72}>{label}</Billboard>}
 </group>;
}
