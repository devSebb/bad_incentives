"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Robot, SimState, Vec2, World } from "@/lib/sim/types";
import { centre, kind, parcelDock, path, tile } from "@/lib/sim/world";
import { heightAt } from "./relief";

const HOLD=150, ARRIVE=88, RETURN=99, FLEET=8;
const primer="#c3c8c7", edge="#e3e5de", metal="#788585", rubber="#465053", glass="#809697";

// A single vertex-coloured body per truck, including tyres, hubcaps, boom,
// hydraulic ram and winch spool. Only the hoist and the beacon move separately.
function makeBody() {
  const parts:T.BufferGeometry[]=[];
  function paint(g:T.BufferGeometry,c:string,x:number,y:number,z:number) {
    const geom=g.index?g.toNonIndexed():g;
    if(g!==geom) g.dispose();
    geom.translate(x,y,z);
    const tint=new T.Color(c),rgb=new Float32Array(geom.attributes.position.count*3);
    for(let i=0;i<rgb.length;i+=3) tint.toArray(rgb,i);
    geom.setAttribute("color",new T.BufferAttribute(rgb,3));
    parts.push(geom);
  }
  function box(x:number,y:number,z:number,w:number,h:number,d:number,c:string,tilt=0) {
    paint(new T.BoxGeometry(w,h,d).rotateX(tilt),c,x,y,z);
  }
  function axle(x:number,y:number,z:number,r:number,w:number,c:string) {
    paint(new T.CylinderGeometry(r,r,w,12).rotateZ(Math.PI/2),c,x,y,z);
  }
  box(0,.17,0,.51,.13,1.08,rubber);
  box(0,.26,-.07,.62,.11,1.03,primer);
  box(0,.34,.29,.60,.18,.49,primer); // sill and cab belly
  box(0,.49,.27,.53,.24,.39,glass);
  box(0,.621,.27,.606,.047,.46,edge);
  box(0,.369,.531,.55,.095,.104,edge);
  box(0,.243,.56,.62,.067,.071,metal);
  box(0,.365,.592,.255,.039,.009,metal);
  for(const side of [-1,1]) {
    box(side*.253,.494,.084,.043,.23,.038,primer);
    box(side*.256,.501,.46,.036,.228,.031,edge,.1);
    box(side*.215,.376,.588,.097,.054,.014,"#fff2c9");
    box(side*.285,.313,-.286,.058,.083,.464,edge);
    box(side*.238,.275,-.58,.095,.044,.016,"#b48973");
    for(const z of [-.365,.347]) {
      axle(side*.271,.143,z,.143,.095,rubber);
      axle(side*.324,.143,z,.079,.017,"#b0b7b4");
      axle(side*.337,.143,z,.036,.013,metal);
    }
  }
  box(0,.318,-.28,.48,.035,.54,metal); // recovery bed
  axle(0,.427,-.12,.102,.283,metal);
  for(const side of [-1,1]) axle(side*.145,.427,-.12,.12,.022,primer);
  box(0,.566,-.375,.104,.096,.71,primer,.53); // rising jib
  box(0,.688,-.592,.067,.059,.317,edge,.53);
  box(0,.45,-.366,.061,.056,.337,metal,1.02);
  axle(0,.762,-.729,.051,.09,metal);
  box(0,.66,.29,.175,.045,.12,metal);
  const merged=mergeGeometries(parts)!;
  parts.forEach(p=>p.dispose());
  return merged;
}
const bodyGeometry=makeBody();
const rope=new T.CylinderGeometry(.011,.011,.21,5).translate(0,-.105,0);
const hook=new T.TorusGeometry(.046,.012,5,10,Math.PI*1.66)
  .rotateZ(Math.PI*.49).translate(0,-.254,0);
const hoistGeometry=mergeGeometries([rope,hook])!;
rope.dispose();hook.dispose();
const lampGeometry=new T.CylinderGeometry(.056,.067,.085,10);
const on=new T.Color("#ffad33"),off=new T.Color("#a96a32");

function dispatch(w:World, robot:Robot, start:number, pos:Vec2) {
  const dock=parcelDock(w,robot.id+1);
  const points=[centre(dock)];
  // The real engine's docks and stranded endpoints are both on its street
  // graph. Small fixture worlds may only have a warehouse address.
  if(w.docks?.length) points.push(...path(w,dock,tile(pos)));
  points.push({...pos});
  const lengths=[0];
  for(let i=1;i<points.length;i++)
    lengths.push(lengths[i-1]+Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y));
  return {start,points,lengths,distance:Math.max(0,lengths[lengths.length-1]-.98),yaw:0,initialized:false};
}
type Job=ReturnType<typeof dispatch>;
function ease(x:number) {
  x=Math.max(0,Math.min(1,x));
  return x*x*(3-2*x);
}

export default function TowTruck({getState}:{getState:()=>SimState}) {
  const bodies=useRef<T.InstancedMesh>(null!), hooks=useRef<T.InstancedMesh>(null!), lamps=useRef<T.InstancedMesh>(null!);
  const history=useRef({state:null as SimState|null,jobs:new Map<number,Job>(),lastId:-1,tick:-1,stamp:0,interval:.1});
  const scratch=useRef(new T.Object3D());
  useFrame(({clock},dt)=>{
    const s=getState(), h=history.current, now=clock.elapsedTime, obj=scratch.current;
    if(h.state!==s) {
      h.state=s;h.jobs.clear();h.lastId=h.tick=-1;h.interval=.1;
    }
    if(s.tick!==h.tick) {
      if(h.tick>=0&&s.tick>h.tick)
        h.interval=T.MathUtils.clamp((now-h.stamp)/(s.tick-h.tick),.008,.25);
      h.tick=s.tick;h.stamp=now;
      for(const e of s.events) {
        if(e.id<=h.lastId) continue;
        h.lastId=e.id;
        if(e.kind!=="stranded"||e.robotId===undefined||s.tick-e.tick>=HOLD) continue;
        const r=s.robots.find(r=>r.id===e.robotId);
        if(r?.activity==="stranded") h.jobs.set(r.id,dispatch(s.world,r,e.tick,e.pos??r.pos));
      }
    }
    let count=0;
    for(const r of s.robots) {
      if(r.activity!=="stranded") { h.jobs.delete(r.id);continue; }
      if(count===FLEET) break;
      let job=h.jobs.get(r.id);
      if(!job) {
        // On a late mount the event may be gone, but the tow notice's tick is
        // recorded on the stranded robot itself for the whole hold.
        job=dispatch(s.world,r,r.thoughtTick,r.pos);h.jobs.set(r.id,job);
      }
      const age=s.tick-job.start+Math.min(1,(now-h.stamp)/h.interval);
      const distance=job.distance*(age<ARRIVE?ease(age/ARRIVE):1-ease((age-RETURN)/(HOLD-RETURN)));
      let j=1;
      while(j<job.points.length-1&&job.lengths[j]<distance) j++;
      const a=job.points[j-1],b=job.points[j],span=job.lengths[j]-job.lengths[j-1];
      const f=span?(distance-job.lengths[j-1])/span:0;
      const x=a.x+(b.x-a.x)*f,z=a.y+(b.y-a.y)*f;
      const y=heightAt(s.world,x,z)+(kind(s.world,{x,y:z})==="bridge"?.185:.115);
      let yaw=Math.atan2(b.x-a.x,b.y-a.y);
      if(age>=RETURN) yaw+=Math.PI;
      else if(age>ARRIVE-12) {
        // Reverse the final few inches so the boom (not the cab) faces the robot.
        const target=Math.atan2(x-r.pos.x,z-r.pos.y);
        yaw+=Math.atan2(Math.sin(target-yaw),Math.cos(target-yaw))*ease((age-ARRIVE+12)/12);
      }
      job.yaw=job.initialized
        ?job.yaw+Math.atan2(Math.sin(yaw-job.yaw),Math.cos(yaw-job.yaw))*(1-Math.exp(-dt*17))
        :yaw;
      job.initialized=true;
      const sn=Math.sin(job.yaw),cs=Math.cos(job.yaw);
      obj.position.set(x,y,z);obj.rotation.set(0,job.yaw,0);obj.scale.setScalar(1);obj.updateMatrix();
      bodies.current.setMatrixAt(count,obj.matrix);
      obj.position.set(x-.729*sn,y+.76,z-.729*cs);
      const lower=ease((age-ARRIVE+5)/6)*(1-ease((age-ARRIVE-6)/8));
      obj.scale.y=1+.85*lower;obj.updateMatrix();hooks.current.setMatrixAt(count,obj.matrix);
      obj.position.set(x+.29*sn,y+.717,z+.29*cs);obj.scale.setScalar(1);obj.updateMatrix();
      lamps.current.setMatrixAt(count,obj.matrix);
      lamps.current.setColorAt(count,Math.sin(now*7+r.id)>0?on:off);
      count++;
    }
    for(const mesh of [bodies.current,hooks.current,lamps.current]) {
      mesh.count=count;
      if(count) mesh.instanceMatrix.needsUpdate=true;
    }
    if(count&&lamps.current.instanceColor) lamps.current.instanceColor.needsUpdate=true;
  });
  return <>
    <instancedMesh ref={bodies} args={[bodyGeometry,undefined,FLEET]} count={0} frustumCulled={false} castShadow receiveShadow>
      <meshLambertMaterial vertexColors flatShading/>
    </instancedMesh>
    <instancedMesh ref={hooks} args={[hoistGeometry,undefined,FLEET]} count={0} frustumCulled={false}>
      <meshLambertMaterial color={rubber}/>
    </instancedMesh>
    <instancedMesh ref={lamps} args={[lampGeometry,undefined,FLEET]} count={0} frustumCulled={false}>
      <meshBasicMaterial toneMapped={false}/>
    </instancedMesh>
  </>;
}
