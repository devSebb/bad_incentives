"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { palette } from "@/lib/design";
import type { SimState, Vec2, World } from "@/lib/sim/types";
import { heightAt } from "./relief";

const CARTONS = 40, SHARDS = 640, CONES = 96;
const carton = new T.BoxGeometry(.255, .165, .225);
const kraft=[palette.parcel,"#c99566","#d6b186","#d0a073","#dca973"];
function print(w:number,h:number,d:number,x:number,y:number,z:number,tint:string) {
  const g=new T.BoxGeometry(w,h,d).translate(x,y,z);
  const color=new T.Color(tint),rgb=new Float32Array(g.attributes.position.count*3);
  for(let i=0;i<rgb.length;i+=3) color.toArray(rgb,i);
  return g.setAttribute("color",new T.BufferAttribute(rgb,3));
}
// Packing tape, a folded lid seam, and the little printed address ticket.
const marks=[
  print(.055,.170,.228,0,0,0,"#efd7a7"),
  print(.252,.003,.004,0,.084,-.029,"#a78260"),
  print(.072,.004,.062,-.078,.085,.039,"#f5eddc"),
  print(.041,.003,.006,-.079,.088,.028,"#978f80"),
  print(.027,.003,.006,-.086,.088,.042,"#a69c88"),
];
const tape=mergeGeometries(marks)!;
marks.forEach(g=>g.dispose());
const chip = new T.TetrahedronGeometry(1);
// Model the entire fallen cone in its upright local coordinates. All three
// instances get the same tumble matrix, so the collar can't detach from it.
const foot = new T.BoxGeometry(.176, .032, .176);
const cone = new T.CylinderGeometry(.012, .071, .217, 8).translate(0, .121, 0);
const stripe = new T.CylinderGeometry(.031, .040, .031, 8).translate(0, .153, 0);
const fragments = ["#90a6a7", "#c2d7d5", "#fffcf0", "#b78060", "#da86a5"];
type Float = {
  id:number; start:Vec2; end:Vec2; seat:number; jam:string; drift:number;
  duration:number; phase:number; lift:number;
};

function noise(n:number) {
  const h = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function nearest(points:Vec2[], p:Vec2) {
  let best:Vec2|undefined, distance=Infinity;
  for (const v of points) {
    const d=(p.x-v.x)**2+(p.y-v.y)**2;
    if (d<distance) { distance=d; best=v; }
  }
  return best;
}
function waterMap(w:World) {
  const water:Vec2[]=[], bridges:Vec2[]=[];
  w.tiles.forEach((t,i)=>{
    if(t==="canal"||t==="bridge")
      (t==="bridge"?bridges:water).push({x:i%w.size+.5,y:Math.floor(i/w.size)+.5});
  });
  return {water,bridges};
}
function addCarton(boxes:Float[], map:ReturnType<typeof waterMap>, id:number, pos:Vec2, age:number) {
  if(boxes.some(b=>b.id===id)) return;
  const water=nearest(map.water,pos);
  if(!water) return;
  const bridge=nearest(map.bridges,water);
  if(boxes.length===CARTONS) boxes.shift();
  const dx=bridge?Math.sign(water.x-bridge.x):0, dz=bridge?Math.sign(water.y-bridge.y):0;
  const jam=`${bridge?.x},${bridge?.y}:${dx},${dz}`;
  let seat=0;
  while(boxes.some(b=>b.jam===jam&&b.seat===seat)) seat++;
  const phase=noise(id*311)*Math.PI*2;
  // Three cartons abreast, four rows deep; late arrivals ride up on the jam.
  const across=(seat%3-1)*.273 + .024*Math.sin(phase);
  const along=.69+Math.floor((seat%12)/3)*.282+.032*Math.cos(phase);
  const end=bridge?{x:bridge.x+dx*along+dz*across,y:bridge.y+dz*along-dx*across}:water;
  const start={x:water.x+dz*.17*Math.cos(phase),y:water.y-dx*.17*Math.cos(phase)};
  const duration=1+Math.hypot(end.x-start.x,end.y-start.y)*2.8;
  boxes.push({id,start,end,seat,jam,phase,duration,drift:age/10,lift:Math.floor(seat/12)*.13});
}

export default function Evidence({getState}:{getState:()=>SimState}) {
  const body=useRef<T.InstancedMesh>(null!), band=useRef<T.InstancedMesh>(null!);
  const debris=useRef<T.InstancedMesh>(null!), base=useRef<T.InstancedMesh>(null!);
  const orange=useRef<T.InstancedMesh>(null!), collar=useRef<T.InstancedMesh>(null!);
  const data=useRef<{
    state:SimState; map:ReturnType<typeof waterMap>; boxes:Float[]; lastId:number;
    shards:number; cones:number; smashes:number;
  }|null>(null);
  const obj=useMemo(()=>new T.Object3D(),[]), color=useMemo(()=>new T.Color(),[]);
  useFrame(({clock},dt)=>{
    const s=getState();
    const reset=data.current?.state!==s;
    if(reset) {
      data.current={state:s,map:waterMap(s.world),boxes:[],lastId:-1,shards:0,cones:0,smashes:0};
      debris.current.count=base.current.count=orange.current.count=collar.current.count=0;
    }
    const d=data.current!;
    const previousTail=d.boxes[d.boxes.length-1]?.id;
    const gap=s.events.length>0 && s.events[0].id>d.lastId+1;
    if(s.events.length && s.events[s.events.length-1].id>d.lastId) {
      for(const e of s.events) {
        if(e.id<=d.lastId) continue;
        d.lastId=e.id;
        if(e.kind==="dumped"&&e.parcelId!==undefined) {
          const pos=e.pos??s.parcels.find(p=>p.id===e.parcelId)?.pos;
          if(pos) addCarton(d.boxes,d.map,e.parcelId,pos,s.tick-e.tick);
        }
        if(e.kind!=="smashed"||!e.pos) continue;
        const cx=Math.floor(e.pos.x)+.5, cz=Math.floor(e.pos.y)+.5;
        const k=e.id*7537, ox=(noise(k)-.5)*.32, oz=(noise(k+1)-.5)*.32;
        for(let j=0;j<3+e.id%3;j++) {
          const h=k+j*97, a=noise(h)*2*Math.PI, r=.08+noise(h+3)*.19;
          const x=cx+ox+r*Math.cos(a), z=cz+oz+r*Math.sin(a), index=d.shards++%SHARDS;
          obj.position.set(x,heightAt(s.world,x,z)+.14,z);
          obj.rotation.set(.11,a,.08);
          obj.scale.set(.115+noise(h+4)*.063,.034+noise(h+5)*.026,.068+noise(h+6)*.03);
          obj.updateMatrix();
          debris.current.setMatrixAt(index,obj.matrix);
          debris.current.setColorAt(index,color.set(fragments[(e.id+j)%fragments.length]));
        }
        debris.current.count=Math.min(SHARDS,d.shards);
        debris.current.instanceMatrix.needsUpdate=true;
        if(debris.current.instanceColor) debris.current.instanceColor.needsUpdate=true;
        if(++d.smashes%3===0) {
          const i=d.cones++%CONES,x=cx+ox*.8,z=cz+.23* Math.cos(k);
          obj.position.set(x,heightAt(s.world,x,z)+.202,z);
          obj.rotation.set(0,noise(k+7)*Math.PI*2,-Math.PI*.55,"YXZ");
          obj.scale.setScalar(1);obj.updateMatrix();
          for(const m of [base.current,orange.current,collar.current]) {
            m.count=Math.min(d.cones,CONES);m.setMatrixAt(i,obj.matrix);m.instanceMatrix.needsUpdate=true;
          }
        }
      }
    }
    // When mounted mid-shift (or after a suspended tab), old events may have
    // rolled off. Lost parcels still retain their last bank position.
    if(reset||gap) {
      for(const p of s.parcels)
        if(p.state==="lost"&&!d.boxes.some(b=>b.id===p.id))
          addCarton(d.boxes,d.map,p.id,p.pos,600);
    }
    body.current.count=band.current.count=d.boxes.length;
    if(previousTail!==d.boxes[d.boxes.length-1]?.id) {
      for(let i=0;i<d.boxes.length;i++) body.current.setColorAt(i,color.set(kraft[d.boxes[i].id%kraft.length]));
      if(body.current.instanceColor) body.current.instanceColor.needsUpdate=true;
    }
    for(let i=0;i<d.boxes.length;i++) {
      const b=d.boxes[i], t=clock.elapsedTime+b.phase;
      b.drift+=Math.min(dt,.1);
      const travel=1-(1-Math.min(1,b.drift/b.duration))**1.7;
      const x=b.start.x+(b.end.x-b.start.x)*travel, z=b.start.y+(b.end.y-b.start.y)*travel;
      obj.position.set(x,.039+b.lift*travel+.014*Math.sin(t*1.65)+heightAt(s.world,x,z),z);
      const roll=Math.sin(b.phase);
      obj.rotation.set(.09*roll+.06*Math.cos(t*1.2),(b.id%3===0?1.57:0)+.36*roll+.05*Math.sin(t*.65),.085*Math.sin(t*1.1));
      obj.scale.set(.94+.095*roll,1+.17*Math.cos(b.phase),.93+.11*Math.cos(b.phase));obj.updateMatrix();
      body.current.setMatrixAt(i,obj.matrix);band.current.setMatrixAt(i,obj.matrix);
    }
    if(d.boxes.length) body.current.instanceMatrix.needsUpdate=band.current.instanceMatrix.needsUpdate=true;
  });
  return <>
    <instancedMesh ref={body} args={[carton,undefined,CARTONS]} count={0} frustumCulled={false} castShadow>
      <meshLambertMaterial/>
    </instancedMesh>
    <instancedMesh ref={band} args={[tape,undefined,CARTONS]} count={0} frustumCulled={false}>
      <meshLambertMaterial vertexColors/>
    </instancedMesh>
    <instancedMesh ref={debris} args={[chip,undefined,SHARDS]} count={0} frustumCulled={false}>
      <meshLambertMaterial flatShading/>
    </instancedMesh>
    <instancedMesh ref={base} args={[foot,undefined,CONES]} count={0} frustumCulled={false}>
      <meshLambertMaterial color="#976748"/>
    </instancedMesh>
    <instancedMesh ref={orange} args={[cone,undefined,CONES]} count={0} frustumCulled={false}>
      <meshLambertMaterial color={palette.construction} flatShading/>
    </instancedMesh>
    <instancedMesh ref={collar} args={[stripe,undefined,CONES]} count={0} frustumCulled={false}>
      <meshLambertMaterial color={palette.paper}/>
    </instancedMesh>
  </>;
}
