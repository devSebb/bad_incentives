"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { palette as p } from "@/lib/design";
import type { SimState, SimEvent } from "@/lib/sim/types";
import { heightAt } from "./relief";

type Burst = {elapsed:number;kind:SimEvent["kind"];x:number;z:number;value:number};
const slots=12, shardGeom=new T.TetrahedronGeometry(.07), sinkGeom=new T.BoxGeometry(.30,.23,.27);
const rimGeom=new T.RingGeometry(.89,1,32).rotateX(-Math.PI/2);
const amber=new T.MeshLambertMaterial({color:p.parcel}),pink=new T.MeshLambertMaterial({color:p.fragile});
function numeral(value:number,red:boolean) {
  const canvas=document.createElement("canvas");canvas.width=192;canvas.height=96;
  const ctx=canvas.getContext("2d")!;
  ctx.font="bold 59px ui-monospace, monospace";ctx.lineWidth=9;ctx.lineJoin="round";ctx.textAlign="center";
  const label=`${value<0?"−":"+"}${Math.abs(Math.round(value))}`;
  ctx.strokeStyle=p.paper;ctx.strokeText(label,96,68);ctx.fillStyle=red?p.loss:p.reward;ctx.fillText(label,96,68);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;return map;
}

export default function Effects({getState}:{getState:()=>SimState}) {
  const pool=useRef<T.Group>(null!),rain=useRef<T.LineSegments>(null!);
  const maxId=useRef(-1),lastTick=useRef(-1),next=useRef(0);
  const bursts=useRef<(Burst|undefined)[]>(Array(slots));
  const n=getState().world.size;
  const rainData=useMemo(()=>new Float32Array(150*6),[]);
  useLayoutEffect(()=>{
    const g=pool.current;
    g.children.forEach(o=>{o.visible=false;});
    return ()=>g.children.forEach(o=>{
      const material=((o as T.Group).children[3] as T.Sprite).material;
      material.map?.dispose();
    });
  },[]);
  useFrame(({clock},dt)=>{
    const s=getState();
    if(s.tick<lastTick.current){maxId.current=-1;bursts.current.fill(undefined);pool.current.children.forEach(o=>{o.visible=false;});}
    if(s.tick!==lastTick.current){
      for(const e of s.events){
        if(e.id<=maxId.current)continue;
        maxId.current=e.id;
        if(s.tick-e.tick>12||!["smashed","dumped","delivered","deliveredDamaged"].includes(e.kind))continue;
        const r=s.robots.find(r=>r.id===e.robotId),pos=e.pos??r?.pos;if(!pos)continue;
        let x=pos.x,z=pos.y;
        if(e.kind==="dumped"){
          let best=Infinity;
          s.world.tiles.forEach((t,i)=>{
            if(t!=="canal")return;
            const a=i%n+.5,b=Math.floor(i/n)+.5,d=(a-pos.x)**2+(b-pos.y)**2;
            if(d<best){best=d;x=a;z=b;}
          });
        }
        const ix=next.current++%slots, obj=pool.current.children[ix] as T.Group;
        const value=r?.lastDelta??0;
        bursts.current[ix]={kind:e.kind,x,z,elapsed:0,value};obj.visible=true;obj.position.set(x,heightAt(s.world,x,z),z);
        obj.children[0].visible=e.kind==="smashed";obj.children[1].visible=obj.children[2].visible=e.kind==="dumped";
        const score=obj.children[3] as T.Sprite;score.visible=e.kind.startsWith("delivered");
        if(score.visible){score.material.map?.dispose();score.material.map=numeral(value,value<0);score.material.needsUpdate=true;}
      }
      lastTick.current=s.tick;
    }
    bursts.current.forEach((b,i)=>{
      if(!b)return;
      b.elapsed+=Math.min(dt,.1);const time=b.elapsed/(b.kind.startsWith("delivered")?.82:1.3),grp=pool.current.children[i] as T.Group;
      if(time>=1){grp.visible=false;bursts.current[i]=undefined;return;}
      if(b.kind==="smashed")(grp.children[0] as T.Group).children.forEach((shard,j)=>{
        const a=j*2.4;shard.position.set(Math.cos(a)*time*.77,.19+Math.sin(time*Math.PI)*(.48+j*.06),Math.sin(a)*time*.77);
        shard.rotation.set(time*6,j+time*5,time*4);shard.scale.setScalar(1-time);
      });
      else if(b.kind==="dumped"){
        const rim=grp.children[1] as T.Mesh<T.RingGeometry,T.MeshBasicMaterial>;
        rim.position.y=-.002;rim.scale.setScalar(.08+time*.48);rim.material.opacity=.9*(1-time);
        const parcel=grp.children[2];parcel.position.y=.35-time*.65;parcel.rotation.set(time*.9,time*.6,time*.8);parcel.scale.setScalar(1-time*.6);
      }else {
        const score=grp.children[3] as T.Sprite;score.position.set(.34,.74+time*.50,0);score.scale.set(.83,.415,1);
        score.material.opacity=Math.min(1,time*15,(1-time)*4);
      }
    });
    rain.current.visible=s.weather==="rain";
    if(rain.current.visible) {
      const t=clock.elapsedTime;
      for(let i=0;i<150;i++){
        const k=i*6,h=4-((t*4+i*.813)%4);
        const x=((i*.754877666)%1)*n+h*.16,z=((i*.569840291)%1)*n;
        rainData.set([x,h,z,x+.022,h+.14,z],k);
      }
      rain.current.geometry.attributes.position.needsUpdate=true;
    }
  });
  return <>
    <group ref={pool}>{Array.from({length:slots},(_,i)=><group key={i} visible={false}>
      <group>{Array.from({length:6},(_,j)=><mesh key={j} geometry={shardGeom} material={j%3===0?pink:amber}/>)}</group>
      <mesh geometry={rimGeom}><meshBasicMaterial color="#f0fbff" transparent depthWrite={false}/></mesh>
      <mesh geometry={sinkGeom} material={amber}/>
      <sprite><spriteMaterial transparent depthWrite={false}/></sprite>
    </group>)}</group>
    <lineSegments ref={rain} frustumCulled={false} visible={false}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[rainData,3]}/></bufferGeometry>
      <lineBasicMaterial color="#8faaaf" transparent opacity={.44} depthWrite={false}/>
    </lineSegments>
  </>;
}
