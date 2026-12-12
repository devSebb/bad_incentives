import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSim } from "../../lib/sim";
import type { SimEvent, SimEventKind } from "../../lib/sim/types";
import { audioConstructor, PEAK, RAIN_BED_GAIN, SoundSwitch, type AudioCtor } from "./sound";
import SoundToggle, { SoundButton, UNSUPPORTED_REASON } from "./SoundToggle";
import { createCueCursor, CUE_STALE_TICKS, selectCues, type Cue } from "./cues";

class Param {
  value=0;values:number[]=[];
  private set(v:number){this.value=v;this.values.push(v);return this;}
  setValueAtTime(v:number){return this.set(v);}
  linearRampToValueAtTime(v:number){return this.set(v);}
  exponentialRampToValueAtTime(v:number){return this.set(v);}
  cancelScheduledValues(){return this;}
}
class Node {
  links=0;
  constructor(ctx:FakeContext){ctx.nodes.push(this);}
  connect<T>(n:T){this.links++;return n;}
  disconnect(){this.links=0;}
}
class Source extends Node {
  onended:(()=>void)|null=null;started=0;stopped=0;startAt=-1;loop=false;buffer:unknown=null;type="sine";frequency=new Param();
  start(at=0){this.started++;this.startAt=at;}
  stop(){this.stopped++;}
}
class Gain extends Node {gain=new Param();}
class Filter extends Node {type="lowpass";frequency=new Param();Q=new Param();}
const contexts:FakeContext[]=[];
class FakeContext {
  state:"suspended"|"running"|"closed"="suspended";currentTime=0;sampleRate=8000;nodes:Node[]=[];destination:Node;
  constructor(){contexts.push(this);this.destination=new Node(this);}
  createGain(){return new Gain(this);}
  createOscillator(){return new Source(this);}
  createBufferSource(){return new Source(this);}
  createBiquadFilter(){return new Filter(this);}
  createBuffer(_c:number,length:number){const data=new Float32Array(length);return {getChannelData:()=>data};}
  resume=vi.fn(async()=>{this.state="running";});
  suspend=vi.fn(async()=>{this.state="suspended";});
  close=vi.fn(async()=>{this.state="closed";});
}
const Fake=FakeContext as unknown as AudioCtor;
const gains=(ctx:FakeContext)=>ctx.nodes.filter((n):n is Gain=>n instanceof Gain);
const sources=(ctx:FakeContext)=>ctx.nodes.filter((n):n is Source=>n instanceof Source);

const flush=()=>new Promise(resolve=>setTimeout(resolve,0));

afterEach(()=>{contexts.length=0;vi.unstubAllGlobals();vi.restoreAllMocks();});

describe("opt-in game sound", () => {
  it("is muted by default and creates no AudioContext until the toggle is pressed", () => {
    expect(audioConstructor()).toBeNull();
    vi.stubGlobal("window",{AudioContext:Fake});
    const sound=new SoundSwitch();
    expect(sound.supported).toBe(true);
    const html=renderToStaticMarkup(<SoundToggle sound={sound}/>);
    expect(html).toMatch(/^<button type="button"/);
    expect(sound.on).toBe(false);expect(sound.engine).toBeNull();
    sound.play("delivered");sound.rain(true);sound.setAwake(false);sound.setAwake(true);
    expect(contexts).toHaveLength(0);
    expect(sound.toggle()).toBe(true);
    expect(contexts).toHaveLength(1);
    expect(contexts[0].resume).toHaveBeenCalledTimes(1);
    expect(sound.toggle()).toBe(false);
    expect(contexts[0].suspend).toHaveBeenCalled();
    expect(sound.toggle()).toBe(true);
    expect(contexts).toHaveLength(1);
  });

  it("renders an accessible toggle: a real button with aria-pressed and a visible state label", () => {
    const off=renderToStaticMarkup(<SoundButton supported on={false} onToggle={()=>{}}/>);
    expect(off).toMatch(/^<button type="button" aria-pressed="false">/);
    expect(off).toContain("<span>Sound off</span>");
    const on=renderToStaticMarkup(<SoundButton supported on onToggle={()=>{}}/>);
    expect(on).toContain('aria-pressed="true"');expect(on).toContain("<span>Sound on</span>");
    const missing=renderToStaticMarkup(<SoundButton supported={false} on onToggle={()=>{}}/>);
    expect(missing).toContain('aria-pressed="false"');expect(missing).toContain("disabled");
    expect(missing).toContain(UNSUPPORTED_REASON);expect(missing).toContain("Sound unavailable");
  });

  it("falls back to silence without Web Audio", () => {
    const sound=new SoundSwitch(null);
    expect(sound.supported).toBe(false);
    expect(sound.toggle()).toBe(false);
    sound.play("splash");sound.dispose();
    expect(sound.engine).toBeNull();
  });

  it("keeps every cue quiet and releases its nodes", () => {
    const sound=new SoundSwitch(Fake);sound.toggle();
    const ctx=contexts[0];
    for(const cue of ["pickup","delivered","damaged","splash","stranded","rainStart","rainEnd"] as Cue[])sound.play(cue);
    const peaks=gains(ctx).slice(1).flatMap(g=>g.gain.values);
    expect(Math.max(...peaks)).toBeLessThanOrEqual(PEAK);
    expect(Math.max(...peaks)).toBeGreaterThanOrEqual(.02);
    const played=sources(ctx);
    expect(played.length).toBeGreaterThan(7);
    for(const src of played)src.onended?.();
    expect(ctx.nodes.filter(n=>n!==ctx.destination&&n!==gains(ctx)[0]).every(n=>n.links===0)).toBe(true);
  });

  it("runs the rain bed only while raining and awake; suspends when hidden or inactive; closes on unmount", () => {
    const sound=new SoundSwitch(Fake);sound.toggle();
    const ctx=contexts[0];
    sound.rain(true);sound.rain(true);
    const beds=sources(ctx).filter(s=>s.loop);
    expect(beds).toHaveLength(1);
    expect(Math.max(...gains(ctx).at(-1)!.gain.values)).toBe(RAIN_BED_GAIN);
    sound.setAwake(false);
    expect(beds[0].stopped).toBe(1);expect(beds[0].links).toBe(0);
    expect(ctx.suspend).toHaveBeenCalled();
    const before=sources(ctx).length;
    sound.play("delivered");sound.rain(true);
    expect(sources(ctx).length).toBe(before);
    sound.setAwake(true);
    expect(ctx.resume).toHaveBeenCalledTimes(2);
    sound.rain(true);sound.play("pickup");
    sound.dispose();
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(sound.engine).toBeNull();expect(sound.on).toBe(false);
    expect(ctx.nodes.filter(n=>n!==ctx.destination).every(n=>n.links===0)).toBe(true);
  });
});

describe("sound lifecycle", () => {
  it("drops every outstanding cue on mute, sleep and dispose, and never plays it after resuming", async () => {
    for(const end of ["mute","sleep","dispose"] as const){
      contexts.length=0;
      const sound=new SoundSwitch(Fake);sound.toggle();
      const ctx=contexts[0],master=gains(ctx)[0];
      sound.play("delivered");sound.rain(true);
      const pending=sources(ctx),[first,second,bed]=pending;
      expect(pending).toHaveLength(3);
      // The delivery chime's second note is scheduled to start later.
      expect(second.startAt).toBeGreaterThan(first.startAt);expect(bed.loop).toBe(true);
      expect(pending.every(s=>s.started===1)).toBe(true);
      if(end==="mute")expect(sound.toggle()).toBe(false);
      else if(end==="sleep")sound.setAwake(false);
      else sound.dispose();
      // Each one-shot had its own scheduled stop; suspend stops it again, now. The bed only gets the stop now.
      expect([first.stopped,second.stopped,bed.stopped],end).toEqual([2,2,1]);
      for(const s of pending){expect(s.links,end).toBe(0);expect(s.onended,end).toBeNull();}
      expect(ctx.nodes.filter(n=>n!==ctx.destination&&n!==master).every(n=>n.links===0),end).toBe(true);
      sound.play("delivered");sound.play("splash");sound.rain(true);
      expect(sources(ctx),end).toHaveLength(3);
      if(end==="mute")expect(sound.toggle()).toBe(true);
      else if(end==="sleep")sound.setAwake(true);
      await flush();
      expect(pending.every(s=>s.started===1),end).toBe(true);
      expect(sources(ctx),end).toHaveLength(3);
      if(end!=="dispose"){sound.play("pickup");expect(sources(ctx),end).toHaveLength(4);}
    }
  });

  it("schedules nothing once suspended, even before the context has finished suspending", () => {
    const sound=new SoundSwitch(Fake);sound.toggle();
    const ctx=contexts[0];
    ctx.suspend.mockImplementationOnce(()=>new Promise<void>(()=>{}));
    sound.setAwake(false);
    expect(ctx.state).toBe("running");
    sound.engine!.play("delivered");sound.engine!.setRain(true);sound.play("splash");
    expect(sources(ctx)).toHaveLength(0);
  });

  it("does not replay cues dropped while asleep when it wakes", () => {
    const sound=new SoundSwitch(Fake);sound.toggle();
    const ctx=contexts[0],s=createSim(411,"running"),cursor=createCueCursor();
    s.tick=100;s.events=[];
    let id=5000;
    const push=(kind:SimEventKind)=>{s.events.push({id:id++,tick:s.tick,kind,text:kind,robotId:0} as SimEvent);};
    // What SoundCues does each frame.
    const frame=()=>{for(const cue of selectCues(cursor,s,sound.on))sound.play(cue);};
    frame();
    s.tick++;push("delivered");frame();
    expect(sources(ctx)).toHaveLength(2);
    sound.setAwake(false);
    s.tick++;push("dumped");push("pickup");frame();
    // Frames paused while hidden: this event is stale by the time they run again.
    s.tick++;push("stranded");s.tick+=CUE_STALE_TICKS+1;
    sound.setAwake(true);
    frame();frame();
    expect(sources(ctx)).toHaveLength(2);
    s.tick++;push("pickup");frame();
    expect(sources(ctx)).toHaveLength(3);
  });

  it("reports a failing suspend or resume and turns sound off with the reason", async () => {
    const warn=vi.spyOn(console,"warn").mockImplementation(()=>{});
    for(const op of ["suspend","resume"] as const){
      contexts.length=0;warn.mockClear();
      const sound=new SoundSwitch(Fake),changed=vi.fn();sound.subscribe(changed);
      sound.toggle();
      const ctx=contexts[0],engine=sound.engine!;
      if(op==="resume"){sound.toggle();ctx.resume.mockRejectedValueOnce(new Error("resume denied"));expect(sound.toggle()).toBe(true);}
      else{ctx.suspend.mockRejectedValueOnce(new Error("suspend denied"));expect(sound.toggle()).toBe(false);}
      await flush();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`audio ${op} failed`),expect.objectContaining({message:`${op} denied`}));
      expect(engine.failed).toBe(true);
      expect(sound.on).toBe(false);expect(sound.supported).toBe(false);expect(sound.engine).toBeNull();
      expect(sound.failure).toContain(`${op} denied`);
      expect(changed).toHaveBeenCalledTimes(1);expect(ctx.close).toHaveBeenCalledTimes(1);
      expect(sound.toggle()).toBe(false);expect(contexts).toHaveLength(1);
      const html=renderToStaticMarkup(<SoundButton supported={sound.supported} on={sound.on} reason={sound.failure} onToggle={()=>{}}/>);
      expect(html).toContain("disabled");expect(html).toContain("Sound unavailable");expect(html).toContain(`${op} denied`);
    }
  });

  it("reports a failing or throwing close and marks that engine failed", async () => {
    const warn=vi.spyOn(console,"warn").mockImplementation(()=>{});
    const sound=new SoundSwitch(Fake);sound.toggle();
    const ctx=contexts[0],engine=sound.engine!;
    ctx.close.mockRejectedValueOnce(new Error("close denied"));
    sound.dispose();
    await flush();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("audio close failed"),expect.objectContaining({message:"close denied"}));
    expect(engine.failed).toBe(true);expect(sound.engine).toBeNull();expect(sound.on).toBe(false);
    // A synchronous throw from the context is reported the same way and never reaches the caller.
    warn.mockClear();
    const again=new SoundSwitch(Fake);again.toggle();
    contexts[1].resume.mockImplementationOnce(()=>{throw new Error("resume threw");});
    again.toggle();
    expect(again.toggle()).toBe(true);
    await flush();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("audio resume failed"),expect.objectContaining({message:"resume threw"}));
    expect(again.on).toBe(false);expect(again.supported).toBe(false);
  });

  it("degrades to 'Sound unavailable' when the AudioContext cannot be built, without throwing", () => {
    const warn=vi.spyOn(console,"warn").mockImplementation(()=>{});
    class Broken {constructor(){throw new Error("no audio device");}}
    const sound=new SoundSwitch(Broken as unknown as AudioCtor);
    expect(sound.supported).toBe(true);
    let result:boolean|undefined;
    expect(()=>{result=sound.toggle();}).not.toThrow();
    expect(result).toBe(false);
    expect(sound.on).toBe(false);expect(sound.supported).toBe(false);expect(sound.engine).toBeNull();
    expect(sound.toggle()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("audio start failed"),expect.objectContaining({message:"no audio device"}));
    sound.play("delivered");sound.rain(true);sound.setAwake(false);sound.setAwake(true);sound.dispose();
    const html=renderToStaticMarkup(<SoundButton supported={sound.supported} on={sound.on} reason={sound.failure} onToggle={()=>{}}/>);
    expect(html).toContain("disabled");expect(html).toContain("Sound unavailable");expect(html).toContain("no audio device");
    // A context that was created before a node failed is closed again.
    class NoGain extends FakeContext {createGain():Gain {throw new Error("no gain");}}
    const partial=new SoundSwitch(NoGain as unknown as AudioCtor);
    expect(partial.toggle()).toBe(false);
    expect(contexts.at(-1)!.close).toHaveBeenCalledTimes(1);
    expect(partial.failure).toContain("no gain");
  });

  it("reports an unexpected stop() error but stays quiet for a node that never started", () => {
    const error=vi.spyOn(console,"error").mockImplementation(()=>{});
    const sound=new SoundSwitch(Fake);sound.toggle();
    const ctx=contexts[0];
    sound.play("delivered");
    const [quiet,loud]=sources(ctx);
    quiet.stop=()=>{throw new DOMException("not started","InvalidStateError");};
    loud.stop=()=>{throw new TypeError("engine exploded");};
    sound.setAwake(false);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({message:"engine exploded"}));
    expect(quiet.links).toBe(0);expect(loud.links).toBe(0);
    expect(sound.supported).toBe(true);
  });
});
