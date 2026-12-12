import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createSim, step } from "../../lib/sim";
import type { Robot, SimEvent, SimEventKind, SimState } from "../../lib/sim/types";
import { createRain, duskLevel, RAIN_RAMP_SECONDS, stepRamp, trackRain } from "./weather";
import { ageTraces, createTracePool, syncTraces, TRACE_LIFE, TRACE_POOL, traceAlpha, traceScale } from "./incidents";
import { createCueCursor, CUE_STALE_TICKS, MAX_CUES_PER_FRAME, selectCues, soundAllowed, soundAnchor } from "./cues";
import { expression, LOW_BATTERY } from "./expression";
import { cardWidth, COMPACT_BOTTOM, COMPACT_MAX_WIDTH, COMPACT_TOP, SIDE_PANEL_MIN_WIDTH, sidePanelRight } from "./framing";

let nextId=1000;
const event=(s:SimState,kind:SimEventKind,extra:Partial<SimEvent>={}):SimEvent=>
  ({id:nextId++,tick:s.tick,kind,text:kind,robotId:0,pos:{x:3.5,y:4.5},...extra});
/** A running shift at `tick` with the given recent events (the renderer only ever reads it). */
function shift(tick=100,events:((s:SimState)=>SimEvent)[]=[]) {
  const s=createSim(411,"running");s.tick=tick;s.events=events.map(f=>f(s));return s;
}

describe("rain ramp", () => {
  it("eases toward the target, stays in [0, 1], returns to exactly zero and snaps under reduced motion", () => {
    let level=0;const seen:number[]=[];
    for(let i=0;i<120;i++){level=stepRamp(level,1,1/60,false);seen.push(level);}
    expect(seen[0]).toBeGreaterThan(0);expect(seen[0]).toBeLessThan(.02);
    expect(seen.every((v,i)=>v>=0&&v<=1&&(i===0||v>=seen[i-1]))).toBe(true);
    expect(level).toBeLessThan(1);
    for(let i=0;i<400;i++)level=stepRamp(level,1,.5,false);
    expect(level).toBe(1);
    // A long stalled frame advances at most 0.1 s.
    expect(stepRamp(0,1,10,false)).toBeCloseTo(.1/RAIN_RAMP_SECONDS);
    for(let i=0;i<200;i++){level=stepRamp(level,0,.05,false);expect(level).toBeGreaterThanOrEqual(0);}
    expect(level).toBe(0);
    expect(stepRamp(0,1,0,true)).toBe(1);expect(stepRamp(1,0,0,true)).toBe(0);
    expect(stepRamp(.4,7,0,true)).toBe(1);expect(stepRamp(.4,-3,.016,false)).toBeLessThan(.4);
  });

  it("starts the ramp from the rainStart / rainEnd cue it sees and never writes to the state", () => {
    const s=shift(1239),track=createRain();
    trackRain(track,s,.016,false);
    expect(track.mix).toBe(0);
    s.tick=1240;s.weather="rain";s.events.push(event(s,"rainStart"));
    const before=JSON.stringify(s);
    trackRain(track,s,.016,false);
    expect(track.target).toBe(1);expect(track.mix).toBeGreaterThan(0);expect(track.mix).toBeLessThan(.01);
    for(let i=0;i<60;i++)trackRain(track,s,1/60,false);
    expect(track.mix).toBeGreaterThan(.05);expect(track.mix).toBeLessThan(1);
    for(let i=0;i<400;i++)trackRain(track,s,1/60,false);
    expect(track.mix).toBe(1);
    expect(JSON.stringify(s)).toBe(before);
    s.tick=1500;s.weather="clear";s.events.push(event(s,"rainEnd"));
    trackRain(track,s,1/60,false);
    expect(track.target).toBe(0);expect(track.mix).toBeGreaterThan(.99);
    for(let i=0;i<400;i++)trackRain(track,s,1/60,false);
    expect(track.mix).toBe(0);
  });

  it("snaps on mount mid-rain and on a new shift, and is instant under reduced motion", () => {
    const raining=shift(1300);raining.weather="rain";
    const track=createRain();
    expect(trackRain(track,raining,.016,false)).toBe(1);
    expect(trackRain(track,shift(5),.016,false)).toBe(0);
    const s=shift(1239),calm=createRain();trackRain(calm,s,.016,true);
    s.tick=1240;s.weather="rain";s.events.push(event(s,"rainStart"));
    expect(trackRain(calm,s,.016,true)).toBe(1);
  });

  it("warms the light only at the end of a scored shift", () => {
    expect(duskLevel("attract",1790)).toBe(0);
    expect(duskLevel("running",900)).toBe(0);
    expect(duskLevel("running",1700)).toBeGreaterThan(0);
    expect(duskLevel("running",1700)).toBeLessThan(1);
    expect(duskLevel("ended",1800)).toBe(1);
  });
});

describe("incident traces", () => {
  it("leaves one trace per real incident, ignores other events and stale ones, and never mutates the state", () => {
    const pool=createTracePool(),s=shift(100);
    syncTraces(pool,s);
    s.tick=101;
    s.events.push(event(s,"smashed"),event(s,"pickup"),event(s,"dumped"),event(s,"deliveredDamaged"),event(s,"stranded"),
      event(s,"smashed",{tick:101-13}));
    const before=JSON.stringify(s);
    syncTraces(pool,s);
    expect(JSON.stringify(s)).toBe(before);
    expect(pool.slots.filter(Boolean).map(t=>t!.kind)).toEqual(["crack","ripple","scuff","skid"]);
    const ripple=pool.slots.find(t=>t?.kind==="ripple")!;
    expect(s.world.tiles[Math.floor(ripple.z)*s.world.size+Math.floor(ripple.x)]).toBe("canal");
    // The same events are not read twice.
    s.tick=102;syncTraces(pool,s);
    expect(pool.slots.filter(Boolean)).toHaveLength(4);
  });

  it("caps the pool at its size, recycling the oldest trace first", () => {
    const pool=createTracePool(),s=shift(100);
    syncTraces(pool,s);
    for(let i=0;i<TRACE_POOL+10;i++){s.tick++;s.events.push(event(s,"smashed"));syncTraces(pool,s);}
    expect(pool.slots).toHaveLength(TRACE_POOL);
    expect(pool.slots.every(Boolean)).toBe(true);
    const seeds=pool.slots.map(t=>t!.seed);
    expect(Math.min(...seeds)).toBe(nextId-TRACE_POOL);
  });

  it("fades in, holds, fades out and expires after its lifetime; reduced motion is static", () => {
    const pool=createTracePool(),s=shift(100);
    syncTraces(pool,s);s.tick++;s.events.push(event(s,"dumped"));syncTraces(pool,s);
    const t=pool.slots[0]!;
    expect(traceAlpha(t,false)).toBe(0);expect(traceAlpha(t,true)).toBe(1);
    ageTraces(pool,.1);ageTraces(pool,.1);ageTraces(pool,.1);
    expect(traceAlpha(t,false)).toBe(1);
    expect(traceScale(t,true)).toBe(traceScale({...t,age:5},true));
    expect(traceScale({...t,age:5},false)).toBeGreaterThan(traceScale(t,false));
    expect(traceAlpha({...t,age:TRACE_LIFE*.9},false)).toBeGreaterThan(0);
    expect(traceAlpha({...t,age:TRACE_LIFE*.9},false)).toBeLessThan(1);
    // A stalled frame counts as 0.1 s at most.
    expect(ageTraces(pool,60)).toBe(1);
    let frames=0;
    while(ageTraces(pool,1/30)>0)frames++;
    expect(frames).toBeGreaterThan(TRACE_LIFE*30-15);expect(frames).toBeLessThan(TRACE_LIFE*30);
    expect(pool.slots.every(v=>v===null)).toBe(true);
  });

  it("clears on a new state, on the tick going backwards, and starts empty when mounted mid-shift", () => {
    const pool=createTracePool(),s=shift(400,[v=>event(v,"smashed"),v=>event(v,"dumped")]);
    expect(syncTraces(pool,s)).toBe(true);
    expect(pool.slots.filter(Boolean)).toHaveLength(0);
    s.tick++;s.events.push(event(s,"smashed"));syncTraces(pool,s);
    expect(pool.slots.filter(Boolean)).toHaveLength(1);
    s.tick=10;
    expect(syncTraces(pool,s)).toBe(true);
    expect(pool.slots.filter(Boolean)).toHaveLength(0);
    s.tick=11;s.events.push(event(s,"stranded"));syncTraces(pool,s);
    expect(pool.slots.filter(Boolean)).toHaveLength(1);
    expect(syncTraces(pool,shift(11))).toBe(true);
    expect(pool.slots.filter(Boolean)).toHaveLength(0);
  });
});

describe("sound cue selection", () => {
  it("plays each new event once, skips seen and stale ids, and never mutates the state", () => {
    const cursor=createCueCursor(),s=shift(200,[v=>event(v,"delivered")]);
    expect(selectCues(cursor,s,true)).toEqual([]);
    s.tick=201;
    s.events.push(event(s,"pickup"),event(s,"memo"),event(s,"dumped"),event(s,"stranded",{tick:201-CUE_STALE_TICKS-1}));
    const before=JSON.stringify(s);
    expect(selectCues(cursor,s,true)).toEqual(["pickup","splash"]);
    expect(JSON.stringify(s)).toBe(before);
    expect(selectCues(cursor,s,true)).toEqual([]);
    s.tick=202;
    expect(selectCues(cursor,s,true)).toEqual([]);
    s.events.push(event(s,"deliveredDamaged"),event(s,"rainStart"));
    expect(selectCues(cursor,s,true)).toEqual(["damaged","rainStart"]);
  });

  it("keeps a frame calm: distinct cues only, at most a few", () => {
    const cursor=createCueCursor(),s=shift(300);selectCues(cursor,s,true);
    s.tick++;
    for(const kind of ["pickup","pickup","delivered","delivered","stranded","rainEnd"] as const)s.events.push(event(s,kind));
    expect(selectCues(cursor,s,true)).toEqual(["pickup","delivered","stranded"].slice(0,MAX_CUES_PER_FRAME));
  });

  it("emits nothing when muted, in attract or when not interactive, and never replays the backlog", () => {
    const run=(s:SimState,enabled:boolean)=>{const c=createCueCursor();selectCues(c,s,enabled);s.tick++;
      s.events.push(event(s,"delivered"));return {c,cues:selectCues(c,s,enabled)};};
    expect(run(shift(),false).cues).toEqual([]);
    const attract=createSim(411,"attract");attract.tick=50;attract.events=[];
    expect(soundAllowed(true,attract)).toBe(false);
    expect(run(attract,soundAllowed(true,attract)).cues).toEqual([]);
    const game=shift();
    expect(soundAllowed(false,game)).toBe(false);
    expect(run(game,soundAllowed(false,game)).cues).toEqual([]);
    expect(soundAllowed(true,game)).toBe(true);
    // Muted while the event arrived: unmuting later stays silent for it.
    const {c}=run(shift(),false),s=c.state!;
    expect(selectCues(c,s,true)).toEqual([]);
  });

  it("seeds at the newest event on mount, a new shift or the tick going backwards", () => {
    const cursor=createCueCursor(),s=shift(500,[v=>event(v,"delivered"),v=>event(v,"dumped")]);
    expect(selectCues(cursor,s,true)).toEqual([]);
    s.tick=20;s.events.push(event(s,"pickup"));
    expect(selectCues(cursor,s,true)).toEqual([]);
    const fresh=shift(1,[v=>event(v,"stranded")]);
    expect(selectCues(cursor,fresh,true)).toEqual([]);
  });
});

describe("robot expressions", () => {
  const bot=(patch:Partial<Robot>):Robot=>({...createSim(411).robots[0],mood:"working",activity:"delivering",battery:70,lastDeltaTick:-100,...patch});
  it("reads charging, low battery and a damaging delivery from existing robot fields", () => {
    expect(expression(bot({activity:"charging",battery:10}),0)).toBe("charging");
    expect(expression(bot({battery:LOW_BATTERY-1}),0)).toBe("worried");
    expect(expression(bot({battery:LOW_BATTERY}),0)).toBe("working");
    expect(expression(bot({battery:5,activity:"toCharger",mood:"tired"}),0)).toBe("tired");
    expect(expression(bot({lastDeltaTick:40}),-1,40)).toBe("wince");
    expect(expression(bot({lastDeltaTick:41}),-1,40)).toBe("fined");
    expect(expression(bot({lastDeltaTick:40}),1,40)).toBe("happy");
    expect(expression(bot({mood:"stranded",activity:"stranded",lastDeltaTick:40}),-1,40)).toBe("stranded");
    expect(expression(bot({mood:"idle",activity:"idle"}),0)).toBe("idle");
  });

  it("is read-only: a shift evaluated every tick scores exactly like one that is not", () => {
    const watched=createSim(411,"running"),plain=createSim(411,"running");
    for(let i=0;i<400;i++){
      step(watched);step(plain);
      const before=JSON.stringify(watched);
      for(const r of watched.robots)expression(r,Math.sign(r.lastDelta),r.lastDeltaTick);
      expect(JSON.stringify(watched)).toBe(before);
    }
    expect(watched.ledger).toEqual(plain.ledger);expect(watched.stats).toEqual(plain.stats);
    expect(JSON.stringify(watched.robots)).toBe(JSON.stringify(plain.robots));
  });
});

describe("sound toggle placement", () => {
  type Box={left:number;right:number;top:number;bottom:number};
  const overlap=(a:Box,b:Box)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
  // Widest label ("Sound unavailable") and the 44px minimum height.
  const toggle=(w:number):Box=>{const {top,right}=soundAnchor(w);return {left:w-right-170,right:w-right,top,bottom:top+44};};
  /** HUD regions read from hud.module.css, discovery.module.css, GameStage and framing.ts (no safe-area insets). */
  function hud(w:number,h:number):[string,Box][] {
    const exit:[string,Box]=["exit button",{left:Math.min(232,w-90),right:Math.min(232,w-90)+82,top:30,bottom:58}];
    if(w<=COMPACT_MAX_WIDTH){
      const out:[string,Box][]=[exit,["brand band",{left:0,right:w,top:0,bottom:COMPACT_TOP}],
        ["tab and timeline band",{left:0,right:w,top:h-COMPACT_BOTTOM,bottom:h}]];
      if(w<SIDE_PANEL_MIN_WIDTH)out.push(["open phone panel",{left:9,right:w-9,top:h-144-Math.min(h*.61,540,h-208),bottom:h-144}]);
      else out.push(["open side column",{left:9,right:sidePanelRight(w),top:COMPACT_TOP,bottom:h-144}],
        ["pinned robot card",{left:w-9-cardWidth(w),right:w-9,top:COMPACT_TOP+8,bottom:h-COMPACT_BOTTOM}]);
      return out;
    }
    const e=Math.min(28,Math.max(12,w*.0165)),rail=Math.min(276,Math.max(224,w*.185)),panel=Math.min(290,Math.max(240,w*.195));
    const out:[string,Box][]=[exit,["brand",{left:e,right:e+200,top:e,bottom:e+47}],
      ["policy console",{left:e,right:e+panel,top:e+59,bottom:h}],["right rail",{left:w-e-rail,right:w,top:0,bottom:h}],
      ["timeline",{left:0,right:w,top:h-e-70,bottom:h}],["board directive",{left:w/2-150,right:w/2+150,top:h-e-83-90,bottom:h}]];
    if(w>=1280)out.push(["legend",{left:328,right:328+285*.9,top:h-104-110,bottom:h-104}]);
    return out;
  }
  it("stays on screen and clear of every HUD region at the five reviewed sizes", () => {
    for(const [w,h] of [[390,844],[768,1024],[844,390],[1280,800],[1440,900]]){
      const box=toggle(w);
      expect(box.left,`${w}×${h}`).toBeGreaterThanOrEqual(0);expect(box.bottom).toBeLessThanOrEqual(h);
      for(const [name,region] of hud(w,h))expect(overlap(box,region),`${w}×${h} overlaps ${name}`).toBe(false);
    }
  });
  it("is covered by the transient discovery stamp only in the short landscape view, where no free spot exists", () => {
    // discovery.module.css: min(360px, 100vw - 32px) wide, centred at 47%; about 240px tall.
    const stamp=(w:number,h:number):Box=>({left:w/2-Math.min(360,w-32)/2,right:w/2+Math.min(360,w-32)/2,top:h*.47-120,bottom:h*.47+120});
    const covered=[[390,844],[768,1024],[844,390],[1280,800],[1440,900]].filter(([w,h])=>overlap(toggle(w),stamp(w,h)));
    expect(covered).toEqual([[844,390]]);
  });
  it("keeps the CSS anchor in step with soundAnchor, framing.ts and the HUD it avoids", () => {
    const css=readFileSync(new URL("./World.module.css",import.meta.url),"utf8");
    const hudCss=readFileSync(new URL("../hud/hud.module.css",import.meta.url),"utf8");
    for(const rule of ["--edge: clamp(12px, 1.65vw, 28px)","width: clamp(224px, 18.5vw, 276px)"])expect(hudCss).toContain(rule);
    expect(css).toContain("top: clamp(12px, 1.65vw, 28px)");
    expect(css).toContain("right: calc(clamp(12px, 1.65vw, 28px) + clamp(224px, 18.5vw, 276px) + 10px)");
    expect(css).toContain(`@media (max-width: ${COMPACT_MAX_WIDTH}px)`);
    expect(css).toContain(`@media (max-width: ${SIDE_PANEL_MIN_WIDTH-1}px)`);
    expect(css).toContain(`top: max(${COMPACT_TOP+8}px, calc(env(safe-area-inset-top) + 55px))`);
    expect(css).toContain("right: calc(9px + clamp(164px, 17vw, 203px) + 8px)");
    expect(css).toContain("min-width: 44px");expect(css).toContain("min-height: 44px");
    expect(css).toMatch(/\.sound:focus-visible \{ outline: 2px solid/);
    expect(soundAnchor(390)).toEqual({top:COMPACT_TOP+8,right:9});
    expect(soundAnchor(768)).toEqual({top:COMPACT_TOP+8,right:9+cardWidth(768)+8});
  });
});
