"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as T from "three";
import type { SimState } from "@/lib/sim/types";
import { orderQueues, districtTone } from "./signals";

export type Address = {id:number; x:number; y:number; z:number; district:"hill"|"near"};
export type Plate = {x:number; y:number; z:number; district:"hill"|"near"};
export function DistrictPlate({x,y,z,district}:Plate) {
  const map=useMemo(()=>{
    const canvas=document.createElement("canvas");canvas.width=512;canvas.height=128;
    const c=canvas.getContext("2d")!;
    c.fillStyle="#f7f6ef";c.fillRect(0,0,512,128);
    c.strokeStyle=districtTone[district];c.lineWidth=8;c.strokeRect(5,5,502,118);
    c.fillStyle=district==="hill"?"#496879":"#826345";c.font="bold 76px monospace";c.textAlign="center";
    c.fillText(district==="hill"?"H I L L":"N E A R",256,91);
    const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;return map;
  },[district]);
  useEffect(()=>()=>map.dispose(),[map]);
  return <group position={[x,y,z]} rotation-y={Math.PI/4}>
    {[-.52,.52].map(u=><mesh key={u} position={[u,.095,0]}><boxGeometry args={[.06,.21,.10]}/>
      <meshLambertMaterial color="#a6aaa0"/></mesh>)}
    <group position-y={.25} rotation-x={-Math.PI/4}>
      <mesh><boxGeometry args={[1.94,.52,.045]}/><meshLambertMaterial color={districtTone[district]}/></mesh>
      <mesh position-z={.025}><planeGeometry args={[1.90,.48]}/><meshBasicMaterial map={map} toneMapped={false}/></mesh>
    </group>
  </group>;
}

export function Orders({getState,addresses,portal}:{
  getState:()=>SimState;addresses:Address[];portal:RefObject<HTMLElement>;
}){
  const badges=useRef(new Map<number,HTMLSpanElement>()),tick=useRef(-1);
  useFrame(()=>{
    const s=getState();if(s.tick===tick.current||badges.current.size!==addresses.length)return;
    tick.current=s.tick;const queues=orderQueues(s.parcels,s.tick);
    for(const h of addresses){
      const el=badges.current.get(h.id);if(!el)continue;
      const q=queues.get(h.id);el.hidden=!q;
      if(!q)continue;
      const label=`×${q.count}`;
      if(el.textContent!==label)el.textContent=label;
      el.style.background=q.late?"#fff0eb":"#fffdf4";
      el.style.color=q.late?"#ad302c":"#57544a";
      el.style.borderColor=q.late?"#dd7869":districtTone[h.district];
      el.setAttribute("aria-label",`${h.district} house ${h.id+1}: ${q.count} waiting${q.late?", overdue":""}`);
    }
  });
  return <>{addresses.map(h=><Html key={h.id} portal={portal} position={[h.x,h.y,h.z]} zIndexRange={[1,1]} center
    style={{pointerEvents:"none",lineHeight:1}}>
    <span ref={el=>{if(el)badges.current.set(h.id,el);else badges.current.delete(h.id);}} hidden
      style={{padding:"1px 4px",border:"1px solid",borderRadius:4,
        font:"600 10px/1.15 var(--font-geist-mono, ui-monospace), monospace",boxShadow:"0 1px 2px #22221b12"}}/>
  </Html>)}</>;
}
