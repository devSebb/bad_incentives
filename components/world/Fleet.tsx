"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { palette as p } from "@/lib/design";
import type { Mood, Robot, RobotModel, SimState } from "@/lib/sim/types";
import { RobotContact } from "./Contact";
import { heightAt } from "./relief";
import { canShowThought } from "./visibility";

const wheel = new T.CylinderGeometry(1,1,1,18).rotateZ(Math.PI/2);
const orb = new T.SphereGeometry(1,12,8);
const rod = new T.CylinderGeometry(1,1,1,10);
const shared = new T.MeshLambertMaterial({vertexColors:true});
const shellCache = new Map<RobotModel,T.BufferGeometry>();
const faceCache = new Map<Mood,T.CanvasTexture>();
const stickerGeom = new T.BoxGeometry(.08,.007,.13);
const cardboard = new T.BoxGeometry(.36,.24,.28);
const parcelTape = new T.BoxGeometry(.075,.009,.282);
const tapeMat = new T.MeshLambertMaterial({color:"#f1d9a9"});
const fragileMat = new T.MeshLambertMaterial({color:p.fragile});
const faceGeom = new T.PlaneGeometry(.52,.255);
const dustMat = new T.MeshLambertMaterial({color:"#c6c3b8"});

// Bake the chassis, bumper, wheel hubs, treads, roof vents and trim into a
// single coloured mesh per model; independent motion is reserved for the cab.
function shell(model: RobotModel) {
  const existing=shellCache.get(model); if(existing) return existing;
  const parts:T.BufferGeometry[]=[];
  function add(shape:T.BufferGeometry,color:string,x:number,y:number,z:number,sx=1,sy=1,sz=1) {
    const data=shape.index?shape.toNonIndexed():shape.clone();
    data.deleteAttribute("uv"); data.deleteAttribute("tangent");
    data.scale(sx,sy,sz).translate(x,y,z);
    const c=new T.Color(color), rgb=new Float32Array(data.attributes.position.count*3);
    for(let i=0;i<rgb.length;i+=3){rgb[i]=c.r;rgb[i+1]=c.g;rgb[i+2]=c.b;}
    data.setAttribute("color",new T.BufferAttribute(rgb,3)); parts.push(data);
  }
  function rounded(x:number,y:number,z:number,w:number,h:number,d:number,r:number,c:string) {
    const g=new RoundedBoxGeometry(w,h,d,2,r); add(g,c,x,y,z); g.dispose();
  }
  const tint=p[model], rubber="#303535", chassis="#465151";
  rounded(0,.23,-.01,.62,.23,.77,.075,chassis);
  rounded(0,.34,-.055,.65,.25,.69,.095,"#fff9e9");
  rounded(0,.55,.085,.68,.43,.53,.135,tint);
  rounded(0,.565,.328,.59,.315,.105,.073,rubber);
  rounded(0,.373,-.30,.62,.12,.24,.045,tint);
  rounded(0,.251,.369,.53,.065,.064,.03,"#e8e7db");
  for(const s of [-1,1]){
    add(wheel,rubber,s*.312,.165,-.05,.14,.165,.165);
    add(wheel,"#b9c0ba",s*.389,.165,-.05,.022,.10,.10);
    add(wheel,tint,s*.405,.165,-.05,.021,.055,.055);
    for(let j=0;j<3;j++) rounded(s*.323,.321,-.095-j*.063,.011,.05,.029,.004,chassis);
    // Model insignia stamped into both cheeks: a speed slash, a clerk's
    // ruled inventory plate, or dice pips. Visible even when driving away.
    rounded(s*.337,.54,.06,.014,.135,.16,.005,"#f6f4e8");
    if(model==="gambler"){
      for(const o of [-.033,.033])add(orb,chassis,s*.347,.54+o,.06+o,.008,.013,.013);
    }else{
      for(let j=0;j<(model==="clerk"?3:2);j++)
        rounded(s*.348,.506+j*.032,.06+(model==="sprinter"?(j-1)*.027:0),.007,.012,.09,.002,chassis);
    }
    add(orb,"#fff5c9",s*.238,.295,.379,.038,.027,.016);
  }
  // Rear parcel shelf and pack-retaining lip.
  rounded(0,.425,-.36,.52,.045,.39,.018,"#9b9f97");
  rounded(0,.47,-.53,.51,.072,.04,.012,"#c6c8bd");
  const merged=mergeGeometries(parts)!;
  parts.forEach(g=>g.dispose()); shellCache.set(model,merged); return merged;
}

function face(mood:Mood) {
  const old=faceCache.get(mood); if(old) return old;
  const canvas=document.createElement("canvas"); canvas.width=192;canvas.height=94;
  const ctx=canvas.getContext("2d")!;
  ctx.lineWidth=7;ctx.lineJoin="round";ctx.lineCap="round";ctx.strokeStyle=ctx.fillStyle="#f0fff1";
  for(const x of [57,135]){
    ctx.beginPath();
    if(mood==="working"||mood==="tired"){ctx.ellipse(x,44,12,mood==="working"?17:7,0,0,Math.PI*2);ctx.fill();}
    else if(mood==="idle"){ctx.moveTo(x-11,49);ctx.lineTo(x+11,49);ctx.stroke();}
    else if(mood==="happy"){ctx.moveTo(x-13,47);ctx.quadraticCurveTo(x,19,x+13,47);ctx.stroke();}
    else if(mood==="fined"){const s=x<90?1:-1;ctx.moveTo(x-8*s,31);ctx.lineTo(x+7*s,44);ctx.lineTo(x-9*s,55);ctx.stroke();}
    else{ctx.moveTo(x-10,31);ctx.lineTo(x+10,53);ctx.moveTo(x+10,31);ctx.lineTo(x-10,53);ctx.stroke();}
  }
  if(mood==="tired"){
    ctx.beginPath();ctx.fillStyle="#9cdceb";ctx.moveTo(164,18);ctx.quadraticCurveTo(151,38,164,38);ctx.quadraticCurveTo(175,36,164,18);ctx.fill();
  }
  ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(90,62);ctx.quadraticCurveTo(96,mood==="happy"?70:64,102,62);ctx.stroke();
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;faceCache.set(mood,map);return map;
}

type Props={getState:()=>SimState;onRobotClick?:(id:number)=>void;portal:RefObject<HTMLElement>;interactive:boolean};
function Bot({initial,getState,onRobotClick,portal,interactive}:{initial:Robot}&Props) {
  const root=useRef<T.Group>(null!),cab=useRef<T.Group>(null!),antenna=useRef<T.Group>(null!),pack=useRef<T.Group>(null!);
  const tag=useRef<T.Mesh>(null!), eyes=useRef<T.MeshBasicMaterial>(null!), light=useRef<T.MeshBasicMaterial>(null!);
  const carton=useRef<T.MeshLambertMaterial>(null!),dust=useRef<T.Group>(null!);
  const card=useRef<HTMLDivElement>(null),label=useRef<HTMLSpanElement>(null);
  const hover=useRef(false), prevMood=useRef<Mood|null>(null),prevText=useRef(""), initialized=useRef(false);
  const gl=useThree(s=>s.gl);
  const body=useMemo(()=>shell(initial.model),[initial.model]);
  useEffect(()=>()=>{if(hover.current)gl.domElement.style.removeProperty("cursor");},[gl]);
  useFrame(({clock,size},dt)=>{
    const state=getState(),r=state.robots.find(v=>v.id===initial.id);if(!r)return;
    const elapsed=clock.elapsedTime,t=elapsed+r.id*.7,follow=1-Math.exp(-Math.min(dt,.1)*15);
    const obj=root.current,spin=Math.PI/2-r.heading;
    const delta=Math.atan2(Math.sin(spin-obj.rotation.y),Math.cos(spin-obj.rotation.y));
    const tile=state.world.tiles[Math.floor(r.pos.y)*state.world.size+Math.floor(r.pos.x)];
    const floor=(tile==="bridge"?.185:.115)+heightAt(state.world,r.pos.x,r.pos.y);
    if(!initialized.current||Math.hypot(obj.position.x-r.pos.x,obj.position.z-r.pos.y)>3) {
      obj.position.set(r.pos.x,floor,r.pos.y);obj.rotation.y=spin;initialized.current=true;
    }else{
      obj.position.x+=(r.pos.x-obj.position.x)*follow;obj.position.z+=(r.pos.y-obj.position.z)*follow;
      obj.position.y+=(floor-obj.position.y)*follow;obj.rotation.y+=delta*follow;
    }
    const moving=!["stranded","charging","idle"].includes(r.activity), fast=r.pace==="sprint"&&moving;
    cab.current.position.y=moving?.018*Math.abs(Math.sin(t*(fast?24:13))):.004*Math.sin(t*3);
    cab.current.rotation.z+=((r.mood==="stranded"?.25:Math.max(-.16,Math.min(.16,delta*.20)))-cab.current.rotation.z)*follow;
    antenna.current.rotation.x=.08+Math.sin(t*(fast?18:8))*(moving?.13:.04);
    light.current.color.set(r.mood==="stranded"?(Math.sin(t*8)>0?p.loss:"#6d4741"):p[r.model]);
    if(prevMood.current!==r.mood){eyes.current.map=face(r.mood);eyes.current.needsUpdate=true;prevMood.current=r.mood;}
    pack.current.visible=r.carrying!==null;
    if(pack.current.visible){
      const parcel=state.parcels.find(v=>v.id===r.carrying);
      tag.current.visible=Boolean(parcel?.fragile);carton.current.color.set(parcel?.damaged?p.damaged:p.parcel);
      pack.current.rotation.z=parcel?.damaged?.18:0;pack.current.scale.y=parcel?.damaged?.77:1;
    }
    dust.current.visible=fast;
    if(fast)dust.current.children.forEach((v,i)=>{
      const age=(t*2.6+i*.34)%1;v.position.set((i-1)*.085,.09+age*.15,-.44-age*.43);
      v.scale.setScalar(.051*Math.sin(age*Math.PI));
    });
    const show=canShowThought(state,r,size.width<560?1:3);
    if(card.current&&label.current){
      card.current.style.opacity=show||hover.current?"1":"0";
      const text=show?r.thought!:"";
      if(prevText.current!==text){label.current.textContent=text; prevText.current=text;}
    }
  });
  return <group ref={root} position={[initial.pos.x,.115,initial.pos.y]}
    onClick={e=>{if(onRobotClick){e.stopPropagation();onRobotClick(initial.id);}}}
    onPointerOver={e=>{if(interactive||onRobotClick){e.stopPropagation();hover.current=true;if(onRobotClick)gl.domElement.style.setProperty("cursor","pointer");}}}
    onPointerOut={()=>{hover.current=false;if(onRobotClick)gl.domElement.style.removeProperty("cursor");}}>
    <RobotContact/>
    <group ref={cab}>
      <mesh geometry={body} material={shared} castShadow receiveShadow/>
      <mesh geometry={faceGeom} position={[0,.565,.383]}>
        <meshBasicMaterial ref={eyes} transparent depthWrite={false} toneMapped={false}/>
      </mesh>
      <group ref={antenna} position={[.224,.7,-.018]}>
        <mesh geometry={rod} scale={[.016,.236,.016]} position-y={.115}><meshLambertMaterial color="#56615f"/></mesh>
        <mesh geometry={orb} scale={.062} position-y={.25}><meshBasicMaterial ref={light} color={p[initial.model]}/></mesh>
      </group>
      <group ref={pack} position={[0,.565,-.368]}>
        <mesh geometry={cardboard} castShadow><meshLambertMaterial ref={carton} color={p.parcel}/></mesh>
        <mesh geometry={parcelTape} position-y={.122} material={tapeMat}/>
        <mesh ref={tag} geometry={stickerGeom} position={[.108,.123,.02]} rotation-y={-.2} material={fragileMat}/>
      </group>
    </group>
    <group ref={dust}>{[0,1,2].map(i=><mesh key={i} geometry={orb} material={dustMat}/>)}</group>
    <Html portal={portal} position={[0,1.08,0]} zIndexRange={[3,1]}
      style={{pointerEvents:"none",transform:"translate(-50%, -100%)"}}>
      <div ref={card} style={{opacity:0,transition:"opacity 360ms",padding:"6px 9px",width:"max-content",maxWidth:162,
        border:"1px solid #d9d6cd",borderRadius:6,background:"#fffefaee",boxShadow:"0 2px 5px #27282012",
        font:"10px/1.35 var(--font-geist-mono, ui-monospace), monospace",color:p.ink}}>
        <b style={{color:p[initial.model],marginRight:4}}>{initial.name}</b><span ref={label}/>
      </div>
    </Html>
  </group>;
}
export default function Fleet(props:Props) {
  return <>{props.getState().robots.map(r=><Bot key={`${r.id}-${r.model}`} initial={r} {...props}/>)}</>;
}
