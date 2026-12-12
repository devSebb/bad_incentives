"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { palette as p } from "@/lib/design";
import type { SimState, SimEvent, World } from "@/lib/sim/types";
import { heightAt } from "./relief";
import type { RainTrack } from "./weather";
import { createSplashAssets, useMountAssets } from "./assets";

type Burst = {elapsed:number;kind:SimEvent["kind"];x:number;z:number;value:number};
const slots=12, shardGeom=new T.TetrahedronGeometry(.07), sinkGeom=new T.BoxGeometry(.30,.23,.27);
const rimGeom=new T.RingGeometry(.89,1,32).rotateX(-Math.PI/2);
const amber=new T.MeshLambertMaterial({color:p.parcel}),pink=new T.MeshLambertMaterial({color:p.fragile});
const DROPS=150, SPLASHES=36, RAIN_OPACITY=.44;
const splashAssets=()=>createSplashAssets(SPLASHES);
function landing(w:World,x:number,z:number) {
  const t=w.tiles[Math.floor(z)*w.size+Math.floor(x)];
  if(t===undefined||t==="house"||t==="warehouse")return null;
  if(t==="canal")return .001;
  if(t==="bridge")return .19;
  return heightAt(w,x,z)+(t==="ground"?.078:.122);
}
function numeral(value:number,red:boolean) {
  const canvas=document.createElement("canvas");canvas.width=192;canvas.height=96;
  const ctx=canvas.getContext("2d")!;
  ctx.font="bold 59px ui-monospace, monospace";ctx.lineWidth=9;ctx.lineJoin="round";ctx.textAlign="center";
  const label=`${value<0?"−":"+"}${Math.abs(Math.round(value))}`;
  ctx.strokeStyle=p.paper;ctx.strokeText(label,96,68);ctx.fillStyle=red?p.loss:p.reward;ctx.fillText(label,96,68);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;return map;
}

export default function Effects({getState,weather}:{getState:()=>SimState;weather?:RefObject<RainTrack>}) {
  const pool=useRef<T.Group>(null!),rain=useRef<T.LineSegments>(null!),rainMat=useRef<T.LineBasicMaterial>(null!);
  const splashes=useRef<T.InstancedMesh>(null),landed=useRef<{world:World|null;y:Float32Array}>({world:null,y:new Float32Array(SPLASHES)});
  const maxId=useRef(-1),lastTick=useRef(-1),next=useRef(0),reduced=useRef(false);
  const bursts=useRef<(Burst|undefined)[]>(Array(slots));
  const n=getState().world.size;
  const rainData=useMemo(()=>new Float32Array(DROPS*6),[]);
  const splash=useMountAssets(splashAssets);
  const obj=useMemo(()=>new T.Object3D(),[]);
  useEffect(()=>{reduced.current=window.matchMedia("(prefers-reduced-motion: reduce)").matches;},[]);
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
    const mix=weather?weather.current.mix:s.weather==="rain"?1:0;
    rain.current.visible=mix>.002;
    rainMat.current.opacity=RAIN_OPACITY*mix;
    const ripples=splashes.current;
    if(ripples)ripples.visible=rain.current.visible&&!reduced.current;
    if(rain.current.visible) {
      const t=clock.elapsedTime,drops=rain.current.geometry.attributes.position as T.BufferAttribute;
      for(let i=0;i<DROPS;i++){
        const h=4-((t*4+i*.813)%4);
        const x=((i*.754877666)%1)*n+h*.16,z=((i*.569840291)%1)*n;
        drops.setXYZ(i*2,x,h,z);drops.setXYZ(i*2+1,x+.022,h+.14,z);
      }
      drops.needsUpdate=true;
    }
    if(ripples?.visible){
      const land=landed.current;
      if(land.world!==s.world){
        land.world=s.world;
        for(let i=0;i<SPLASHES;i++)land.y[i]=landing(s.world,((i*.754877666)%1)*n,((i*.569840291)%1)*n)??NaN;
      }
      const alpha=ripples.geometry.attributes.instanceAlpha as T.InstancedBufferAttribute,t=clock.elapsedTime;
      let count=0;
      for(let i=0;i<SPLASHES;i++){
        const y=land.y[i],age=((t*4+i*.813)%4)/4/.3;
        if(Number.isNaN(y)||age>=1)continue;
        obj.position.set(((i*.754877666)%1)*n,y,((i*.569840291)%1)*n);obj.rotation.set(0,0,0);
        obj.scale.setScalar(.05+.13*age);obj.updateMatrix();ripples.setMatrixAt(count,obj.matrix);
        alpha.setX(count++,mix*(1-age));
      }
      ripples.count=count;
      if(count){ripples.instanceMatrix.needsUpdate=true;alpha.needsUpdate=true;}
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
      <lineBasicMaterial ref={rainMat} color="#8faaaf" transparent opacity={RAIN_OPACITY} depthWrite={false}/>
    </lineSegments>
    {splash&&<instancedMesh ref={splashes} args={[splash.geometry,splash.material,SPLASHES]} count={0} frustumCulled={false} visible={false} renderOrder={1}/>}
  </>;
}
