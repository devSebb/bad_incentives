import type { Cue } from "./cues";

export type AudioCtor=new()=>AudioContext;

/** The Web Audio constructor, or null during SSR or in a browser without Web Audio. */
export function audioConstructor():AudioCtor|null {
  if(typeof window==="undefined")return null;
  const w=window as unknown as {AudioContext?:AudioCtor;webkitAudioContext?:AudioCtor};
  return w.AudioContext??w.webkitAudioContext??null;
}

/** No single cue's envelope exceeds this gain. */
export const PEAK=.06;
export const RAIN_BED_GAIN=.012;

type Tone={delay?:number;type?:OscillatorType;glide?:number};
type Hiss={delay?:number;attack?:number;glide?:number};
export type SoundOp="start"|"suspend"|"resume"|"close";
export type SoundFailure=(op:SoundOp,error:unknown)=>void;

/** Logs a Web Audio failure once per occurrence; the caller then turns sound off. */
export function reportSoundFailure(op:SoundOp,error:unknown) {
  console.warn(`[sound] audio ${op} failed; sound is now off.`,error);
}
/** `stop()` on a node that never started (or, in older engines, already stopped) throws InvalidStateError. */
const notStarted=(error:unknown)=>typeof error==="object"&&error!==null&&(error as {name?:unknown}).name==="InvalidStateError";
/** Runs a context operation synchronously (resume must stay inside the click); a throw or rejection goes to `onError`. */
const attempt=(run:()=>Promise<void>,onError:(error:unknown)=>void)=>new Promise<void>(resolve=>resolve(run())).catch(onError);

/** Synthesised cues on one AudioContext. Built only from the sound toggle's click. */
export class SoundEngine {
  readonly ctx:AudioContext;
  /** Set once a context operation has failed; the engine then stays silent. */
  failed=false;
  private master:GainNode;
  private noise:AudioBuffer;
  private live=new Map<AudioScheduledSourceNode,AudioNode[]>();
  private bed:{src:AudioBufferSourceNode;gain:GainNode}|null=null;
  private suspended=false;
  private readonly onFailure?:SoundFailure;

  /** Throws if the context or its first nodes cannot be built; a context that was created is closed again first. */
  constructor(Ctor:AudioCtor,onFailure?:SoundFailure) {
    this.onFailure=onFailure;
    const ctx=new Ctor();
    try{
      this.master=ctx.createGain();this.master.gain.value=1;this.master.connect(ctx.destination);
      const rate=ctx.sampleRate,buffer=ctx.createBuffer(1,rate,rate),data=buffer.getChannelData(0);
      let seed=0x2f6b;
      for(let i=0;i<data.length;i++){seed=(Math.imul(seed,1103515245)+12345)>>>0;data[i]=seed/2147483648-1;}
      this.noise=buffer;
    }catch(error){
      void attempt(()=>ctx.close(),e=>reportSoundFailure("close",e));
      throw error;
    }
    this.ctx=ctx;
  }

  get running() {return this.ctx.state==="running";}
  /** Running, not suspended by us and not failed: the only state in which anything is scheduled. */
  private get active() {return this.running&&!this.suspended&&!this.failed;}

  private fail(op:SoundOp,error:unknown) {
    this.failed=true;
    reportSoundFailure(op,error);
    this.onFailure?.(op,error);
  }
  /** Runs a context promise; a throw or a rejection is reported and marks the engine failed. */
  private call(op:SoundOp,run:()=>Promise<void>) {
    return attempt(run,e=>this.fail(op,e));
  }
  private stopNow(src:AudioScheduledSourceNode) {
    try{src.stop();}
    catch(error){if(!notStarted(error))console.error("[sound] stopping a cue failed.",error);}
  }
  /** Stops and disconnects every live source, including notes scheduled to start later. */
  private stopAll() {
    this.bed=null;
    for(const src of [...this.live.keys()]){this.stopNow(src);this.release(src);}
  }

  private track(src:AudioScheduledSourceNode,nodes:AudioNode[]) {
    this.live.set(src,nodes);
    src.onended=()=>this.release(src);
  }
  private release(src:AudioScheduledSourceNode) {
    const nodes=this.live.get(src);if(!nodes)return;
    this.live.delete(src);src.onended=null;src.disconnect();nodes.forEach(n=>n.disconnect());
  }
  private envelope(gain:GainNode,at:number,peak:number,attack:number,decay:number) {
    const g=gain.gain;
    g.setValueAtTime(0,at);g.linearRampToValueAtTime(Math.min(PEAK,peak),at+attack);
    g.exponentialRampToValueAtTime(.0001,at+attack+decay);
  }
  private tone(freq:number,peak:number,decay:number,{delay=0,type="sine",glide}:Tone={}) {
    const at=this.ctx.currentTime+delay,osc=this.ctx.createOscillator(),gain=this.ctx.createGain();
    osc.type=type;osc.frequency.setValueAtTime(freq,at);
    if(glide)osc.frequency.exponentialRampToValueAtTime(glide,at+decay);
    this.envelope(gain,at,peak,.006,decay);
    osc.connect(gain);gain.connect(this.master);
    osc.start(at);osc.stop(at+decay+.05);this.track(osc,[gain]);
  }
  private hiss(peak:number,decay:number,type:BiquadFilterType,freq:number,{delay=0,attack=.008,glide}:Hiss={}) {
    const at=this.ctx.currentTime+delay,src=this.ctx.createBufferSource(),filter=this.ctx.createBiquadFilter(),gain=this.ctx.createGain();
    src.buffer=this.noise;filter.type=type;filter.Q.value=.8;filter.frequency.setValueAtTime(freq,at);
    if(glide)filter.frequency.exponentialRampToValueAtTime(glide,at+attack+decay);
    this.envelope(gain,at,peak,attack,decay);
    src.connect(filter);filter.connect(gain);gain.connect(this.master);
    src.start(at);src.stop(at+attack+decay+.05);this.track(src,[filter,gain]);
  }

  play(cue:Cue) {
    if(!this.active)return;
    switch(cue){
      case "pickup":this.tone(1760,.022,.05,{type:"triangle"});break;
      case "delivered":this.tone(880,.04,.32);this.tone(1318.5,.034,.42,{delay:.075});break;
      case "damaged":this.tone(150,.055,.22,{glide:62});this.hiss(.024,.12,"lowpass",420);break;
      case "splash":this.hiss(.05,.38,"bandpass",1400,{glide:380});break;
      case "stranded":this.tone(110,.04,.65,{type:"triangle",glide:78});break;
      case "rainStart":this.hiss(.03,.9,"lowpass",600,{attack:.45,glide:2400});break;
      case "rainEnd":this.hiss(.03,.8,"lowpass",2200,{attack:.05,glide:500});break;
    }
  }

  /** A low, filtered noise bed while it rains. Idempotent; safe to call every frame. */
  setRain(on:boolean) {
    if(on===(this.bed!==null))return;
    if(!on){this.stopBed();return;}
    if(!this.active)return;
    const at=this.ctx.currentTime,src=this.ctx.createBufferSource(),low=this.ctx.createBiquadFilter(),high=this.ctx.createBiquadFilter(),gain=this.ctx.createGain();
    src.buffer=this.noise;src.loop=true;
    low.type="lowpass";low.frequency.value=1300;high.type="highpass";high.frequency.value=280;
    gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(RAIN_BED_GAIN,at+1.6);
    src.connect(low);low.connect(high);high.connect(gain);gain.connect(this.master);
    src.start(at);this.track(src,[low,high,gain]);this.bed={src,gain};
  }
  private stopBed() {
    const bed=this.bed;if(!bed)return;
    this.bed=null;
    if(!this.active){this.stopNow(bed.src);this.release(bed.src);return;}
    const at=this.ctx.currentTime;
    bed.gain.gain.cancelScheduledValues(at);bed.gain.gain.setValueAtTime(bed.gain.gain.value,at);
    bed.gain.gain.linearRampToValueAtTime(0,at+.8);bed.src.stop(at+.85);
  }

  /** Mute, hidden tab or inactive world: drops every live and pending cue so nothing plays late on resume. */
  suspend() {
    this.suspended=true;
    this.stopAll();
    return this.ctx.state==="running"?this.call("suspend",()=>this.ctx.suspend()):Promise.resolve();
  }
  resume() {
    this.suspended=false;
    return this.failed||this.ctx.state==="closed"?Promise.resolve():this.call("resume",()=>this.ctx.resume());
  }
  close() {
    this.suspended=true;
    this.stopAll();
    this.master.disconnect();
    return this.ctx.state==="closed"?Promise.resolve():this.call("close",()=>this.ctx.close());
  }
}

/**
 * Muted by default. Holds no AudioContext until `toggle()` runs inside the user's click; after that it only
 * suspends, resumes and finally closes that one context.
 */
export class SoundSwitch {
  engine:SoundEngine|null=null;
  on=false;
  /** Why sound stopped working (shown in the disabled toggle's tooltip), or null. */
  failure:string|null=null;
  private awake=true;
  private readonly Ctor:AudioCtor|null;
  private readonly listeners=new Set<()=>void>();
  constructor(Ctor:AudioCtor|null=audioConstructor()) {this.Ctor=Ctor;}
  get supported() {return this.Ctor!==null&&this.failure===null;}
  /** For useSyncExternalStore: notified when sound becomes unavailable. */
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};};
  /** Call only from the toggle's click handler. Returns the new on/off state; never throws. */
  toggle() {
    if(!this.supported||!this.Ctor)return false;
    try{
      this.on=!this.on;
      if(this.on){
        if(!this.engine){const engine=new SoundEngine(this.Ctor,(op,e)=>this.disable(engine,op,e));this.engine=engine;}
        if(this.awake)void this.engine.resume();
      }else void this.engine?.suspend();
    }catch(error){
      reportSoundFailure("start",error);
      this.disable(this.engine,"start",error);
    }
    return this.on;
  }
  /** False while the world is inactive, the tab is hidden or the shift view unmounts: drops every cue and suspends. */
  setAwake(awake:boolean) {
    this.awake=awake;
    if(!awake)void this.engine?.suspend();
    else if(this.on)void this.engine?.resume();
  }
  play(cue:Cue) {if(this.on&&this.awake)this.engine?.play(cue);}
  rain(on:boolean) {this.engine?.setRain(this.on&&this.awake&&on);}
  dispose() {const engine=this.engine;this.engine=null;this.on=false;void engine?.close();}

  /** Turns sound off for good after a failure of the current engine (a disposed engine's failure is only logged). */
  private disable(engine:SoundEngine|null,op:SoundOp,error:unknown) {
    if(engine!==this.engine||this.failure!==null)return;
    const detail=error instanceof Error&&error.message?` (${error.message})`:"";
    this.failure=`Sound stopped: the browser's audio ${op} failed${detail}.`;
    this.on=false;this.engine=null;
    if(engine)void engine.close();
    this.listeners.forEach(l=>l());
  }
}
