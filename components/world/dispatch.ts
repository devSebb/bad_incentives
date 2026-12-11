import type { Robot, SimState, Vec2, World } from "../../lib/sim/types";
import { warehouseFrame } from "./addresses";

export const ROLLOUT_SECONDS=3.85;
const smooth=(t:number)=>{t=Math.min(1,Math.max(0,t));return t*t*(3-2*t);};
export function beginRollout(s:Pick<SimState,"tick"|"phase">){
  return s.phase==="attract"||(s.phase==="running"&&s.tick<25);
}
export function atLoadingBay(world:World,robots:readonly Pick<Robot,"pos">[]){
  const bays=world.docks?.length?world.docks:[world.warehouse];
  return robots.some(r=>bays.some(b=>(r.pos.x-b.x-.5)**2+(r.pos.y-b.y-.5)**2<=1.5**2));
}
export function dispatchLane(world:World,id:number){
  const spin=warehouseFrame(world)?.spin??0,dx=Math.sin(spin),dz=Math.cos(spin);
  const anchor=world.warehouse,bays=world.docks?.length?world.docks:[anchor];
  const dock=bays[id%bays.length],row=Math.floor(id/bays.length);
  // Fill the outer line of the apron first, leaving the threshold clear.
  const delay=(id%bays.length)*.15+(row===0?.95:0);
  return {x:anchor.x+.5,z:anchor.y+.5,dx,dz,spin,delay,doorX:dock.x+.5,doorZ:dock.y+.5,bayX:dock.x+.5+dx*row,bayZ:dock.y+.5+dz*row};
}
// Never move the engine. The short cut between a prewarmed attract robot's
// dock and its distant real location is made at zero scale, not across lots.
export function rolloutPose(lane:ReturnType<typeof dispatchLane>,age:number,live:Vec2){
  const t=age-lane.delay,align=smooth(t/.40),exit=smooth((t-.25)/.84),park=smooth((t-.81)/.69),join=smooth((t-1.5)/.64);
  // Spread out behind the facade, not on the street. Each pair emerges
  // through its own shutter rather than eight bodies sharing one doorway.
  const x=lane.x+(lane.doorX-lane.x)*align-lane.dx*1.24*(1-exit)+(lane.bayX-lane.doorX)*park;
  const z=lane.z+(lane.doorZ-lane.z)*align-lane.dz*1.24*(1-exit)+(lane.bayZ-lane.doorZ)*park;
  const far=Math.hypot(live.x-lane.bayX,live.y-lane.bayZ)>2.25;
  return {
    x:far?(join<.5?x:live.x):x+(live.x-x)*join,
    z:far?(join<.5?z:live.y):z+(live.y-z)*join,
    scale:smooth(t/.20)*(far?Math.abs(1-2*join):1),
    spin:lane.spin,
    rolling:t>0&&t<1.5,
  };
}
