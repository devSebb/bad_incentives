import type { SimEventKind, SimState, Vec2 } from "../../lib/sim/types";
import { heightAt } from "./relief";

/** Fixed pool shared by every trace kind; the oldest trace is recycled first. */
export const TRACE_POOL=36;
/** Real seconds a trace stays on the ground (only advances while frames run). */
export const TRACE_LIFE=8;
/** Events older than this many ticks when first seen leave no trace (late mount, resumed tab). */
export const TRACE_STALE_TICKS=12;

export type TraceKind="crack"|"ripple"|"scuff"|"skid";
export const TRACE_KINDS:readonly TraceKind[]=["crack","ripple","scuff","skid"];
const KIND:Partial<Record<SimEventKind,TraceKind>>={smashed:"crack",dumped:"ripple",deliveredDamaged:"scuff",stranded:"skid"};
export const traceKind=(kind:SimEventKind)=>KIND[kind];

export type Trace={kind:TraceKind;x:number;y:number;z:number;angle:number;age:number;life:number;seed:number};
export type TracePool={slots:(Trace|null)[];next:number;maxId:number;tick:number;state:SimState|null;canals:Vec2[]};

export function createTracePool(size=TRACE_POOL):TracePool {
  return {slots:Array<Trace|null>(size).fill(null),next:0,maxId:-1,tick:-1,state:null,canals:[]};
}

export function clearTraces(pool:TracePool) {
  pool.slots.fill(null);pool.next=0;
}

function canalCentres(s:SimState) {
  const n=s.world.size,out:Vec2[]=[];
  s.world.tiles.forEach((t,i)=>{if(t==="canal")out.push({x:i%n+.5,y:Math.floor(i/n)+.5});});
  return out;
}
function nearest(points:Vec2[],p:Vec2) {
  let best:Vec2|undefined,d=Infinity;
  for(const v of points){const k=(v.x-p.x)**2+(v.y-p.y)**2;if(k<d){d=k;best=v;}}
  return best;
}

/**
 * Reads new events into the pool. Returns true when the pool was reset: a new state object, the tick going
 * backwards, or the first call (a mid-shift mount starts empty and never replays old events).
 * Only reads `s`; never mutates it.
 */
export function syncTraces(pool:TracePool,s:SimState) {
  if(pool.state!==s||s.tick<pool.tick){
    clearTraces(pool);
    pool.state=s;pool.tick=s.tick;pool.canals=canalCentres(s);
    pool.maxId=s.events.reduce((m,e)=>Math.max(m,e.id),-1);
    return true;
  }
  if(s.tick===pool.tick)return false;
  pool.tick=s.tick;
  for(const e of s.events){
    if(e.id<=pool.maxId)continue;
    pool.maxId=e.id;
    const kind=traceKind(e.kind);
    if(!kind||s.tick-e.tick>TRACE_STALE_TICKS)continue;
    const r=e.robotId===undefined?undefined:s.robots.find(v=>v.id===e.robotId);
    const at=e.pos??r?.pos;if(!at)continue;
    let x=at.x,z=at.y,angle=0,y=heightAt(s.world,x,z)+.126;
    if(kind==="ripple"){
      const water=nearest(pool.canals,at);if(!water)continue;
      x=water.x;z=water.y;y=.001;
    }else if(kind==="skid"&&r){
      // Two tyre streaks behind the courier, along the heading it rolled to a stop on.
      x-=Math.cos(r.heading)*.42;z-=Math.sin(r.heading)*.42;angle=Math.PI/2-r.heading;
      y=heightAt(s.world,x,z)+.126;
    }else angle=(e.id*2.399)%(Math.PI*2);
    pool.slots[pool.next++%pool.slots.length]={kind,x,y,z,angle,age:0,life:TRACE_LIFE,seed:e.id};
  }
  return false;
}

/** Ages every trace by one frame (dt clamped like the other effects) and frees expired slots. Returns the live count. */
export function ageTraces(pool:TracePool,dt:number) {
  let live=0;
  const step=Math.min(.1,Math.max(0,dt));
  for(let i=0;i<pool.slots.length;i++){
    const t=pool.slots[i];if(!t)continue;
    t.age+=step;
    if(t.age>=t.life)pool.slots[i]=null;else live++;
  }
  return live;
}

/** Opacity 0..1: a quick fade-in, a long hold and a fade-out over the final 35%. Reduced motion: static, then gone. */
export function traceAlpha(t:Pick<Trace,"age"|"life">,reduced:boolean) {
  if(t.age>=t.life)return 0;
  if(reduced)return 1;
  return Math.max(0,Math.min(1,t.age/.25,(t.life-t.age)/(t.life*.35)));
}

/** Ripples widen slowly on the water; other traces keep their size. Reduced motion holds a fixed size. */
export function traceScale(t:Pick<Trace,"kind"|"age"|"life">,reduced:boolean) {
  if(t.kind!=="ripple")return 1;
  return reduced?.62:.32+.5*(1-(1-Math.min(1,t.age/t.life))**2);
}
