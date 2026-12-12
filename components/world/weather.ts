import type { Phase, SimState } from "../../lib/sim/types";
import { SHIFT_TICKS } from "../../lib/sim/types";

/** Real seconds for a full clear↔rain transition. Bounded: one frame never advances more than 0.1 s. */
export const RAIN_RAMP_SECONDS=2.6;

export const smooth=(x:number)=>{const t=Math.min(1,Math.max(0,x));return t*t*(3-2*t);};

/** Moves a linear 0..1 level toward its target at a fixed rate. Reduced motion snaps to the target. */
export function stepRamp(level:number,target:number,dt:number,reduced:boolean) {
  const goal=Math.min(1,Math.max(0,target));
  if(reduced)return goal;
  const d=Math.min(.1,Math.max(0,dt))/RAIN_RAMP_SECONDS;
  return goal>level?Math.min(goal,level+d):Math.max(goal,level-d);
}

/** Renderer-owned weather state. Never written back to the sim. */
export type RainTrack={state:SimState|null;maxId:number;tick:number;target:number;level:number;mix:number};
export const createRain=():RainTrack=>({state:null,maxId:-1,tick:-1,target:0,level:0,mix:0});

const maxEventId=(s:SimState)=>s.events.reduce((m,e)=>Math.max(m,e.id),-1);

/**
 * The rainStart / rainEnd events start the ramp from the frame they are first seen. A new state, a tick
 * going backwards or a first mount snaps to the current weather (no fade-in for rain already falling).
 * If the cue rolled off the capped event list, the weather field resynchronises the target.
 */
export function trackRain(track:RainTrack,s:SimState,dt:number,reduced:boolean) {
  if(track.state!==s||s.tick<track.tick){
    track.state=s;track.tick=s.tick;track.maxId=maxEventId(s);
    track.target=track.level=s.weather==="rain"?1:0;
  }else if(s.tick!==track.tick){
    let cued=false;
    for(const e of s.events){
      if(e.id<=track.maxId)continue;
      track.maxId=e.id;
      if(e.kind==="rainStart"){track.target=1;cued=true;}
      else if(e.kind==="rainEnd"){track.target=0;cued=true;}
    }
    if(!cued)track.target=s.weather==="rain"?1:0;
    track.tick=s.tick;
  }
  track.level=stepRamp(track.level,track.target,dt,reduced);
  track.mix=smooth(track.level);
  return track.mix;
}

/** Late-afternoon warmth over the last stretch of a scored shift, held once it closes. Sim time, not wall-clock. */
export function duskLevel(phase:Phase,tick:number) {
  if(phase==="attract")return 0;
  if(phase==="ended")return 1;
  return smooth((tick/SHIFT_TICKS-.82)/.18);
}
