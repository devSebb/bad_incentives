"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { palette } from "@/lib/design";
import type { Robot, SimState } from "@/lib/sim/types";
import { destination } from "./signals";
import { heightAt } from "./relief";
import { ROLLOUT_SECONDS } from "./dispatch";

function Route({getState,initial}:{getState:()=>SimState;initial:Robot}){
  const n=getState().world.size, color=palette[initial.model], tick=useRef(-1);
  const root=useRef<T.Group>(null!),pin=useRef<T.Mesh>(null!);
  const drawing=useRef<T.Line>(null!);
  const line=useMemo(()=>{
    // Enough space for a safe route plus an entire scenic detour.
    const vertices=2*n*n+2,geo=new T.BufferGeometry();
    geo.setAttribute("position",new T.BufferAttribute(new Float32Array(vertices*3),3).setUsage(T.DynamicDrawUsage));
    geo.setAttribute("lineDistance",new T.BufferAttribute(new Float32Array(vertices),1).setUsage(T.DynamicDrawUsage));
    geo.setDrawRange(0,0);
    const mat=new T.LineDashedMaterial({color,dashSize:.17,gapSize:.14,transparent:true,opacity:.54,depthWrite:false});
    const l=new T.Line(geo,mat);l.frustumCulled=false;return l;
  },[color,n]);
  useEffect(()=>()=>{line.geometry.dispose();line.material.dispose();},[line]);
  useFrame(()=>{
    const state=getState();
    if(tick.current===state.tick)return;
    tick.current=state.tick;
    const r=state.robots.find(r=>r.id===initial.id);
    root.current.visible=!!r&&r.carrying!==null;
    if(!r||!root.current.visible)return;
    const door=destination(state,r.carrying);
    pin.current.visible=!!door;
    if(door){
      const x=door.x+.5,z=door.y+.5;
      pin.current.position.set(x,heightAt(state.world,x,z)+.22,z);
    }
    const geo=drawing.current.geometry,pos=geo.attributes.position,dist=geo.attributes.lineDistance;
    let total=0,px=r.pos.x,pz=r.pos.y;
    const count=Math.min(r.path.length+1,pos.count);
    for(let i=0;i<count;i++){
      const pt=i===0?r.pos:r.path[i-1],x=pt.x,z=pt.y;
      const tile=state.world.tiles[Math.floor(z)*n+Math.floor(x)];
      const y=heightAt(state.world,x,z)+(tile==="bridge"?.225:.155);
      total+=Math.hypot(x-px,z-pz);
      pos.setXYZ(i,x,y,z);dist.setX(i,total);px=x;pz=z;
    }
    geo.setDrawRange(0,count);pos.needsUpdate=true;dist.needsUpdate=true;
  });
  return <group ref={root} visible={false}><primitive ref={drawing} object={line}/>
    <mesh ref={pin} rotation-x={-Math.PI/2}><ringGeometry args={[.29,.355,32]}/>
      <meshBasicMaterial color={color} transparent opacity={.68} depthWrite={false}/>
    </mesh>
  </group>;
}
export default function Routes({getState,rollout}:{getState:()=>SimState;rollout:RefObject<number>}) {
  const group=useRef<T.Group>(null!);
  useFrame(()=>{group.current.visible=rollout.current>=ROLLOUT_SECONDS;});
  return <group ref={group}>{getState().robots.map(r=><Route key={r.id} initial={r} getState={getState}/>)}</group>;
}
