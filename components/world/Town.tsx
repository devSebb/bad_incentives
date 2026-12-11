"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { palette as p } from "@/lib/design";
import type { SimState, World } from "@/lib/sim/types";
import { Halos, type Halo } from "./Contact";
import { heightAt } from "./relief";

type V3 = [number, number, number];
type Shape = "box" | "round" | "cone" | "leaf" | "gable";
type Part = { at: V3; size: V3; color: string; spin: number; tilt: number; pitch:number };
const box = new T.BoxGeometry(1, 1, 1);
const cylinder = new T.CylinderGeometry(.5, .5, 1, 12);
const cone = new T.CylinderGeometry(.085, .5, 1, 10);
const leaf = new T.IcosahedronGeometry(.53, 1);
const roofShape = new T.Shape();
roofShape.moveTo(-.5, 0); roofShape.lineTo(0, 1); roofShape.lineTo(.5, 0); roofShape.closePath();
const roof = new T.ExtrudeGeometry(roofShape, { depth: 1, bevelEnabled: false }).translate(0, 0, -.5);
const geometry = { box, round: cylinder, cone, leaf, gable: roof };
const stone = "#d5d2c9", warm = "#f4f1e9", trim = "#b1b1ac", glass = "#7e9095";

function Batch({ parts, shape }: { parts: Part[]; shape: Shape }) {
  const mesh = useRef<T.InstancedMesh>(null!);
  useLayoutEffect(() => {
    const obj = new T.Object3D(), color = new T.Color();
    parts.forEach(({ at, size, spin, tilt, pitch, color: c }, i) => {
      obj.position.set(...at); obj.scale.set(...size); obj.rotation.set(pitch, spin, tilt, "YXZ");
      obj.updateMatrix(); mesh.current.setMatrixAt(i, obj.matrix); mesh.current.setColorAt(i, color.set(c));
    });
    mesh.current.instanceMatrix.needsUpdate = true;
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true;
    mesh.current.computeBoundingSphere();
  }, [parts]);
  return <instancedMesh ref={mesh} args={[geometry[shape], undefined, parts.length]} castShadow receiveShadow>
    <meshLambertMaterial flatShading />
  </instancedMesh>;
}

function layout(w: World) {
  const batches: Record<Shape, Part[]> = { box: [], round: [], cone: [], leaf: [], gable: [] };
  const halos:Halo[]=[];
  const halo=(x:number,z:number,sx:number,sz:number)=>halos.push([x,.081+heightAt(w,x,z),z,sx,sz]);
  function add(at: V3, size: V3, color: string, shape: Shape = "box", spin = 0, tilt = 0, pitch=0) {
    batches[shape].push({ at, size, color, spin, tilt, pitch });
  }
  const n = w.size, grid = (x: number, z: number) =>
    x < 0 || z < 0 || x >= n || z >= n ? undefined : w.tiles[z * n + x];
  const street = (x: number, z: number) => {
    const t = grid(x, z); return t && t !== "ground" && t !== "canal";
  };
  const lots = new Set<string>();
  // The address tile is the threshold, not the building footprint. Prefer a
  // ground parcel just behind it so a courier can actually reach the doorstep.
  function lot(x: number, z: number) {
    const dirs = [[0,-1],[-1,0],[1,0],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]];
    const [dx, dz] = dirs.find(([a,b]) => grid(x+a,z+b) === "ground" && !lots.has(`${x+a},${z+b}`)) ?? [0, 0];
    if (dx || dz) lots.add(`${x+dx},${z+dz}`);
    const spin = dx || dz ? Math.round(Math.atan2(-dx, -dz)/(Math.PI/2))*Math.PI/2 : 0;
    return { cx: x + .5 + dx * .83, cz: z + .5 + dz * .83, spin };
  }
  // Local fabrication axes: width, up, front. A house can face any street.
  function bench(cx: number, cz: number, spin: number, base = 0, followSlope=false) {
    return (x: number, y: number, z: number, sx: number, sy: number, sz: number, c: string, s: Shape = "box", turn = 0) => {
      const wx=cx+x*Math.cos(spin)+z*Math.sin(spin),wz=cz-x*Math.sin(spin)+z*Math.cos(spin);
      const elev=followSlope?heightAt(w,wx,wz):heightAt(w,cx,cz);
      let gradeX=0,gradeZ=0;
      if(followSlope&&elev>0&&elev<.46&&sy<.21&&s==="box"){
        const dx=(heightAt(w,wx+.01,wz)-heightAt(w,wx-.01,wz))/.02;
        const dz=(heightAt(w,wx,wz+.01)-heightAt(w,wx,wz-.01))/.02;
        gradeX=dx*Math.cos(spin+turn)-dz*Math.sin(spin+turn);
        gradeZ=dx*Math.sin(spin+turn)+dz*Math.cos(spin+turn);
      }
      add([wx,y+base+elev,wz],[sx*Math.hypot(1,gradeX),sy,sz*Math.hypot(1,gradeZ)],
        c,s,spin+turn,Math.atan(gradeX),-Math.atan(gradeZ));
    };
  }
  add([n/2, -.26, n/2], [n+.12, .37, n+.12], "#e5e4dc");
  add([n/2, -.42, n/2], [n-.04, .13, n-.04], "#cbcfc8");
  function depotLot(){
    // The sim's warehouse address can be a four-way intersection. Find a
    // whole building plot, rather than hiding the robots inside the building.
    let nearest=Infinity,site:{cx:number;cz:number;spin:number}|undefined;
    for(let z=0;z<n-1;z++)for(let x=0;x<n-1;x++){
      if(![[x,z],[x+1,z],[x,z+1],[x+1,z+1]].every(([a,b])=>grid(a,b)==="ground"))continue;
      const dx=w.warehouse.x+.5-x-1,dz=w.warehouse.y+.5-z-1;
      const score=dx*dx+dz*dz+(dx<0?.12:0)+(dz<0?.17:0);
      if(score>=nearest) continue;
      nearest=score;const spin=Math.round(Math.atan2(dx,dz)/(Math.PI/2))*Math.PI/2;
      site={cx:x+1+.26*Math.sin(spin),cz:z+1+.26*Math.cos(spin),spin};
    }
    if(!site)return lot(w.warehouse.x,w.warehouse.y);
    const x=Math.floor(site.cx-.26*Math.sin(site.spin)-.5),z=Math.floor(site.cz-.26*Math.cos(site.spin)-.5);
    for(let i=0;i<2;i++)for(let j=0;j<2;j++)lots.add(`${x+i},${z+j}`);
    return site;
  }
  const depot=depotLot();
  const shop = bench(depot.cx, depot.cz, depot.spin, .075);
  halo(depot.cx,depot.cz,2.75,2.7);
  shop(0,.08,-.27,1.88,.16,1.75,"#d0ccc1");
  shop(0,.69,-.38,1.74,1.09,1.22,p.paperHi);
  shop(0,1.25,-.38,1.82,.10,1.34,stone);
  shop(0,1.32,-.38,1.73,.04,1.24,warm);
  shop(-.21,.50,.25,.9,.75,.06,"#a1a4a0");
  for(let i=0;i<7;i++) shop(-.21,.19+i*.095,.289,.82,.048,.025,"#d5d6cf");
  shop(-.21,.93,.40,1.10,.055,.38,"#b1b8b3");
  shop(.55,.42,.252,.36,.56,.055,"#63746f");
  shop(.55,.58,.287,.24,.14,.025,"#c3d5ce");
  for(let i=0;i<4;i++) shop(.885,.85,-.72+i*.23,.032,.26,.18,glass);
  shop(-.44,1.43,-.59,.54,.20,.37,"#bebfb6");
  for(let i=0;i<5;i++) shop(-.64+i*.097,1.539,-.59,.035,.012,.28,"#929891");
  shop(.50,1.43,-.64,.25,.22,.25,trim,"round");
  shop(.50,1.56,-.64,.31,.055,.31,stone,"round");
  // Keep the loading dock clear beside the active shutter.
  const stack = new T.Vector3(.66,.19,.53).applyAxisAngle(new T.Vector3(0,1,0),depot.spin)
    .add(new T.Vector3(depot.cx,.075+heightAt(w,depot.cx,depot.cz),depot.cz));
  for(const h of w.houses) {
    const {cx, cz, spin} = lot(h.tile.x,h.tile.y);
    const hill = h.district === "hill", base = hill ? .36 : .12;
    const elevation=heightAt(w,cx,cz);
    halo(cx,cz,1.7,1.8);
    const b = bench(cx,cz,spin,base);
    if(hill) {
      add([cx,elevation+.16,cz], [1.32,.25,1.36],stone,"box",spin);
      add([cx,elevation+.285,cz], [1.20,.15,1.22],"#e3e1d7","box",spin);
    }
    b(0,.045,0,1.04,.1,1.01,"#cccbbf");
    const H = .68 + (h.id%3)*.1, wall = ["#fcfaf4","#f3f0e7","#fffdf5"][h.id%3];
    b(0,H/2+.10,0,.84,H,.82,wall);
    b(0,H+.12,0,.95,.075,.94,"#b5b6ae");
    if(h.id%4!==2) b(0,H+.15,0,.96,.35,.96,["#d8d9cf","#ddd8ce","#cdd1cb"][h.id%3],"gable");
    else {
      b(0,H+.18,0,.95,.075,.94,"#eeebe2");
      b(-.17,H+.25,-.13,.34,.1,.28,trim);
    }
    b(.23,H+.40,-.2,.16,.38,.17,"#d2cec3");
    b(.23,H+.61,-.2,.20,.05,.21,"#afaca3");
    const doorColor = ["#668d87","#8092a7","#bf906c","#9b9280"][h.id%4];
    b(-.15,.34,.425,.25,.48,.045,doorColor);
    b(-.075,.33,.453,.029,.028,.021,"#eee3c3");
    b(.20,.49,.43,.23,.23,.044,glass); b(.20,.49,.457,.024,.23,.013,warm);
    b(.20,.36,.46,.29,.04,.10,p.paperHi);
    for(const z of [-.19,.17]) b(.43,.52,z,.028,.22,.20,glass);
    b(-.15,.075,.54,.37,.12,.23,stone);
    if(hill) for(let j=0;j<3;j++) b(-.15,-.06-j*.075,.65+j*.085,.38,.13,.14,stone);
  }
  // A few deliberately composed two-tile urban lots, not random buildings
  // over every empty cell. Nothing occupies a sim street or destination.
  let count=0;
  const anchors=[[.38,.20],[.40,.72],[.13,.7],[.8,.6],[.32,.37],[.87,.78]];
  for(const [ax,az] of anchors){
    let nearest=Infinity,bx=-1,bz=-1;
    for(let z=1;z<n-2;z++)for(let x=1;x<n-2;x++){
      if(![[x,z],[x+1,z],[x,z+1],[x+1,z+1]].every(([u,v])=>
        grid(u,v)==="ground"&&!lots.has(`${u},${v}`)&&
        Math.hypot(u-w.warehouse.x,v-w.warehouse.y)>2.35 &&
        w.houses.every(h=>Math.hypot(u-h.tile.x,v-h.tile.y)>1.5)))continue;
      const d=(x/n-ax)**2+(z/n-az)**2;
      if(d<nearest){nearest=d;bx=x;bz=z;}
    }
    if(nearest>.023)continue;
    for(let j=-1;j<3;j++)for(let i=-1;i<3;i++)lots.add(`${bx+i},${bz+j}`);
    const b=bench(bx+1,bz+1,count%3===1?Math.PI/2:0,.078);
    halo(bx+1,bz+1,2.8,2.7);
    const style=count++%3;
    b(0,.036,0,2,.072,1.94,"#dedfd8");
    if(style===0){ // Tram hall: the clock, parapet and roof lantern read from above.
      b(0,.40,-.1,1.60,.65,1.13,"#f7f8f2");
      b(0,.76,-.1,1.69,.10,1.23,"#bdc5c3");
      b(0,.82,-.1,1.63,.055,1.18,"#e7eae4");
      b(-.49,1.00,-.17,.53,.66,.64,"#f8f8ef");
      b(-.49,1.36,-.17,.64,.10,.74,"#b5bfb9");
      b(-.49,1.42,-.17,.65,.22,.76,"#c4ccc5","gable");
      for(const side of [-.49,.17]) {
        if(side<0){
          b(-.49,1.11,.16,.33,.32,.031,"#81908e");
          b(-.49,1.11,.18,.26,.25,.025,"#f3f4e9");
          b(-.49,1.15,.198,.023,.09,.016,"#67716e");b(-.45,1.11,.198,.09,.021,.015,"#67716e");
        }else for(let i=0;i<4;i++)b(-.1+i*.23,.47,.478,.16,.33,.036,glass);
      }
      for(const x of [-.6,-.36])b(x,.34,.484,.15,.42,.039,"#7d9291");
      b(-.49,.61,.55,.62,.056,.24,"#c9d4ce");
      for(const x of [-.7,-.28])b(x,.34,.65,.032,.5,.032,"#9aa8a3");
      for(let i=0;i<3;i++)b(.18+i*.19,.88,-.16,.09,.08,.41,"#cad4d2");
    }else if(style===1){ // Corner cooperative with a striped canvas shop awning.
      b(0,.62,-.19,1.49,1.11,1.10,"#fcfaf6");
      b(0,1.21,-.19,1.60,.095,1.20,"#d5d6d1");
      b(0,1.28,-.19,1.48,.05,1.08,"#f6f4ee");
      for(const x of [-.54,-.2,.17,.54])b(x,.90,.375,.22,.26,.025,"#99a8aa");
      for(const z of [-.51,-.16,.18])b(.758,.9,z,.026,.25,.21,"#9ea9a9");
      b(0,.36,.37,1.20,.41,.034,"#78908f");
      for(const x of [-.39,0,.39])b(x,.36,.393,.032,.44,.02,"#f5f6ed");
      for(let j=0;j<9;j++)b(-.664+j*.166,.63,.51,.166,.055,.32,j%2?"#aec6bd":"#f3f5e9");
      b(.45,1.36,-.41,.31,.15,.29,"#cbd0c9");
      for(const x of [-.56,.52]){
        b(x,.30,.70,.07,.47,.07,trim,"round");b(x,.56,.70,.33,.055,.33,warm,"round");
      }
    }else{ // Small printworks with clerestory, loading doors and vent stacks.
      b(0,.43,-.12,1.62,.70,1.10,"#edece5");b(0,.81,-.12,1.72,.09,1.21,"#c9cdca");
      b(0,.90,-.24,1.19,.19,.54,"#e5e8e0");
      for(let j=0;j<6;j++)b(-.48+j*.19,.92,.042,.13,.09,.024,"#9aacab");
      b(0,1.03,-.24,1.29,.06,.62,"#f0f1ea");
      for(const x of [-.48,0,.48]){b(x,.36,.452,.35,.46,.035,"#aeb9b7");
        for(let i=0;i<3;i++)b(x,.24+i*.1,.475,.31,.025,.021,"#dce0d9");}
      for(const x of [-.63,.63]){b(x,.98,-.54,.13,.3,.13,trim,"round");b(x,1.15,-.54,.19,.07,.19,stone,"round");}
    }
  }
  for(let z=0;z<n;z++) for(let x=0;x<n;x++){
    const cx=x+.5, cz=z+.5, t=grid(x,z), east=street(x+1,z), south=street(x,z+1);
    const b=bench(cx,cz,0,0,true);
    const rise=heightAt(w,cx,cz);
    if(rise>0)add([cx,rise*.5-.08,cz],[1,rise+.105,1],"#dddcd5");
    if(t==="ground") {
      b(0,0,0,1,.15,1,"#eeeDE7");
      // Inset planting courts: only in empty lots, never in a street or door.
      const nearAddress = [w.warehouse,...w.houses.map(h=>h.tile)].some(pt=>Math.hypot(cx-pt.x-.5,cz-pt.y-.5)<2.35);
      if(!nearAddress && !lots.has(`${x},${z}`) && (x*17+z*31+x*z*7)%13<2) {
        const v=((x*7+z*3)%5)/10;
        halo(cx,cz,1.08,1.11);
        b(0,.11,0,.65,.07,.66,"#d8d9c9","round");
        b(0,.36,0,.08,.51,.08,"#999784","round");
        b(0,.68+v*.3,0,.59+v*.3,.79+v*.7,.58+v*.3,"#bdc5ac","leaf",v);
        b(.13,.64,.07,.35,.46,.37,"#cdd2bd","leaf",1.3);
      } else if(!nearAddress && !lots.has(`${x},${z}`) && x%4===1 && z%4===1) {
        b(0,.10,0,.63,.05,.37,"#d9d8ca");
        for(const a of [-.22,.22]) b(a,.19,0,.06,.17,.21,trim);
        for(const a of [-.075,.025,.125]) b(0,.29,a,.58,.04,.065,"#bdac91");
      } else if(!lots.has(`${x},${z}`)&&!nearAddress&&((street(x+1,z)&&z%4===0)||(street(x,z+1)&&x%5===0))){
        b(.27,.13,.27,.17,.11,.17,stone,"round");
        b(.27,.59,.27,.038,.88,.038,"#939e9d","round");
        b(.37,1.03,.27,.24,.036,.039,"#929e9d");
        b(.50,1.025,.27,.15,.065,.105,"#a0ada9");
        b(.50,.983,.27,.117,.025,.075,"#fffcde");
      }
      continue;
    }
    if(t==="canal"||t==="bridge"){
      b(0,-.048,0,1,.065,1,p.canal);
      if(t==="canal"){
        if((x+z)%2===0){
          b(-.13,-.009,.12,.28,.011,.033,"#ecf5f3");
          b(.02,-.009,.19,.16,.011,.020,"#daeae9");
        }
        if(grid(x-1,z)!=="canal"&&grid(x-1,z)!=="bridge") b(-.48,.019,0,.04,.18,1,stone);
        if(grid(x+1,z)!=="canal"&&grid(x+1,z)!=="bridge") b(.48,.019,0,.04,.18,1,stone);
        continue;
      }
      const bridge=bench(cx,cz,east||street(x-1,z)?0:Math.PI/2);
      bridge(0,.107,0,1.025,.15,.97,"#d0d1ca");
      for(const side of [-.46,.46]) {
        for(const a of [-.43,.43]) bridge(a,.26,side,.045,.26,.044,"#9daba8");
        bridge(0,.38,side,1,.045,.05,"#c2c9c5");
      }
      continue;
    }
    const vert=(south||street(x,z-1))&&!(east||street(x-1,z));
    const axis=bench(cx,cz,vert?Math.PI/2:0,0,true);
    b(0,.015,0,1,.18,1,t==="construction"?"#d7cbbb":"#d5d6d1");
    if(t==="construction"){
      for(const dx of [-.29,0,.29]) axis(dx,.114,.34,.13,.012,.25,"#e3a664","box",-.46);
      axis(-.34,.134,-.35,.18,.045,.18,"#ab7851");
      axis(-.34,.255,-.35,.14,.22,.14,p.construction,"cone");axis(-.34,.252,-.35,.095,.045,.095,warm,"round");
    }else if(t==="charger"){
      b(0,.115,0,.79,.035,.78,"#bddbc7");
      for(const pos of [-.26,.26]) b(pos,.139,0,.036,.012,.48,"#f3f7e9");
      b(-.37,.30,-.30,.16,.39,.15,"#e6eade");
      b(-.37,.43,-.214,.1,.095,.024,p.charger);
    }else if((east||street(x-1,z))!==(south||street(x,z-1))){
      axis(0,.114,0,.32,.009,.043,"#f6f6f0");
      if((x*11+z*3)%13===0) {
        axis(.06,.112,.33,.19,.011,.19,"#b3b3a9","round");
        for(const k of [-.045,0,.045]) axis(.06+k,.119,.33,.012,.006,.09,"#898d87");
      }
    } else if(east&&south&&(x+z)%2===0) {
      for(let j=0;j<5;j++) b(.43,.112,-.30+j*.15,.16,.009,.073,warm);
    }
  }
  const sign=new T.Vector3(-.03,1.11,.24).applyAxisAngle(new T.Vector3(0,1,0),depot.spin)
    .add(new T.Vector3(depot.cx,.075+heightAt(w,depot.cx,depot.cz),depot.cz));
  return { batches, stack, sign, spin: depot.spin, halos };
}

function Parcels({ getState, at, sign, spin }: {getState:()=>SimState; at: V3; sign:V3; spin:number}) {
  const pile=useRef<T.Group>(null!), tick=useRef(-1), previousCount=useRef(-1);
  const counter=useMemo(()=>{
    const canvas=document.createElement("canvas");canvas.width=384;canvas.height=64;
    const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
    const c=canvas.getContext("2d")!;
    return {map,update(count:number){
      c.fillStyle="#3b4949";c.fillRect(0,0,384,64);
      c.fillStyle="#f3f6e9";c.font="bold 36px monospace";c.textBaseline="middle";
      c.fillText(`DEPOT / ${String(count).padStart(3,"0")}`,18,33,350);
      map.needsUpdate=true;
    }};
  },[]);
  useLayoutEffect(()=>()=>counter.map.dispose(),[counter]);
  useFrame(()=>{
    const state=getState();
    if(tick.current===state.tick) return;
    tick.current=state.tick;
    const count=state.parcels.reduce((n,p)=>n+Number(p.state==="waiting"),0);
    pile.current.children.forEach((obj,i)=>{obj.visible=i<count;});
    if(count!==previousCount.current){
      previousCount.current=count;counter.update(count);
    }
  });
  return <><group ref={pile} position={at} rotation-y={spin}>
    {Array.from({length:12},(_,i)=><group key={i} position={[(i%2)*.225-.10,Math.floor(i/4)*.19+.09,Math.floor(i%4/2)*.21-.11]}>
      <mesh geometry={box} scale={[.22,.18,.20]} castShadow><meshLambertMaterial color={p.parcel}/></mesh>
      <mesh geometry={box} scale={[.057,.006,.201]} position-y={.092}><meshLambertMaterial color="#eed8ad"/></mesh>
    </group>)}
  </group>
    <mesh position={sign} rotation-y={spin}><planeGeometry args={[1.16,.185]}/><meshBasicMaterial map={counter.map}/></mesh>
  </>;
}

export default function Town({ world, getState }: { world: World; getState:()=>SimState }) {
  const city=useMemo(()=>layout(world),[world]);
  return <group>
    {(Object.keys(city.batches) as Shape[]).map(s=>city.batches[s].length>0&&<Batch key={s} shape={s} parts={city.batches[s]}/>)}
    <Halos items={city.halos}/>
    <Parcels getState={getState} at={city.stack.toArray()} sign={city.sign.toArray()} spin={city.spin}/>
  </group>;
}
