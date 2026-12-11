import type { House, World } from "../../lib/sim/types";

export function houseFrame(house:House) {
  if(!house.door)return;
  const dx=house.door.x-house.tile.x,dz=house.door.y-house.tile.y;
  return {cx:house.tile.x+.5,cz:house.tile.y+.5,spin:Math.atan2(dx,dz)};
}

// Only trust a solid rectangular footprint. An irregular footprint still gets
// all its foundation tiles, but should never grow a facade across a road.
export function warehouseFrame(w:World) {
  if(!w.warehouseFootprint?.length)return;
  const xs=w.warehouseFootprint.map(v=>v.x),zs=w.warehouseFootprint.map(v=>v.y);
  const left=Math.min(...xs),right=Math.max(...xs)+1,back=Math.min(...zs),front=Math.max(...zs)+1;
  if((right-left)*(front-back)!==w.warehouseFootprint.length)return;
  const x=(left+right)/2,z=(back+front)/2,docks=w.docks?.length?w.docks:[w.warehouse];
  const dx=docks.reduce((s,d)=>s+d.x+.5-x,0)/docks.length;
  const dz=docks.reduce((s,d)=>s+d.y+.5-z,0)/docks.length;
  const spin=Math.round(Math.atan2(dx,dz)/(Math.PI/2))*Math.PI/2;
  const horizontal=Math.abs(Math.sin(spin))>.5;
  const sx=(horizontal?front-back:right-left)*.97/1.88;
  const sz=(horizontal?right-left:front-back)*.97/1.75;
  return { cx:x+.27*sz*Math.sin(spin),cz:z+.27*sz*Math.cos(spin),spin,sx,sz };
}
