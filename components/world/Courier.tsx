import type { Ref } from "react";
import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { palette as p } from "../../lib/design";
import type { Look, Paint } from "../../lib/garage";
import type { RobotModel } from "../../lib/sim/types";
import { Kit, materialOwners } from "./kit";
import { finishes, Lapel, plate, useShell } from "./Livery";

const wheel = new T.CylinderGeometry(1,1,1,18).rotateZ(Math.PI/2);
export const orb = new T.SphereGeometry(1,12,8);
const rod = new T.CylinderGeometry(1,1,1,10);
const shared = new T.MeshLambertMaterial({vertexColors:true});
const shellCache = new Map<RobotModel,T.BufferGeometry>();
const faceGeom = new T.PlaneGeometry(.52,.255);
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
export const retainCourierMaterials=materialOwners(()=>[shared,trimMat,diceMat,glassesMat]);
export const specs = {
  sprinter:{ faceY:.458, faceZ:.448, mastY:.595, mastX:.235, mastZ:-.08, cargoY:.55 },
  clerk:{ faceY:.727, faceZ:.350, mastY:.886, mastX:.214, mastZ:-.06, cargoY:.57 },
  gambler:{ faceY:.542, faceZ:.416, mastY:.745, mastX:.16, mastZ:-.046, cargoY:.54 },
} as const;

// Bake the chassis, bumper, wheel hubs, treads, roof vents and trim into a
// single coloured mesh per model; independent motion is reserved for the cab.
export function courierShell(model: RobotModel, paint: Paint = "factory") {
  const finish=finishes[paint];
  const existing=shellCache.get(model); if(!finish&&existing) return existing;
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
  const tint=finish?.enamel??p[model], rubber="#303535", chassis="#465151",spec=specs[model];
  rounded(0,.23,-.01,.62,.23,.77,.075,chassis);
  rounded(0,.32,-.055,.65,.21,.69,.085,finish?.shade??"#fff9e9");
  if(model==="sprinter"){
    // A low, forward-raked racing shell. Its fin sits behind the cargo.
    const hood=new RoundedBoxGeometry(.70,.32,.65,3,.105).rotateX(.165);
    add(hood,tint,0,.465,.075);hood.dispose();
    for(const x of paint==="signal"?[-.09,.03]:[-.158,-.079]){
      const stripe=new RoundedBoxGeometry(paint==="signal"?.069:.037,.013,.38,1,.004);
      if(paint==="signal")stripe.rotateY(.44);
      stripe.rotateX(.165);
      add(stripe,finish?.trim??"#fff0d2",x,.634,.052);stripe.dispose();
    }
    for(const x of [-.231,.231])rounded(x,.524,-.514,.042,.177,.039,.008,chassis);
    rounded(0,.621,-.51,.70,.055,.15,.018,tint);
    for(const x of [-.332,.332])rounded(x,.632,-.51,.029,.117,.16,.012,finish?.trim??tint);
  }else if(model==="clerk"){
    // An upright file cabinet on wheels: a square flat-top cap, pale collar,
    // matching spectacles and a clipped job sheet up on its antenna.
    rounded(0,.59,.06,.63,.61,.49,.069,tint);
    rounded(0,.82,.055,.66,.065,.52,.027,finish?.trim??"#e2e7e3");
    rounded(0,.87,.054,.66,.07,.54,.029,tint);
    rounded(0,.855,.295,.65,.044,.142,.018,finish?.shade??"#293f91");
    for(const x of [-.20,-.10,0])rounded(x,.910,-.018,.045,.011,.16,.003,chassis);
    if(paint==="signal"){
      for(const x of [-.067,.067]){
        const slash=new T.BoxGeometry(.073,.009,.38).rotateY(.55);
        add(slash,"#ffffff",x,.907,.092);slash.dispose();
      }
    }
  }else{
    // One broad drum wheel carries a domed, slightly top-heavy cab.
    add(wheel,rubber,0,.222,-.052,.685,.222,.222);
    add(orb,tint,0,.508,.057,.375,.301,.347);
    rounded(0,.376,-.015,.68,.067,.59,.028,finish?.trim??"#fff0c6");
  }
  rounded(0,spec.faceY,spec.faceZ-.055,.59,.30,.105,.068,rubber);
  if(model==="clerk"){
    rounded(-.15,.498,.315,.13,.093,.018,.007,"#f6efde");
    rounded(-.15,.532,.329,.071,.012,.012,.003,chassis);
    rounded(-.154,.482,.329,.062,.012,.012,.003,tint);
  }
  rounded(0,.373,-.30,.62,.12,.24,.045,tint);
  rounded(0,.251,.369,.53,.065,.064,.03,finish?.trim??"#e8e7db");
  for(const s of [-1,1]){
    const drum=model==="gambler",wy=drum?.222:.165,radius=drum?.222:.165;
    if(!drum)add(wheel,rubber,s*.312,wy,-.05,.14,radius,radius);
    const hubX=drum?.352:.389;
    add(wheel,finish?.trim??"#b9c0ba",s*hubX,wy,-.05,.022,drum?.133:.10,drum?.133:.10);
    add(wheel,tint,s*(hubX+.016),wy,-.05,.021,.055,.055);
    for(let j=0;j<3;j++) rounded(s*.323,.321,-.095-j*.063,.011,.05,.029,.004,chassis);
    // Model insignia stamped into both cheeks: a speed slash, a clerk's
    // ruled inventory plate, or dice pips. Visible even when driving away.
    const cheekX=model==="clerk"?.316:model==="gambler"?.369:.348,cheekY=model==="sprinter"?.47:.54;
    rounded(s*cheekX,cheekY,.06,.014,.115,.148,.005,finish?.trim??"#f6f4e8");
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
  if(finish){
    const kit=new Kit();
    plate(kit,paint,.25,.409);
    parts.push(kit.build());
  }
  const merged=mergeGeometries(parts)!;
  parts.forEach(g=>g.dispose());
  if(!finish)shellCache.set(model,merged);
  return merged;
}

let working:T.CanvasTexture|undefined;
export function workingFace(){
  if(working)return working;
  const canvas=document.createElement("canvas"); canvas.width=192;canvas.height=94;
  const ctx=canvas.getContext("2d")!;
  ctx.lineWidth=3;ctx.lineJoin="round";ctx.lineCap="round";ctx.strokeStyle=ctx.fillStyle="#f0fff1";
  for(const x of [57,135]){
    ctx.beginPath();ctx.ellipse(x,44,18,24,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle="#405559";ctx.beginPath();ctx.ellipse(x+3,45,6,9,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle="#f0fff1";ctx.beginPath();ctx.arc(x+1,40,2.8,0,Math.PI*2);ctx.fill();
  }
  ctx.beginPath();ctx.moveTo(90,62);ctx.quadraticCurveTo(96,64,102,62);ctx.stroke();
  working=new T.CanvasTexture(canvas);working.colorSpace=T.SRGBColorSpace;return working;
}

type Props={
  model:RobotModel; look:Look; spectacles?:Ref<T.Mesh>; screen?:Ref<T.Mesh>; eyes?:Ref<T.MeshBasicMaterial>;
  antenna?:Ref<T.Group>; light?:Ref<T.MeshBasicMaterial>;
};
export default function Courier({model,look,spectacles,screen,eyes,antenna,light}:Props){
  const spec=specs[model],body=useShell(courierShell,model,look.paint);
  return <>
    <mesh geometry={body} material={shared} castShadow receiveShadow/>
    <Lapel pin={look.pin} position={[.328,spec.faceY,spec.faceZ-.053]} radius={.098}/>
    {model==="clerk"&&<mesh ref={spectacles} geometry={glassesGeom} material={glassesMat}
      position={[0,spec.faceY,spec.faceZ+.014]}/>}
    <mesh ref={screen} geometry={faceGeom} position={[0,spec.faceY,spec.faceZ+.009]}>
      <meshBasicMaterial ref={eyes} map={eyes?null:workingFace()} transparent depthWrite={false} toneMapped={false}/>
    </mesh>
    <group ref={antenna} position={[spec.mastX,spec.mastY,spec.mastZ]}>
      <mesh geometry={rod} scale={[.016,.236,.016]} position-y={.115}><meshLambertMaterial color="#56615f"/></mesh>
      {model==="clerk"&&<group position-y={.22} rotation-z={-.12}>
        <mesh geometry={flagGeom} material={diceMat}/>
        <mesh geometry={flagLine} material={trimMat} position={[0,.078,.024]} scale={[.079,.027,.015]}/>
        {[-.034,.004].map(y=><mesh key={y} geometry={flagLine} material={trimMat} position={[-.007,y,.023]} scale={[.104,.012,.012]}/>)}
      </group>}
      {model==="gambler"&&<>
        {[.05,.09,.13,.17].map(y=><mesh key={y} geometry={loopGeom} material={trimMat} position-y={y}/>)}
        <group position-y={.255} rotation={[.12,.29,-.14]}>
          <mesh geometry={diceGeom} material={diceMat}/>
          {[-.032,.032].map(v=><mesh key={v} geometry={orb} material={trimMat} position={[v,v,.070]} scale={[.014,.014,.005]}/>)}
          <mesh geometry={orb} material={trimMat} position={[.070,0,0]} scale={[.005,.018,.018]}/>
        </group>
      </>}
      <mesh geometry={orb} scale={model==="sprinter"?.060:.027} position-y={model==="sprinter"?.245:.325}>
        <meshBasicMaterial ref={light} color={p[model]}/>
      </mesh>
    </group>
  </>;
}
