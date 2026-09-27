// Optional synthesized office ambience: a quiet room tone and keyboard ticks from working desks.
// Nothing plays until the owner turns sound on; no audio files are bundled.
export type SoundSource={x:number;z:number};
export class OfficeSound{
 private context:AudioContext|null=null;private master:GainNode|null=null;private typing:GainNode|null=null;private timer=0;private level=0;
 start(){
  if(this.context)return;
  const context=new AudioContext();this.context=context;
  const master=context.createGain();master.gain.value=.5;master.connect(context.destination);this.master=master;
  const length=context.sampleRate*2;const buffer=context.createBuffer(1,length,context.sampleRate);const data=buffer.getChannelData(0);
  let last=0;for(let i=0;i<length;i++){const white=Math.random()*2-1;last=(last+.02*white)/1.02;data[i]=last*3}
  const tone=context.createBufferSource();tone.buffer=buffer;tone.loop=true;
  const filter=context.createBiquadFilter();filter.type='lowpass';filter.frequency.value=420;
  const toneGain=context.createGain();toneGain.gain.value=.05;
  tone.connect(filter).connect(toneGain).connect(master);tone.start();
  const typing=context.createGain();typing.gain.value=0;typing.connect(master);this.typing=typing;
  const tick=()=>{
   if(!this.context||!this.typing)return;
   if(this.level>.01){
    const now=this.context.currentTime;const click=this.context.createBufferSource();const size=Math.floor(this.context.sampleRate*.012);const clickBuffer=this.context.createBuffer(1,size,this.context.sampleRate);const samples=clickBuffer.getChannelData(0);
    for(let i=0;i<size;i++)samples[i]=(Math.random()*2-1)*Math.exp(-i/(size/6));
    const band=this.context.createBiquadFilter();band.type='bandpass';band.frequency.value=2200+Math.random()*1800;band.Q.value=1.2;
    const gain=this.context.createGain();gain.gain.value=.25+Math.random()*.25;
    click.buffer=clickBuffer;click.connect(band).connect(gain).connect(this.typing);click.start(now);
   }
   this.timer=window.setTimeout(tick,60+Math.random()*(Math.random()<.1?420:140));
  };
  tick();
 }
 // Called with the listener position; loudness follows the nearest working desk.
 update(x:number,z:number,sources:SoundSource[]){
  const nearest=sources.reduce((best,source)=>Math.min(best,Math.hypot(source.x-x,source.z-z)),Infinity);
  this.level=Number.isFinite(nearest)?Math.max(0,1-nearest/9)**2:0;
  if(this.typing&&this.context)this.typing.gain.setTargetAtTime(this.level*.5,this.context.currentTime,.2);
 }
 stop(){window.clearTimeout(this.timer);this.context?.close();this.context=null;this.master=null;this.typing=null}
}
