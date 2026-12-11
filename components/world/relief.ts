import type { World } from "@/lib/sim/types";

interface Slope { axis:"x"|"z"; direction:number; bank:number }
const slopes=new WeakMap<World,Slope|null>();

/** Build the relief from the world, never the seed: a flat crossing followed
 * by two tiles of approach ramp on the side containing the hill district. */
function slopeFor(w:World) {
  if(slopes.has(w)) return slopes.get(w)!;
  const canal=w.tiles.flatMap((tile,i)=>tile==="canal"?[{x:i%w.size+.5,z:Math.floor(i/w.size)+.5}]:[]);
  const hills=w.houses.filter(h=>h.district==="hill");
  let slope:Slope|null=null;
  if(canal.length&&hills.length){
    const xs=canal.map(p=>p.x), zs=canal.map(p=>p.z);
    const axis=Math.max(...xs)-Math.min(...xs)<Math.max(...zs)-Math.min(...zs)?"x":"z";
    const line=canal.reduce((sum,p)=>sum+p[axis],0)/canal.length;
    const hill=hills.reduce((sum,h)=>sum+(axis==="x"?h.tile.x:h.tile.y)+.5,0)/hills.length;
    const direction=hill>=line?1:-1;
    slope={axis,direction,bank:line+direction*.5};
  }
  slopes.set(w,slope);return slope;
}

export function heightAt(w:World,x:number,z:number) {
  const hill=slopeFor(w);
  if(!hill)return 0;
  return Math.min(2,Math.max(0,((hill.axis==="x"?x:z)-hill.bank)*hill.direction))*.23;
}
