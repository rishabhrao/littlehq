// Optional synthesized office sound: room tone, keyboards near working desks, footsteps while walking, birds by day
// and crickets at night outside, plus one-shot cues (ding, gong, coffee machine, cheer). Nothing plays until the owner
// turns sound on; no audio files are bundled.
export type SoundSource={x:number;z:number};
export class OfficeSound{
 private context:AudioContext|null=null;private master:GainNode|null=null;private typing:GainNode|null=null;private outside:GainNode|null=null;
 private timer=0;private natureTimer=0;private level=0;private stepAt=0;
 start(){
  if(this.context)return;
  const context=new AudioContext();this.context=context;
  const master=context.createGain();master.gain.value=.5;master.connect(context.destination);this.master=master;
  const tone=context.createBufferSource();tone.buffer=this.noise(2,.02);tone.loop=true;
  const filter=context.createBiquadFilter();filter.type='lowpass';filter.frequency.value=420;
  const toneGain=context.createGain();toneGain.gain.value=.05;
  tone.connect(filter).connect(toneGain).connect(master);tone.start();
  const typing=context.createGain();typing.gain.value=0;typing.connect(master);this.typing=typing;
  const outside=context.createGain();outside.gain.value=.06;outside.connect(master);this.outside=outside;
  const tick=()=>{
   if(!this.context||!this.typing)return;
   if(this.level>.01)this.click(this.typing,2200+Math.random()*1800,.25+Math.random()*.25,.012);
   this.timer=window.setTimeout(tick,60+Math.random()*(Math.random()<.1?420:140));
  };
  tick();this.nature();
 }
 // Called with the listener position; loudness follows the nearest working desk. Moving plays soft footsteps.
 update(x:number,z:number,sources:SoundSource[],moving=false){
  const nearest=sources.reduce((best,source)=>Math.min(best,Math.hypot(source.x-x,source.z-z)),Infinity);
  this.level=Number.isFinite(nearest)?Math.max(0,1-nearest/9)**2:0;
  if(this.typing&&this.context)this.typing.gain.setTargetAtTime(this.level*.5,this.context.currentTime,.2);
  if(moving&&this.master&&this.context&&this.context.currentTime-this.stepAt>.42){this.stepAt=this.context.currentTime;this.click(this.master,220+Math.random()*60,.35,.06)}
 }
 // Someone needs you: two soft rising notes.
 ding(){this.bell([880,1320],.18,.9)}
 // The merge gong: a low inharmonic strike with a long decay.
 gong(){this.bell([98,196*1.47,261*1.73,392*2.05],.5,5.5)}
 // A finished turn: a short bright chord.
 cheer(){this.bell([523,659,784],.12,1.2)}
 // Coffee machine: a grind, then a gurgle.
 coffee(){
  const context=this.context,master=this.master;if(!context||!master)return;
  const grind=context.createBufferSource();grind.buffer=this.noise(1.4,.5);
  const band=context.createBiquadFilter();band.type='bandpass';band.frequency.value=900;band.Q.value=.8;
  const gain=context.createGain();gain.gain.setValueAtTime(.0001,context.currentTime);gain.gain.exponentialRampToValueAtTime(.25,context.currentTime+.1);gain.gain.exponentialRampToValueAtTime(.0001,context.currentTime+1.4);
  grind.connect(band).connect(gain).connect(master);grind.start();
  for(let i=0;i<9;i++)window.setTimeout(()=>this.click(master,300+Math.random()*200,.3,.05),1500+i*140+Math.random()*80);
 }
 stop(){window.clearTimeout(this.timer);window.clearTimeout(this.natureTimer);this.context?.close();this.context=null;this.master=null;this.typing=null;this.outside=null}
 private noise(seconds:number,smooth:number){
  const context=this.context!;const length=Math.floor(context.sampleRate*seconds);const buffer=context.createBuffer(1,length,context.sampleRate);const data=buffer.getChannelData(0);
  let last=0;for(let i=0;i<length;i++){const white=Math.random()*2-1;last=(last+smooth*white)/(1+smooth);data[i]=last*3}
  return buffer;
 }
 private click(target:AudioNode,frequency:number,level:number,seconds:number){
  const context=this.context;if(!context)return;
  const size=Math.floor(context.sampleRate*seconds);const buffer=context.createBuffer(1,size,context.sampleRate);const samples=buffer.getChannelData(0);
  for(let i=0;i<size;i++)samples[i]=(Math.random()*2-1)*Math.exp(-i/(size/6));
  const source=context.createBufferSource();source.buffer=buffer;
  const band=context.createBiquadFilter();band.type='bandpass';band.frequency.value=frequency;band.Q.value=1.2;
  const gain=context.createGain();gain.gain.value=level;source.connect(band).connect(gain).connect(target);source.start();
 }
 private bell(partials:number[],level:number,seconds:number){
  const context=this.context,master=this.master;if(!context||!master)return;const now=context.currentTime;
  partials.forEach((frequency,index)=>{
   const osc=context.createOscillator();osc.type='sine';osc.frequency.value=frequency;
   const gain=context.createGain();gain.gain.setValueAtTime(.0001,now+index*.03);gain.gain.exponentialRampToValueAtTime(level/(index+1),now+index*.03+.02);gain.gain.exponentialRampToValueAtTime(.0001,now+seconds);
   osc.connect(gain).connect(master);osc.start(now+index*.03);osc.stop(now+seconds+.1);
  });
 }
 // Birds chirp in daylight, crickets after dark, following the Mac's clock.
 private nature(){
  const context=this.context,outside=this.outside;if(!context||!outside)return;
  const hour=new Date().getHours();const night=hour<6||hour>=20;const now=context.currentTime;
  if(night){for(let i=0;i<3;i++){const osc=context.createOscillator();osc.frequency.value=4400+Math.random()*300;const gain=context.createGain();gain.gain.setValueAtTime(.0001,now+i*.07);gain.gain.exponentialRampToValueAtTime(.08,now+i*.07+.01);gain.gain.exponentialRampToValueAtTime(.0001,now+i*.07+.05);osc.connect(gain).connect(outside);osc.start(now+i*.07);osc.stop(now+i*.07+.06)}}
  else{const osc=context.createOscillator();const start=2600+Math.random()*1400;osc.frequency.setValueAtTime(start,now);osc.frequency.exponentialRampToValueAtTime(start*1.5,now+.12);osc.frequency.exponentialRampToValueAtTime(start*.9,now+.22);const gain=context.createGain();gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(.12,now+.03);gain.gain.exponentialRampToValueAtTime(.0001,now+.24);osc.connect(gain).connect(outside);osc.start(now);osc.stop(now+.26)}
  this.natureTimer=window.setTimeout(()=>this.nature(),(night?900:2200)+Math.random()*(night?1500:5000));
 }
}
