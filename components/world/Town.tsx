"use client";

import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { palette as p } from "@/lib/design";
import type { SimState, World } from "@/lib/sim/types";
import { Halos, type Halo } from "./Contact";
import { heightAt } from "./relief";
import { houseFrame, warehouseFrame } from "./addresses";
import { Orders, DistrictPlate, type Address, type Plate } from "./OrderBadges";
import { districtTone } from "./signals";
import Headquarters from "./Headquarters";
import LoadingDoors from "./LoadingDoors";

type V3 = [number, number, number];
type Shape = "box" | "round" | "cone" | "leaf" | "gable" | "hip";
type Part = { at: V3; size: V3; color: string; spin: number; tilt: number; pitch:number };
const box = new T.BoxGeometry(1, 1, 1);
const cylinder = new T.CylinderGeometry(.5, .5, 1, 12);
const cone = new T.CylinderGeometry(.085, .5, 1, 10);
const leaf = new T.IcosahedronGeometry(.53, 1);
const roofShape = new T.Shape();
roofShape.moveTo(-.5, 0); roofShape.lineTo(0, 1); roofShape.lineTo(.5, 0); roofShape.closePath();
const roof = new T.ExtrudeGeometry(roofShape, { depth: 1, bevelEnabled: false }).translate(0, 0, -.5);
const hip=new T.BufferGeometry();
const ridge=[[-.5,0,.5],[.5,0,.5],[.5,0,-.5],[-.5,0,-.5],[0,1,.28],[0,1,-.28]];
hip.setAttribute("position",new T.Float32BufferAttribute([0,1,4,1,2,5,1,5,4,2,3,5,3,0,4,3,4,5].flatMap(i=>ridge[i]),3));
hip.computeVertexNormals();
const geometry = { box, round: cylinder, cone, leaf, gable: roof, hip };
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
  const batches: Record<Shape, Part[]> = { box: [], round: [], cone: [], leaf: [], gable: [], hip:[] };
  const halos:Halo[]=[];
  const halo=(x:number,z:number,sx:number,sz:number)=>halos.push([x,.081+heightAt(w,x,z),z,sx,sz]);
  function add(at: V3, size: V3, color: string, shape: Shape = "box", spin = 0, tilt = 0, pitch=0) {
    batches[shape].push({ at, size, color, spin, tilt, pitch });
  }
  const n = w.size, grid = (x: number, z: number) =>
    x < 0 || z < 0 || x >= n || z >= n ? undefined : w.tiles[z * n + x];
  const street = (x: number, z: number) => {
    const t = grid(x, z); return t && t !== "ground" && t !== "canal" && !occupied.has(`${x},${z}`);
  };
  const lots = new Set<string>();
  const addresses:Address[]=[],plates:Plate[]=[];
  const docks=new Set((w.docks??[]).map(v=>`${v.x},${v.y}`));
  const occupied=new Set((w.warehouseFootprint??[]).map(v=>`${v.x},${v.y}`));
  const park=new Set((w.park??[]).map(v=>`${v.x},${v.y}`));
  for(const h of w.houses)if(h.door)occupied.add(`${h.tile.x},${h.tile.y}`);
  for(const key of occupied)lots.add(key);
  for(const key of park)lots.add(key);
  // The address tile is the threshold, not the building footprint. Prefer a
  // ground parcel just behind it so a courier can actually reach the doorstep.
  function lot(x: number, z: number) {
    const dirs = [[0,-1],[-1,0],[1,0],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]];
    const free=([a,b]:number[])=>{
      if(grid(x+a,z+b)!=="ground"||lots.has(`${x+a},${z+b}`))return false;
      const steps=Math.max(Math.abs(a),Math.abs(b));
      for(let i=1;i<steps;i++){
        const t=grid(x+Math.round(a*i/steps),z+Math.round(b*i/steps));
        if(t==="canal"||t==="bridge")return false;
      }
      return true;
    };
    const nearest=dirs.find(free)??w.tiles.map((_,i)=>[i%w.size-x,Math.floor(i/w.size)-z])
      .filter(free).sort(([ax,az],[bx,bz])=>ax*ax+az*az-bx*bx-bz*bz)[0];
    const [dx,dz]=nearest??[0,0];
    if (dx || dz) lots.add(`${x+dx},${z+dz}`);
    const spin = dx || dz ? Math.round(Math.atan2(-dx, -dz)/(Math.PI/2))*Math.PI/2 : 0;
    return { cx: x + .5 + dx, cz: z + .5 + dz, spin };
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
  const footprint=warehouseFrame(w);
  const depot=footprint??{...depotLot(),sx:1,sz:1};
  const depotBench=bench(depot.cx,depot.cz,depot.spin,.075);
  function shop(x:number,y:number,z:number,sx:number,sy:number,sz:number,c:string,s:Shape="box"){
    depotBench(x*depot.sx,y,z*depot.sz,sx*depot.sx,sy,sz*depot.sz,c,s);
  }
  halo(depot.cx,depot.cz,2.75*depot.sx,2.7*depot.sz);
  shop(0,.08,-.27,1.88,.16,1.75,"#d0ccc1");
  // Recess the front wall behind the shutter tracks; an open bay has depth.
  shop(0,.69,-.54,1.74,1.09,.90,p.paperHi);
  for(const x of [-.848,.848])shop(x,.55,.07,.044,.81,.34,p.paperHi);
  shop(0,1.05,.07,1.74,.39,.34,p.paperHi);
  shop(0,1.25,-.38,1.82,.10,1.34,stone);
  shop(0,1.32,-.38,1.73,.04,1.24,warm);
  // Continuous smoked clerestory, mullions and a slender floating dock canopy.
  shop(0,1.085,.247,1.73,.24,.026,"#89a3a6");
  shop(.877,1.085,-.38,.025,.24,1.21,"#87a0a3");
  for(const y of [.966,1.202]){
    shop(0,y,.265,1.78,.022,.045,"#cad5cf");shop(.889,y,-.38,.040,.022,1.23,"#cad5cf");
  }
  for(let i=0;i<9;i++)shop(-.84+i*.21,1.085,.266,.016,.23,.012,"#d1dad4");
  for(let i=0;i<6;i++)shop(.895,1.085,-.94+i*.225,.012,.23,.018,"#d1dad4");
  shop(0,.936,.405,1.82,.065,.38,"#abb9b1");
  shop(0,.902,.583,1.78,.035,.040,"#687f7b");
  for(const x of [-.85,.85]){shop(x,.53,.53,.027,.75,.04,"#91a29a");shop(x,.185,.53,.074,.077,.085,stone);}
  const dockXs=footprint&&w.docks?.length?w.docks.map(v=>
    ((v.x+.5-depot.cx)*Math.cos(depot.spin)-(v.y+.5-depot.cz)*Math.sin(depot.spin))/depot.sx):[-.21];
  for(const u of dockXs){
    const width=Math.min(.92,1.63/dockXs.length);
    shop(u,.50,-.078,width,.76,.021,"#445551");
    for(const side of [-1,1])shop(u+side*(width/2+.009),.502,.083,.022,.773,.397,"#99a49d");
    shop(u,.899,.271,width+.06,.071,.091,"#82948a");
    shop(u,.897,.445,width*.64,.011,.051,"#fffbe5");
    shop(u,.16,.35,width*.97,.035,.26,"#e6dcc3");
  }
  if(!footprint){shop(.55,.42,.252,.36,.56,.055,"#63746f");shop(.55,.58,.287,.24,.14,.025,"#c3d5ce");}
  for(let i=0;i<3;i++) shop(.884,.60,-.04+i*.09,.032,.26,.061,glass);
  shop(-.58,1.41,-.72,.35,.14,.29,"#bebfb6");
  for(let i=0;i<5;i++) shop(-.72+i*.07,1.49,-.72,.026,.012,.21,"#929891");
  for(const x of [-.14,.36])for(const z of [-.65,-.23]){
    shop(x,1.385,z,.32,.09,.21,"#acb7af");
    shop(x,1.451,z,.475,.054,.36,"#c4cfc9");shop(x,1.482,z,.444,.014,.33,"#69818d");
    for(const k of [-.111,0,.111])shop(x+k,1.492,z,.009,.005,.328,"#b6c7c6");
    shop(x,1.492,z,.443,.005,.011,"#b6c7c6");
  }
  // Keep the loading dock clear beside the active shutter.
  const stack = new T.Vector3(.71*depot.sx,.19,.37*depot.sz).applyAxisAngle(new T.Vector3(0,1,0),depot.spin)
    .add(new T.Vector3(depot.cx,.075+heightAt(w,depot.cx,depot.cz),depot.cz));
  for(const h of w.houses) {
    const {cx, cz, spin} = houseFrame(h)??lot(h.tile.x,h.tile.y);
    const hill = h.district === "hill", base = hill ? .36 : .12;
    const elevation=heightAt(w,cx,cz);
    halo(cx,cz,1.7,1.8);
    const mod=h.door ? .84 : 1, setback=h.door ? .07 : 0;
    const houseBench=bench(cx-setback*Math.sin(spin),cz-setback*Math.cos(spin),spin,base);
    function b(x:number,y:number,z:number,sx:number,sy:number,sz:number,c:string,s:Shape="box",turn=0){
      houseBench(x*mod,y,z*mod,sx*mod,sy,sz*mod,c,s,turn);
    }
    if(hill) {
      add([cx,elevation+.16,cz], [1.00,.25,1.00],"#bec9ca","box",spin);
      add([cx,elevation+.285,cz], [.94,.15,.93],"#d8e0dd","box",spin);
    }
    b(0,.045,0,1.04,.1,1.01,"#cccbbf");
    const H = .68 + (h.id%3)*.1, wall = ["#fcfaf4","#f3f0e7","#fffdf5"][h.id%3];
    if(hill){
      // Split-level villas: an inset glass pavilion cantilevers over the
      // terrace, so the rich district reads by its silhouette as well as hue.
      const offset=h.id%2?.082:-.075;
      b(0,.32,-.03,.88,.49,.76,"#f7f7ee");b(0,.578,0,1.01,.068,.92,"#a5b8bc");
      b(offset,.79,-.10,.74,.36,.59,"#f6f6ec");
      b(offset,.80,.204,.66,.27,.021,"#85a5af");
      for(const x of [-.22,0,.22])b(offset+x,.80,.217,.021,.29,.015,"#dde6de");
      b(offset+.377,.80,-.10,.019,.27,.48,"#8da9b0");
      b(offset+.389,.80,-.12,.012,.29,.025,"#d7e1dc");
      b(offset,.998,-.10,.86,.055,.73,"#f0f2e8");b(offset,1.047,-.10,.89,.058,.76,districtTone.hill);
      b(0,.636,.34,.97,.054,.24,warm);
      for(const x of [-.44,.44])b(x,.71,.432,.029,.17,.032,"#8faaa9");
      b(0,.802,.432,.93,.028,.031,"#adc1be");
      if(h.id%2===0){b(-.23,1.116,-.26,.33,.086,.25,"#d2d9ce");b(-.23,1.164,-.26,.29,.027,.22,"#acbdad");}
    }else{
      b(0,H/2+.10,0,.84,H,.82,wall);b(0,H+.12,0,.95,.075,.94,"#ae967c");
      const c=["#c69e78",districtTone.near,"#bb997a"][h.id%3];
      b(0,H+.15,0,.96,.29+(h.id%3)*.07,.96,c,h.id%3===2?"hip":"gable",h.id%3===1?Math.PI/2:0);
      b(.23,H+.39,-.2,.14,.38,.155,"#cfbba6");b(.23,H+.59,-.2,.175,.051,.185,"#b19b88");
      // Timber porch with a private curbside mailbox, both inside the lot.
      b(-.15,.12,.51,.59,.075,.25,warm);b(-.15,.635,.505,.62,.046,.255,"#d3c1a6");
      for(const x of [-.405,.105])b(x,.378,.587,.035,.49,.038,"#cabda8");
      b(.369,.225,.477,.04,.24,.04,"#928d7f");
      b(.369,.39,.477,.145,.127,.16,"#9ca79d");b(.369,.41,.56,.085,.015,.009,"#646d68");
      b(.442,.436,.482,.016,.075,.020,"#ba7a66");
    }
    const doorColor = ["#668d87","#8092a7","#bf906c","#9b9280"][h.id%4];
    if(Math.hypot(cx-h.tile.x-.5,cz-h.tile.y-.5)>1.5){
      // Where an address is a crowded junction, the courier delivers to the
      // kerbside parcel locker rather than passing through a house.
      const locker=bench(h.tile.x+.5,h.tile.y+.5,0);
      locker(.39,.22,.37,.047,.23,.047,trim);
      locker(.39,.40,.37,.19,.19,.16,doorColor);
      locker(.39,.42,.456,.105,.023,.018,warm);
    }
    const front=hill?.36:.425;
    b(-.15,.34,front,.25,.46,.043,doorColor);
    b(-.075,.33,front+.028,.029,.028,.021,"#eee3c3");
    b(.20,.44,front,.23,.19,.044,glass); b(.20,.44,front+.027,.024,.19,.013,warm);
    b(.20,.33,front+.03,.29,.04,.10,p.paperHi);
    if(!hill)for(const z of [-.19,.17]) b(.43,.52,z,.028,.22,.20,glass);
    b(-.15,.075,.54,.37,.12,.23,stone);
    if(hill) for(let j=0;j<3;j++) b(-.15,-.06-j*.075,.57+j*.055,.38,.13,.115,stone);
    addresses.push({id:h.id,x:cx,y:elevation+base+(hill?1.27:H+.65),z:cz,district:h.district});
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
    const style=count++;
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
    }else if(style%3===1){ // Corner cooperative with a striped canvas shop awning.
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
    }else if(style%3===2){ // Small printworks with clerestory, loading doors and vent stacks.
      b(0,.43,-.12,1.62,.70,1.10,"#edece5");b(0,.81,-.12,1.72,.09,1.21,"#c9cdca");
      b(0,.90,-.24,1.19,.19,.54,"#e5e8e0");
      for(let j=0;j<6;j++)b(-.48+j*.19,.92,.042,.13,.09,.024,"#9aacab");
      b(0,1.03,-.24,1.29,.06,.62,"#f0f1ea");
      for(const x of [-.48,0,.48]){b(x,.36,.452,.35,.46,.035,"#aeb9b7");
        for(let i=0;i<3;i++)b(x,.24+i*.1,.475,.31,.025,.021,"#dce0d9");}
      for(const x of [-.63,.63]){b(x,.98,-.54,.13,.3,.13,trim,"round");b(x,1.15,-.54,.19,.07,.19,stone,"round");}
    }else{ // Town waterworks. The riveted tank sits on a bolted square frame.
      const cx=-.28,cz=-.14;
      for(const x of [-.30,.30])for(const z of [-.30,.30]){
        b(cx+x,.15,cz+z,.19,.16,.19,stone);
        b(cx+x,.69,cz+z,.076,.98,.076,"#a6b1ab");
      }
      for(const z of [-.30,.30])for(const y of [.43,1.04])b(cx,y,cz+z,.68,.068,.065,"#c1c8c0");
      for(const x of [-.30,.30])for(const y of [.43,1.04])b(cx+x,y,cz,.065,.068,.68,"#c1c8c0");
      b(cx,1.19,cz,1.00,.18,1.0,"#b7c3bf","round");
      b(cx,1.49,cz,.96,.54,.96,"#e3e9e1","round");
      for(const y of [1.28,1.54,1.73])b(cx,y,cz,.99,.035,.99,"#c1cdc6","round");
      b(cx,1.86,cz,1.04,.22,1.04,"#cbd6cd","cone");
      b(cx,2.00,cz,.12,.075,.12,"#b4beb7","round");
      b(.56,.29,.18,.54,.44,.59,"#f6f5ee");b(.56,.53,.18,.60,.07,.67,"#b9c2bb");
      b(.56,.29,.483,.21,.32,.024,"#95aaa0");
      for(const x of [.27,.39])b(x,.73,.04,.022,1.14,.022,"#7d8e88");
      for(let i=0;i<7;i++)b(.33,.23+i*.15,.04,.13,.022,.022,"#899b94");
    }
  }
  for(const district of ["near","hill"] as const){
    const homes=addresses.filter(a=>a.district===district);if(!homes.length)continue;
    const cx=homes.reduce((s,a)=>s+a.x,0)/homes.length+.6,cz=homes.reduce((s,a)=>s+a.z,0)/homes.length+2.5;
    let best=Infinity,site:Plate|undefined;
    for(let z=1;z<n-1;z++)for(let x=1;x<n-1;x++){
      if(grid(x,z)!=="ground"||lots.has(`${x},${z}`)||addresses.some(a=>Math.hypot(x+.5-a.x,z+.5-a.z)<2.15))continue;
      let d=(x+.5-cx)**2+(z+.5-cz)**2;
      for(const a of addresses){
        const forward=(a.x-x-.5)+(a.z-z-.5),side=(a.x-x-.5)-(a.z-z-.5);
        if(forward>0&&forward<4&&Math.abs(side)<2.25)d+=45;
      }
      if(d<best){best=d;site={x:x+.5,y:heightAt(w,x+.5,z+.5)+.132,z:z+.5,district};}
    }
    if(site){for(const u of [-1,0,1])for(const v of [-1,0,1])lots.add(`${Math.floor(site.x)+u},${Math.floor(site.z)+v}`);plates.push(site);}
  }
  const middle=w.park?.length?{
    x:Math.round(w.park.reduce((s,v)=>s+v.x,0)/w.park.length),
    z:Math.round(w.park.reduce((s,v)=>s+v.y,0)/w.park.length),
  }:null;
  for(let z=0;z<n;z++) for(let x=0;x<n;x++){
    const cx=x+.5, cz=z+.5, t=grid(x,z), east=street(x+1,z), south=street(x,z+1);
    const b=bench(cx,cz,0,0,true);
    const rise=heightAt(w,cx,cz);
    if(rise>0)add([cx,rise*.5-.08,cz],[1,rise+.105,1],"#dddcd5");
    if(occupied.has(`${x},${z}`)){b(0,0,0,1,.15,1,"#eeeDE7");continue;}
    if(middle&&park.has(`${x},${z}`)){
      // The engine reserves these exact cells as a no-drive town green.
      // Low gravel walks, a central oak and two benches keep it open and quiet.
      b(0,.004,0,1,.15,1,"#d9dfca");
      if(x===middle.x)b(0,.085,0,.30,.012,1,"#eee9d9");
      if(z===middle.z)b(0,.086,0,1,.012,.30,"#eee9d9");
      if(x===middle.x&&z===middle.z){
        b(0,.125,0,.80,.08,.80,"#c3c9b8","round");
        b(0,.40,0,.12,.54,.12,"#9f9786","round");
        b(0,.90,0,.91,.95,.87,"#bcc8ac","leaf");
        b(.17,.77,.04,.46,.60,.42,"#c7d1b6","leaf",.5);
      }else if(z===middle.z){
        for(const a of [-.22,.22])b(a,.19,.34,.065,.18,.20,trim);
        for(const a of [-.075,.025,.125])b(0,.29,.34+a,.60,.04,.068,"#b8a68b");
      }
      continue;
    }
    if(t==="ground") {
      b(0,0,0,1,.15,1,"#eeeDE7");
      // Inset planting courts: only in empty lots, never in a street or door.
      const nearAddress = [w.warehouse,...w.houses.map(h=>h.tile)].some(pt=>Math.hypot(cx-pt.x-.5,cz-pt.y-.5)<2.35);
      if(!nearAddress && !lots.has(`${x},${z}`) && (x*17+z*31+x*z*7)%13<2) {
        const v=((x*7+z*3)%5)/10;
        halo(cx,cz,1.08,1.11);
        b(0,.11,0,.65,.07,.66,"#d8d9c9","round");
        b(0,.36,0,.08,.51,.08,"#999784","round");
        if((x+z)%4===0){
          b(0,.62,0,.58,.69,.58,"#afbfaf","cone",v);
          b(0,.91,0,.42,.66,.42,"#c1cdb9","cone",v);
        }else{
          b(0,.68+v*.3,0,.59+v*.3,.79+v*.7,.58+v*.3,"#bdc5ac","leaf",v);
          b(.13,.64,.07,.35,.46,.37,"#cdd2bd","leaf",1.3);
        }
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
    if(docks.has(`${x},${z}`)){
      const bay=bench(cx,cz,depot.spin);
      bay(0,.112,0,.97,.014,.95,"#ded9c9");
      for(const side of [-.42,.42])bay(side,.126,.04,.037,.009,.73,"#faf6e5");
      bay(0,.126,-.32,.85,.009,.035,"#fbf8ef");
    }else if(t==="construction"){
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
  const sign=new T.Vector3(-.03*depot.sx,1.09,.277*depot.sz).applyAxisAngle(new T.Vector3(0,1,0),depot.spin)
    .add(new T.Vector3(depot.cx,.075+heightAt(w,depot.cx,depot.cz),depot.cz));
  return { batches, stack, sign, spin: depot.spin, halos, addresses, plates,dockXs,hq:{...depot,elevation:heightAt(w,depot.cx,depot.cz)} };
}

function Parcels({ getState, at, sign, spin, width }: {getState:()=>SimState; at: V3; sign:V3; spin:number;width:number}) {
  const pile=useRef<T.Group>(null!), tick=useRef(-1), previousCount=useRef(-1);
  const counter=useMemo(()=>{
    const canvas=document.createElement("canvas");canvas.width=768;canvas.height=72;
    const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
    const c=canvas.getContext("2d")!;
    return {map,update(count:number){
      c.fillStyle="#35484a";c.fillRect(0,0,768,72);
      c.fillStyle="#f3f6e9";c.font="bold 47px Arial, sans-serif";c.textBaseline="middle";
      c.fillText("GOAL DIGGERS HQ",17,38,476);
      c.fillStyle="#cadaaf";c.font="bold 33px monospace";c.fillText(`Q / ${String(count).padStart(3,"0")}`,571,38,182);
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
    <mesh position={sign} rotation-y={spin}><planeGeometry args={[width,.231]}/><meshBasicMaterial map={counter.map}/></mesh>
  </>;
}

export default function Town({ world, getState, portal,rollout }: { world: World; getState:()=>SimState;portal:RefObject<HTMLElement>;rollout:RefObject<number> }) {
  const city=useMemo(()=>layout(world),[world]);
  return <group>
    {(Object.keys(city.batches) as Shape[]).map(s=>city.batches[s].length>0&&<Batch key={s} shape={s} parts={city.batches[s]}/>)}
    <Halos items={city.halos}/>
    <Parcels getState={getState} at={city.stack.toArray()} sign={city.sign.toArray()} spin={city.spin} width={1.40*city.hq.sx}/>
    <Headquarters site={city.hq}/>
    <LoadingDoors site={city.hq} bays={city.dockXs} getState={getState} rollout={rollout}/>
    {city.plates.map(plate=><DistrictPlate key={plate.district} {...plate}/>)}
    <Orders addresses={city.addresses} getState={getState} portal={portal}/>
  </group>;
}
