import type { Robot, SimState } from "../../lib/sim/types";
import { canShowThought } from "./visibility";

export type Point={x:number;y:number};
type Box={left:number;right:number;top:number;bottom:number};
const overlap=(a:Box,b:Box)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;

/** When several robots share a loading bay (or a phone compresses an entire
 * street into 20px), fan the instruments out instead of losing a courier. */
export function arrangeGauges(anchors:ReadonlyMap<number,Point>,width:number,height:number) {
  const placed=new Map<number,Point>(),boxes:Box[]=[];
  for(const [id,p] of anchors){
    if(p.x < -16 || p.x > width+16 || p.y < 0 || p.y > height+20)continue;
    const options=[[0,0],[-10,-15],[10,-15],[-20,0],[20,0],[0,-21],[-20,-21],[20,-21],[-32,-10],
      [32,-10],[0,-41],[-20,-41],[20,-41],[-40,-26],[40,-26],[-40,-45],[40,-45]];
    for(const [dx,dy] of options){
      const x=Math.max(10,Math.min(width-10,p.x+dx)),y=Math.max(20,Math.min(height-2,p.y+dy));
      const b={left:x-9,right:x+9,top:y-18,bottom:y+1};
      if(boxes.some(other=>overlap(b,other)))continue;
      placed.set(id,{x,y});boxes.push(b);break;
    }
    if(!placed.has(id))placed.set(id,p);
  }
  return placed;
}

/** Fit notes on paper, not merely in tile space. Distant streets can project
 * onto one another; a lower-priority note may yield, but a status dial cannot. */
export function arrangeNotes(state:SimState,points:ReadonlyMap<number,Point>,width:number,height:number) {
  const placed=new Map<number,number>(), boxes:Box[]=[],max=width<560?1:2;
  const candidates=state.robots.filter(r=>canShowThought(state,r,max)).sort((a:Robot,b:Robot)=>
    b.thoughtTick-a.thoughtTick||a.id-b.id);
  for(const robot of candidates){
    const point=points.get(robot.id);if(!point||point.y<22||point.y>height)continue;
    for(const offset of [0,-52,52]){
      const center=Math.max(95,Math.min(width-95,point.x+offset));
      if(Math.abs(center-point.x)>90)continue;
      const b={left:center-90,right:center+90,top:point.y-90,bottom:point.y-23};
      if(b.top<4||boxes.some(box=>overlap(b,box)))continue;
      let clear=true;
      for(const [id,other] of points){
        if(id===robot.id)continue;
        if(overlap(b,{left:other.x-13,right:other.x+13,top:other.y-22,bottom:other.y+4})){clear=false;break;}
      }
      if(clear){placed.set(robot.id,center-point.x);boxes.push(b);break;}
    }
  }
  return placed;
}
