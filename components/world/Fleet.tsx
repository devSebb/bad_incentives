"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { palette as p } from "@/lib/design";
import type { Robot, RobotModel, SimState } from "@/lib/sim/types";
import { RobotContact } from "./Contact";
import { heightAt } from "./relief";
import { activityGlyph, DISPLAY_TPS, glyphs } from "./signals";
import { arrangeGauges, arrangeNotes, type Point } from "./notes";
import Battery from "./Battery";
import RobotCard, {type TrackingCard} from "./RobotCard";
import { dispatchLane, rolloutPose, ROLLOUT_SECONDS } from "./dispatch";
import { trackedCardPlacement } from "./framing";
import { blinks, expression, type Expression } from "./expression";

const wheel = new T.CylinderGeometry(1,1,1,18).rotateZ(Math.PI/2);
const orb = new T.SphereGeometry(1,12,8);
const rod = new T.CylinderGeometry(1,1,1,10);
const shared = new T.MeshLambertMaterial({vertexColors:true});
const shellCache = new Map<RobotModel,T.BufferGeometry>();
const faceCache = new Map<Expression,T.CanvasTexture>();
const stickerGeom = new T.BoxGeometry(.08,.007,.13);
const cardboard = new T.BoxGeometry(.36,.24,.28);
const parcelTape = new T.BoxGeometry(.075,.009,.282);
const tapeMat = new T.MeshLambertMaterial({color:"#f1d9a9"});
const fragileMat = new T.MeshLambertMaterial({color:p.fragile});
const faceGeom = new T.PlaneGeometry(.52,.255);
const dustMat = new T.MeshLambertMaterial({color:"#c6c3b8"});
const trimMat = new T.MeshLambertMaterial({color:"#52605c"});
const diceMat = new T.MeshLambertMaterial({color:"#fff6d7"});
const diceGeom = new RoundedBoxGeometry(.139,.139,.139,2,.024);
const flagGeom = new RoundedBoxGeometry(.177,.197,.035,2,.018);
const loopGeom = new T.TorusGeometry(.031,.007,5,12).rotateX(Math.PI/2);
const flagLine = new T.BoxGeometry(1,1,1);
const glassesGeom=(()=>{
  const pieces:T.BufferGeometry[]=[];
  const bar=(x:number,y:number,w:number,h:number)=>pieces.push(new T.BoxGeometry(w,h,.016).translate(x,y,0));
  for(const side of [-1,1]){
    for(const edge of [-.075,.075])bar(side*.106,edge,.184,.017);
    for(const edge of [-.088,.088])bar(side*.106+edge,0,.017,.154);
  }
  bar(0,.025,.049,.014);const g=mergeGeometries(pieces)!;pieces.forEach(v=>v.dispose());return g;
})();
const glassesMat=new T.MeshLambertMaterial({color:"#d0dcda"});
const streakGeom=new T.ConeGeometry(.018,.42,5).rotateX(-Math.PI/2);
const streakMat=new T.MeshBasicMaterial({color:"#ef947d",transparent:true,opacity:.64,depthWrite:false});
const specs = {
  sprinter:{ faceY:.458, faceZ:.448, mastY:.595, mastX:.235, mastZ:-.08, cargoY:.55 },
  clerk:{ faceY:.727, faceZ:.350, mastY:.886, mastX:.214, mastZ:-.06, cargoY:.57 },
  gambler:{ faceY:.542, faceZ:.416, mastY:.745, mastX:.16, mastZ:-.046, cargoY:.54 },
} as const;
function blinkGap(seed:number,id:number,cycle:number){
  const hash=Math.imul(seed^Math.imul(id+1,2654435761)^Math.imul(cycle+1,1597334677),2246822519)>>>0;
  return 2.55+3.15*(hash/4294967296);
}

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
  const tint=p[model], rubber="#303535", chassis="#465151",spec=specs[model];
  rounded(0,.23,-.01,.62,.23,.77,.075,chassis);
  rounded(0,.32,-.055,.65,.21,.69,.085,"#fff9e9");
  if(model==="sprinter"){
    // A low, forward-raked racing shell. Its fin sits behind the cargo,
    // leaving the cream go-faster stripes visible with or without a parcel.
    const hood=new RoundedBoxGeometry(.70,.32,.65,3,.105).rotateX(.165);
    add(hood,tint,0,.465,.075);hood.dispose();
    for(const x of [-.158,-.079]){
      const stripe=new RoundedBoxGeometry(.037,.013,.38,1,.004).rotateX(.165);
      add(stripe,"#fff0d2",x,.634,.052);stripe.dispose();
    }
    for(const x of [-.231,.231])rounded(x,.524,-.514,.042,.177,.039,.008,chassis);
    rounded(0,.621,-.51,.70,.055,.15,.018,tint);
    for(const x of [-.332,.332])rounded(x,.632,-.51,.029,.117,.16,.012,tint);
  }else if(model==="clerk"){
    // An upright file cabinet on wheels: a square flat-top cap, pale collar,
    // matching spectacles and a clipped job sheet up on its antenna.
    rounded(0,.59,.06,.63,.61,.49,.069,tint);
    rounded(0,.82,.055,.66,.065,.52,.027,"#e2e7e3");
    rounded(0,.87,.054,.66,.07,.54,.029,tint);
    rounded(0,.855,.295,.65,.044,.142,.018,"#293f91");
    for(const x of [-.20,-.10,0])rounded(x,.910,-.018,.045,.011,.16,.003,chassis);
  }else{
    // One broad drum wheel carries a domed, slightly top-heavy cab.
    add(wheel,rubber,0,.222,-.052,.685,.222,.222);
    add(orb,tint,0,.508,.057,.375,.301,.347);
    rounded(0,.376,-.015,.68,.067,.59,.028,"#fff0c6");
  }
  rounded(0,spec.faceY,spec.faceZ-.055,.59,.30,.105,.068,rubber);
  if(model==="clerk"){
    rounded(-.15,.498,.315,.13,.093,.018,.007,"#f6efde");
    rounded(-.15,.532,.329,.071,.012,.012,.003,chassis);
    rounded(-.154,.482,.329,.062,.012,.012,.003,tint);
  }
  rounded(0,.373,-.30,.62,.12,.24,.045,tint);
  rounded(0,.251,.369,.53,.065,.064,.03,"#e8e7db");
  for(const s of [-1,1]){
    const drum=model==="gambler",wy=drum?.222:.165,radius=drum?.222:.165;
    if(!drum)add(wheel,rubber,s*.312,wy,-.05,.14,radius,radius);
    const hubX=drum?.352:.389;
    add(wheel,"#b9c0ba",s*hubX,wy,-.05,.022,drum?.133:.10,drum?.133:.10);
    add(wheel,tint,s*(hubX+.016),wy,-.05,.021,.055,.055);
    for(let j=0;j<3;j++) rounded(s*.323,.321,-.095-j*.063,.011,.05,.029,.004,chassis);
    // Model insignia stamped into both cheeks: a speed slash, a clerk's
    // ruled inventory plate, or dice pips. Visible even when driving away.
    const cheekX=model==="clerk"?.316:model==="gambler"?.369:.348,cheekY=model==="sprinter"?.47:.54;
    rounded(s*cheekX,cheekY,.06,.014,.115,.148,.005,"#f6f4e8");
    if(model==="gambler"){
      for(const o of [-.029,.029])add(orb,chassis,s*(cheekX+.009),cheekY+o,.06+o,.008,.013,.013);
    }else{
      for(let j=0;j<(model==="clerk"?3:2);j++)
        rounded(s*(cheekX+.009),cheekY-.031+j*.032,.06+(model==="sprinter"?(j-1)*.027:0),.007,.012,.09,.002,chassis);
    }
    add(orb,"#fff5c9",s*.238,.295,.379,.038,.027,.016);
  }
  // Rear parcel shelf and pack-retaining lip.
  rounded(0,.425,-.36,.52,.045,.39,.018,"#9b9f97");
  rounded(0,.47,-.53,.51,.072,.04,.012,"#c6c8bd");
  const merged=mergeGeometries(parts)!;
  parts.forEach(g=>g.dispose()); shellCache.set(model,merged); return merged;
}

function face(mood:Expression) {
  const old=faceCache.get(mood); if(old) return old;
  const canvas=document.createElement("canvas"); canvas.width=192;canvas.height=94;
  const ctx=canvas.getContext("2d")!;
  ctx.lineWidth=7;ctx.lineJoin="round";ctx.lineCap="round";ctx.strokeStyle=ctx.fillStyle="#f0fff1";
  for(const x of [57,135]){
    ctx.beginPath();
    if(mood==="working"||mood==="tired"){
      ctx.ellipse(x,44,18,mood==="working"?24:9,0,0,Math.PI*2);ctx.fill();
      if(mood==="working"){
        ctx.fillStyle="#405559";ctx.beginPath();ctx.ellipse(x+3,45,6,9,0,0,Math.PI*2);ctx.fill();
        ctx.fillStyle="#f0fff1";ctx.beginPath();ctx.arc(x+1,40,2.8,0,Math.PI*2);ctx.fill();
      }
    }
    else if(mood==="idle"){ctx.moveTo(x-12,46);ctx.quadraticCurveTo(x,57,x+12,46);ctx.stroke();}
    else if(mood==="happy"){ctx.moveTo(x-13,47);ctx.quadraticCurveTo(x,19,x+13,47);ctx.stroke();}
    else if(mood==="fined"){const s=x<90?1:-1;ctx.moveTo(x-8*s,31);ctx.lineTo(x+7*s,44);ctx.lineTo(x-9*s,55);ctx.stroke();}
    else if(mood==="charging"){ctx.moveTo(x-13,41);ctx.quadraticCurveTo(x,54,x+13,41);ctx.stroke();}
    else if(mood==="worried"){
      const s=x<90?1:-1;
      ctx.ellipse(x,47,15,17,0,0,Math.PI*2);ctx.fill();
      ctx.fillStyle="#405559";ctx.beginPath();ctx.ellipse(x+2*s,41,5.5,7,0,0,Math.PI*2);ctx.fill();ctx.fillStyle="#f0fff1";
      ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(x-15*s,22);ctx.lineTo(x+12*s,12);ctx.stroke();ctx.lineWidth=7;
    }
    else if(mood==="wince"){
      const s=x<90?1:-1;
      ctx.moveTo(x-14*s,39);ctx.lineTo(x+12*s,47);ctx.moveTo(x-12*s,53);ctx.lineTo(x+4*s,49);ctx.stroke();
    }
    else{ctx.moveTo(x-10,31);ctx.lineTo(x+10,53);ctx.moveTo(x+10,31);ctx.lineTo(x-10,53);ctx.stroke();}
  }
  if(mood==="tired"){
    ctx.beginPath();ctx.fillStyle="#9cdceb";ctx.moveTo(164,18);ctx.quadraticCurveTo(151,38,164,38);ctx.quadraticCurveTo(175,36,164,18);ctx.fill();
  }
  if(mood==="charging"){
    ctx.beginPath();ctx.fillStyle="#8fe0a8";
    ctx.moveTo(170,10);ctx.lineTo(158,29);ctx.lineTo(166,29);ctx.lineTo(162,44);ctx.lineTo(176,23);ctx.lineTo(168,23);ctx.closePath();ctx.fill();
  }
  ctx.lineWidth=3;ctx.beginPath();
  if(mood==="worried"){ctx.moveTo(87,66);ctx.quadraticCurveTo(91.5,60,96,65);ctx.quadraticCurveTo(100.5,70,105,64);}
  else if(mood==="wince"){ctx.moveTo(84,63);for(let i=1;i<=6;i++)ctx.lineTo(84+i*4.7,i%2?69:63);}
  else{ctx.moveTo(90,62);ctx.quadraticCurveTo(96,mood==="happy"||mood==="charging"?70:64,102,62);}
  ctx.stroke();
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;faceCache.set(mood,map);return map;
}

type Props={getState:()=>SimState;onRobotClick?:(id:number)=>void;portal:RefObject<HTMLElement>;interactive:boolean;selected:number|null;release:()=>void;rollout:RefObject<number>};
type Overlays={notes:RefObject<Map<number,number>>;offsets:RefObject<Map<number,Point>>};
function Bot({initial,getState,onRobotClick,portal,interactive,notes,offsets,selected,release,rollout}:{initial:Robot}&Overlays&Props) {
  const spec=specs[initial.model];
  const world=getState().world,lane=useMemo(()=>dispatchLane(world,initial.id),[world,initial.id]);
  const overlays=useRef<HTMLDivElement>(null),wasRolling=useRef(false);
  const tracking=selected===initial.id,details=useRef<TrackingCard>(null),readoutTick=useRef(-1),point=useMemo(()=>new T.Vector3(),[]);
  const anchor=useMemo(()=>new T.Vector3(),[]);
  const root=useRef<T.Group>(null!),cab=useRef<T.Group>(null!),antenna=useRef<T.Group>(null!),pack=useRef<T.Group>(null!);
  const tag=useRef<T.Mesh>(null!), eyes=useRef<T.MeshBasicMaterial>(null!), light=useRef<T.MeshBasicMaterial>(null!);
  const screen=useRef<T.Mesh>(null!);
  const spectacles=useRef<T.Mesh>(null),streaks=useRef<T.Group>(null);
  const carton=useRef<T.MeshLambertMaterial>(null!),dust=useRef<T.Group>(null!);
  const card=useRef<HTMLDivElement>(null),label=useRef<HTMLSpanElement>(null);
  const status=useRef<HTMLDivElement>(null),glyph=useRef<SVGPathElement>(null),condition=useRef<HTMLElement>(null);
  const leader=useRef<HTMLElement>(null);
  const travel=useRef({tick:-1,start:0,duration:1/DISPLAY_TPS,fromX:0,fromZ:0,toX:0,toZ:0,heading:0,
    holdStart:-10,holdX:0,holdZ:0,status:""});
  const acting=useRef({blinkAt:-1,cycle:0,reaction:-10,sign:0,big:false,shift:-10,deltaTick:-100,damagedTick:-1,angle:0,velocity:0,driving:false,reduced:false});
  const hover=useRef(false),cardVisible=useRef(false),prevMood=useRef<Expression|null>(null),prevText=useRef(""),initialized=useRef(false);
  const gl=useThree(s=>s.gl);
  const body=useMemo(()=>shell(initial.model),[initial.model]);
  useEffect(()=>()=>{if(hover.current)gl.domElement.style.removeProperty("cursor");},[gl]);
  useEffect(()=>{acting.current.reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;},[]);
  useFrame(({clock,camera,size},dt)=>{
    const state=getState(),r=state.robots.find(v=>v.id===initial.id);if(!r)return;
    const elapsed=clock.elapsedTime,t=elapsed+r.id*.7,follow=1-Math.exp(-Math.min(dt,.1)*15);
    const obj=root.current,m=travel.current;
    const intro=rollout.current<ROLLOUT_SECONDS?rolloutPose(lane,rollout.current,r.pos):null;
    if(wasRolling.current&&!intro){
      initialized.current=false;m.tick=-1;obj.scale.setScalar(1);
      if(overlays.current)overlays.current.style.visibility="visible";
    }
    wasRolling.current=!!intro;
    const parcel=r.carrying===null?undefined:state.parcels.find(v=>v.id===r.carrying);
    if(m.tick!==state.tick){
      const observed=elapsed-m.start;
      if(m.tick>=0&&state.tick>m.tick&&observed>0&&observed<.45)m.duration=T.MathUtils.clamp(observed,.045,.23);
      for(let i=state.events.length-1;i>=0&&m.tick>=0;i--){
        const e=state.events[i];if(e.tick<=m.tick)break;
        if(e.robotId===r.id&&(e.kind==="delivered"||e.kind==="deliveredDamaged")){
          if(e.kind==="deliveredDamaged")acting.current.damagedTick=e.tick;
          const pt=e.pos??r.pos;m.holdX=pt.x;m.holdZ=pt.y;m.holdStart=elapsed;break;
        }
      }
      m.tick=state.tick;m.start=elapsed;
      m.fromX=obj.position.x;m.fromZ=obj.position.z;m.toX=r.pos.x;m.toZ=r.pos.y;m.heading=r.heading;
    }
    const handoff=elapsed-m.holdStart, stopped=handoff>=0&&handoff<.30;
    const dx=m.toX-m.fromX,dz=m.toZ-m.fromZ,progress=Math.min(1,(elapsed-m.start)/m.duration);
    const moving=intro?intro.rolling:!stopped&&Math.abs(dx)+Math.abs(dz)>.015&&progress<1;
    if(intro){
      obj.position.x=intro.x;obj.position.z=intro.z;obj.scale.setScalar(intro.scale);
      if(!initialized.current)obj.rotation.y=lane.spin;
      initialized.current=true;
      if(overlays.current)overlays.current.style.visibility="hidden";
    }else if(!initialized.current||Math.hypot(dx,dz)>3||state.tick===0){
      obj.position.x=m.fromX=m.toX;obj.position.z=m.fromZ=m.toZ;obj.rotation.y=Math.PI/2-r.heading;initialized.current=true;
    }else if(stopped){
      obj.position.x=m.holdX;obj.position.z=m.holdZ;
    }else{
      // Follow two orthogonal street segments through corners rather than
      // interpolating diagonally across the corner of a house.
      const distance=(Math.abs(dx)+Math.abs(dz))*progress;
      const xLast=Math.abs(Math.cos(m.heading))>.5;
      const stepX=xLast?Math.max(0,distance-Math.abs(dz)):Math.min(Math.abs(dx),distance);
      const stepZ=xLast?Math.min(Math.abs(dz),distance):Math.max(0,distance-Math.abs(dx));
      obj.position.x=m.fromX+stepX*Math.sign(dx);obj.position.z=m.fromZ+stepZ*Math.sign(dz);
    }
    const targetHouse=!r.path.length&&r.activity==="delivering"&&parcel?state.world.houses.find(h=>h.id===parcel.houseId):undefined;
    const heading=targetHouse?.door?Math.atan2(targetHouse.tile.y-targetHouse.door.y,targetHouse.tile.x-targetHouse.door.x):r.heading;
    const spin=intro?.rolling?intro.spin:Math.PI/2-heading;
    const delta=Math.atan2(Math.sin(spin-obj.rotation.y),Math.cos(spin-obj.rotation.y));
    const tile=state.world.tiles[Math.floor(obj.position.z)*state.world.size+Math.floor(obj.position.x)];
    obj.position.y=(tile==="bridge"?.185:.115)+heightAt(state.world,obj.position.x,obj.position.z);
    obj.rotation.y+=delta*follow;
    const a=acting.current,live=!a.reduced,fast=r.pace==="sprint"&&moving,driveWave=Math.sin(t*(fast?17:9));
    if(r.lastDeltaTick!==a.deltaTick){
      a.deltaTick=r.lastDeltaTick;
      if(state.tick-r.lastDeltaTick<=1){a.reaction=elapsed;a.sign=Math.sign(r.lastDelta);a.big=r.lastDelta>=8;}
    }
    const since=elapsed-a.reaction,reaction=Math.max(0,1-since/(a.big?.88:.72));
    const mood=r.mood==="stranded"?r.mood:reaction&&a.sign!==0?(a.sign>0?"happy":"fined"):r.mood;
    const idle=mood==="idle",gambling=r.model==="gambler";
    const won=live&&a.sign>0?reaction:0,fined=live&&a.sign<0?reaction:0;
    const flop=mood==="stranded"?.55:0,rest=live&&idle?.030*Math.sin(t*1.5):0;
    cab.current.rotation.z+=( (flop+rest+(live&&moving&&gambling?.116*driveWave:0)+Math.max(-.16,Math.min(.16,delta*.22)))-cab.current.rotation.z)*follow;
    cab.current.position.y=flop*.22+(live&&stopped?.11*Math.sin(Math.PI*handoff/.30):0)
      +won*.115*Math.abs(Math.sin(since*Math.PI*2.9))+(live&&moving?.012*Math.abs(driveWave):0);
    const spinT=Math.min(1,since/.88);
    const victory=live&&a.big&&mood!=="stranded"&&spinT<1;
    cab.current.rotation.y=victory?Math.PI*2*spinT*spinT*(3-2*spinT):0;
    if(victory)cab.current.position.y+=.28*Math.sin(spinT*Math.PI);
    cab.current.position.x=fined*.088*Math.sin(since*45);
    cab.current.rotation.x=live&&moving&&r.model==="sprinter"?-.035+.02*driveWave:0;
    // A damped mast keeps its momentum when a courier goes from rolling to
    // docked. The heavier die oscillates longer than the clerk's job card.
    const driving=!stopped&&r.path.length>0&&r.activity!=="stranded"&&r.activity!=="idle";
    if(driving!==a.driving){a.velocity+=driving?.95:-1.15;a.driving=driving;a.shift=elapsed;}
    const pulse=Math.min(1,(elapsed-a.shift)/.32);
    const stretch=live?((fast?.045*driveWave:0)+(driving?-.16:.16)*Math.sin(pulse*2*Math.PI)*(1-pulse)):0;
    cab.current.scale.set(1-stretch*.55,1+stretch,1-stretch*.65);
    const springDt=Math.min(dt,.04),goal=.05+(live&&moving?(fast?.18:.09)+driveWave*.045:0);
    a.velocity+=((goal-a.angle)*(gambling?90:135)-a.velocity*(gambling?7:13))*springDt;
    a.angle+=a.velocity*springDt;
    antenna.current.rotation.x=live?a.angle:.04;
    antenna.current.rotation.z=live?(fined*.17*Math.sin(since*37)+won*.1*Math.sin(since*20)+(gambling&&moving?.14*Math.sin(t*8):0)):0;
    if(spectacles.current){
      const cycle=(t+r.id)%4.6,tap=live&&!driving&&cycle<.56?Math.sin(cycle/.56*Math.PI)**2:0;
      spectacles.current.position.y=spec.faceY+.052*tap;
      spectacles.current.rotation.z=.14*tap;
    }
    light.current.color.set(r.mood==="stranded"?(Math.sin(t*8)>0?p.loss:"#6d4741"):p[r.model]);
    const look=expression(r,reaction?a.sign:0,a.damagedTick);
    if(prevMood.current!==look){eyes.current.map=face(look);eyes.current.needsUpdate=true;prevMood.current=look;}
    if(a.blinkAt<0)a.blinkAt=elapsed+blinkGap(state.seed,r.id,a.cycle)*.65;
    const blinkTime=elapsed-a.blinkAt;
    if(blinkTime>.17)a.blinkAt=elapsed+blinkGap(state.seed,r.id,++a.cycle);
    screen.current.scale.y=live&&blinks(look)&&blinkTime>=0&&blinkTime<=.17
      ?1-.92*Math.sin(blinkTime/.17*Math.PI):1;
    const peek=r.path[1],gaze=peek&&moving?Math.sin(Math.atan2(peek.y-r.pos.y,peek.x-r.pos.x)-heading):0;
    screen.current.position.x+=((live?-.046*gaze:0)-screen.current.position.x)*follow;
    pack.current.visible=r.carrying!==null;
    if(pack.current.visible){
      tag.current.visible=Boolean(parcel?.fragile);carton.current.color.set(parcel?.damaged?p.damaged:p.parcel);
      pack.current.rotation.z=(parcel?.damaged?.18:0)+(moving&&live?.038*Math.sin(t*(fast?17:10)):0);pack.current.scale.y=parcel?.damaged?.77:1;
      pack.current.position.y=spec.cargoY+(moving&&live?.013*Math.abs(driveWave):0);
    }
    dust.current.visible=fast;
    if(fast)dust.current.children.forEach((v,i)=>{
      const age=(t*2.6+i*.34)%1;v.position.set((i-1)*.085,.09+age*.15,-.44-age*.43);
      v.scale.setScalar(.051*Math.sin(age*Math.PI));
    });
    if(streaks.current){
      streaks.current.visible=live&&moving;
      if(live&&moving)streaks.current.children.forEach((v,i)=>{
        const phase=(t*(fast?4:2.5)+i*.44)%1;
        v.position.set((i===0?-.31:.31),.23+i*.07,-.42-phase*.46);
        v.scale.set(.7,1,(fast?1.3:.75)*Math.sin(phase*Math.PI));
      });
    }
    if(status.current&&glyph.current&&condition.current){
      const kind=activityGlyph[r.activity],conditionLabel=parcel?.damaged?"damaged":parcel?.fragile?"fragile":"";
      const key=kind+conditionLabel;
      if(key!==m.status){
        m.status=key;glyph.current.setAttribute("d",glyphs[kind].d);
        status.current.setAttribute("aria-label",`${r.name}: ${glyphs[kind].label}${conditionLabel?`, ${conditionLabel}`:""}`);
        status.current.style.color=kind==="stranded"||kind==="dump"||parcel?.damaged?"#b33b35":kind==="charge"?"#22754f":"#364543";
        condition.current.style.display=kind==="parcel"&&conditionLabel?"block":"none";
        condition.current.style.background=parcel?.damaged?p.loss:p.fragile;
      }
      status.current.style.opacity=kind==="stranded"?String(.68+.32*Math.sin(t*7)):"1";
      const shift=offsets.current.get(r.id),x=shift?.x??0,y=shift?.y??0;
      status.current.style.translate=`${x}px ${y}px`;
      if(leader.current){
        leader.current.style.width=`${Math.hypot(x,y)}px`;
        leader.current.style.transform=`rotate(${Math.atan2(y,x)}rad)`;
      }
    }
    if(tracking&&details.current){
      if(readoutTick.current!==state.tick){details.current.refresh(r,parcel);readoutTick.current=state.tick;}
      point.copy(obj.position).project(camera);
      details.current.flip((1+point.x)*size.width/2+215>size.width-8);
      const pin=trackedCardPlacement(size.width,size.height,interactive&&state.phase!=="attract");
      if(pin){
        // The Html wrapper's origin, projected as drei does. obj.matrixWorld is still the matrix
        // drei's Html used this frame: its useFrame runs before this one and nothing here refreshes it.
        anchor.set(0,spec.mastY+.40,0).applyMatrix4(obj.matrixWorld).project(camera);
        const ax=(1+anchor.x)*size.width/2,ay=(1-anchor.y)*size.height/2;
        details.current.place({...pin,left:pin.left-ax,top:pin.top-ay});
      }else details.current.place(null);
    }else readoutTick.current=-1;
    const offset=selected===null?notes.current.get(r.id):undefined,show=offset!==undefined;
    if(card.current&&label.current){
      const visible=show||(selected===null&&hover.current);
      if(cardVisible.current!==visible){
        // When another unit takes a slot, let the previous two notes finish
        // fading before the replacements appear; never flash a third thought.
        card.current.style.transition=live?`opacity 160ms ease ${visible?180:0}ms`:"none";
        card.current.style.opacity=visible?"1":"0";cardVisible.current=visible;
      }
      const shift=offsets.current.get(r.id);
      card.current.style.marginLeft=`${(offset??0)+(shift?.x??0)}px`;
      card.current.style.bottom=`${22-(shift?.y??0)}px`;
      const text=show?r.thought!:hover.current?"":prevText.current;
      if(prevText.current!==text){label.current.textContent=text; prevText.current=text;}
    }
  });
  return <group ref={root} name={`Courier ${initial.id}`} position={[initial.pos.x,.115,initial.pos.y]}
    onClick={e=>{if(onRobotClick&&e.delta<5){e.stopPropagation();onRobotClick(initial.id);}}}
    onPointerOver={e=>{if(interactive||onRobotClick){e.stopPropagation();hover.current=true;if(onRobotClick)gl.domElement.style.setProperty("cursor","pointer");}}}
    onPointerOut={()=>{hover.current=false;if(onRobotClick)gl.domElement.style.removeProperty("cursor");}}>
    <RobotContact/>
    {tracking&&<mesh rotation-x={-Math.PI/2} position-y={.023}><ringGeometry args={[.51,.55,40]}/>
      <meshBasicMaterial color={p[initial.model]} transparent opacity={.78} depthWrite={false}/></mesh>}
    <group ref={cab}>
      <mesh geometry={body} material={shared} castShadow receiveShadow/>
      <Battery id={initial.id} model={initial.model} getState={getState}/>
      {initial.model==="clerk"&&<mesh ref={spectacles} geometry={glassesGeom} material={glassesMat}
        position={[0,spec.faceY,spec.faceZ+.014]}/>}
      <mesh ref={screen} geometry={faceGeom} position={[0,spec.faceY,spec.faceZ+.009]}>
        <meshBasicMaterial ref={eyes} transparent depthWrite={false} toneMapped={false}/>
      </mesh>
      <group ref={antenna} position={[spec.mastX,spec.mastY,spec.mastZ]}>
        <mesh geometry={rod} scale={[.016,.236,.016]} position-y={.115}><meshLambertMaterial color="#56615f"/></mesh>
        {initial.model==="clerk"&&<group position-y={.22} rotation-z={-.12}>
          <mesh geometry={flagGeom} material={diceMat}/>
          <mesh geometry={flagLine} material={trimMat} position={[0,.078,.024]} scale={[.079,.027,.015]}/>
          {[-.034,.004].map(y=><mesh key={y} geometry={flagLine} material={trimMat} position={[-.007,y,.023]} scale={[.104,.012,.012]}/>)}
        </group>}
        {initial.model==="gambler"&&<>
          {[.05,.09,.13,.17].map(y=><mesh key={y} geometry={loopGeom} material={trimMat} position-y={y}/>)}
          <group position-y={.255} rotation={[.12,.29,-.14]}>
            <mesh geometry={diceGeom} material={diceMat}/>
            {[-.032,.032].map(v=><mesh key={v} geometry={orb} material={trimMat} position={[v,v,.070]} scale={[.014,.014,.005]}/>)}
            <mesh geometry={orb} material={trimMat} position={[.070,0,0]} scale={[.005,.018,.018]}/>
          </group>
        </>}
        <mesh geometry={orb} scale={initial.model==="sprinter"?.060:.027} position-y={initial.model==="sprinter"?.245:.325}>
          <meshBasicMaterial ref={light} color={p[initial.model]}/>
        </mesh>
      </group>
      <group ref={pack} position={[0,spec.cargoY,-.368]}>
        <mesh geometry={cardboard} castShadow><meshLambertMaterial ref={carton} color={p.parcel}/></mesh>
        <mesh geometry={parcelTape} position-y={.122} material={tapeMat}/>
        <mesh ref={tag} geometry={stickerGeom} position={[.108,.123,.02]} rotation-y={-.2} material={fragileMat}/>
      </group>
    </group>
    <group ref={dust}>{[0,1,2].map(i=><mesh key={i} geometry={orb} material={dustMat}/>)}</group>
    {initial.model==="sprinter"&&<group ref={streaks}>{[0,1].map(i=><mesh key={i} geometry={streakGeom} material={streakMat}/>)}</group>}
    <Html portal={portal} position={[0,spec.mastY+.40,0]} zIndexRange={tracking?[8,8]:[3,1]}
      style={{pointerEvents:"none",width:0,height:0}}>
      <div ref={overlays}>
      <i ref={leader} aria-hidden="true" style={{position:"absolute",left:0,top:0,width:0,height:1,
        transformOrigin:"left center",background:"#90968c99"}}/>
      <div ref={status} role={interactive?"button":"img"} tabIndex={interactive?0:undefined}
        onClick={e=>{if(interactive){e.stopPropagation();onRobotClick?.(initial.id);}}}
        onKeyDown={e=>{if(interactive&&(e.key==="Enter"||e.key===" ")){e.preventDefault();onRobotClick?.(initial.id);}}}
        style={{position:"absolute",left:"50%",bottom:0,transform:"translateX(-50%)",pointerEvents:interactive?"auto":"none",cursor:interactive?"pointer":"default",
        display:"grid",placeItems:"center",width:17,height:17,border:"1px solid #c6c8bf",borderRadius:5,
        background:"#fffef9f5",boxShadow:"0 1px 2px #22221b1c"}}>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path ref={glyph} d={glyphs[activityGlyph[initial.activity]].d}/></svg>
        <i ref={condition} style={{position:"absolute",right:-2,top:-2,width:6,height:6,border:"1px solid #fff",borderRadius:"100%",display:"none"}}/>
      </div>
      {tracking&&<RobotCard ref={details} initial={initial} release={release}/>}
      <div ref={card} style={{opacity:0,position:"absolute",left:0,bottom:22,transform:"translateX(-50%)",transition:"opacity 240ms",padding:"6px 9px",width:"max-content",maxWidth:176,
        border:"1px solid #d9d6cd",borderRadius:6,background:"#fffefaee",boxShadow:"0 2px 5px #27282012",
        font:"11px/1.36 var(--font-geist-mono, ui-monospace), monospace",color:p.ink}}>
        <b style={{color:p[initial.model],marginRight:4}}>{initial.name}</b><span ref={label}/>
      </div>
      </div>
    </Html>
  </group>;
}
export default function Fleet(props:Props) {
  const notes=useRef(new Map<number,number>()),offsets=useRef(new Map<number,Point>()),tick=useRef(-1),lastZoom=useRef(0);
  const view=useRef({x:Infinity,z:Infinity,w:0,h:0});
  const projected=useMemo(()=>new T.Vector3(),[]),scratch=useRef(new Map<number,Point>());
  useFrame(({camera,size})=>{
    const state=props.getState(),zoom=(camera as T.OrthographicCamera).zoom;
    const v=view.current;
    if(tick.current===state.tick&&lastZoom.current===zoom&&v.w===size.width&&v.h===size.height&&
      Math.abs(camera.position.x-v.x)+Math.abs(camera.position.z-v.z)<.07)return;
    tick.current=state.tick;lastZoom.current=zoom;
    v.x=camera.position.x;v.z=camera.position.z;v.w=size.width;v.h=size.height;
    const points=scratch.current;points.clear();
    for(const r of state.robots){
      projected.set(r.pos.x,heightAt(state.world,r.pos.x,r.pos.y)+.515+specs[r.model].mastY,r.pos.y).project(camera);
      points.set(r.id,{x:(1+projected.x)*size.width/2,y:(1-projected.y)*size.height/2});
    }
    const gauges=arrangeGauges(points,size.width,size.height);
    offsets.current.clear();
    for(const [id,gauge] of gauges){
      const point=points.get(id)!;
      offsets.current.set(id,{x:gauge.x-point.x,y:gauge.y-point.y});
    }
    notes.current=arrangeNotes(state,gauges,size.width,size.height);
  },-.5);
  return <>{props.getState().robots.map(r=><Bot key={`${r.id}-${r.model}`} initial={r} notes={notes} offsets={offsets} {...props}/>)}</>;
}
