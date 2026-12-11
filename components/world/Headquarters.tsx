"use client";

import { useEffect, useMemo } from "react";
import * as T from "three";

export type HqFrame={cx:number;cz:number;spin:number;sx:number;sz:number;elevation:number};
function print(w:number,h:number,draw:(c:CanvasRenderingContext2D)=>void){
  const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
  draw(canvas.getContext("2d")!);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
  return map;
}

/** Small printed faces live on actual objects rather than as HUD overlays. */
export default function Headquarters({site}:{site:HqFrame}){
  const marks=useMemo(()=>({
    roof:print(256,224,c=>{
      c.fillStyle="#f5f3e8";c.fillRect(0,0,256,224);c.fillStyle="#263e41";
      c.font="bold 137px Arial, sans-serif";c.textAlign="center";c.fillText("GD",128,150);
      c.fillStyle="#c59368";c.fillRect(38,171,180,9);
    }),
    poster:print(412,416,c=>{
      c.fillStyle="#fbf3df";c.fillRect(0,0,412,416);c.lineWidth=13;c.lineJoin="round";
      for(const [x,y,color] of [[165,62,"#668a83"],[230,115,"#bd8361"]] as const){
        c.strokeStyle=color;c.beginPath();c.moveTo(x,y);c.lineTo(x+85,y+143);c.lineTo(x-85,y+143);c.closePath();c.stroke();
      }
      c.fillStyle="#344345";c.textAlign="center";c.font="bold 40px monospace";
      c.fillText("CONJOINED",206,322);c.fillText("TRIANGLES",206,367);
    }),
    seal:print(256,256,c=>{
      c.fillStyle="#c1a579";c.fillRect(0,0,256,256);c.textAlign="center";
      c.strokeStyle="#886f48";c.lineWidth=4;c.beginPath();c.arc(128,128,111,0,2*Math.PI);c.stroke();
      for(let i=0;i<40;i++){
        const a=i*Math.PI/20;c.beginPath();c.moveTo(128+Math.cos(a)*100,128+Math.sin(a)*100);
        c.lineTo(128+Math.cos(a)*94,128+Math.sin(a)*94);c.stroke();
      }
      c.font="bold 64px Georgia";c.fillStyle="#eddbb8";c.fillText("GD",127,139);
      c.fillStyle="#8f744d";c.fillText("GD",130,142);c.font="bold 18px monospace";c.fillText("FOUNDER’S SEAL",128,173);
    }),
  }),[]);
  useEffect(()=>()=>Object.values(marks).forEach(map=>map.dispose()),[marks]);
  return <group position={[site.cx,site.elevation+.075,site.cz]} rotation-y={site.spin} scale={[site.sx,1,site.sz]}>
    <group position={[-.62,1.66,-.11]} scale={[1/site.sx,1,1/site.sz]}>
      <mesh position-y={-.22}><boxGeometry args={[.13,.28,.11]}/><meshLambertMaterial color="#9eaaa3"/></mesh>
      <mesh castShadow><boxGeometry args={[.54,.47,.083]}/><meshLambertMaterial color="#798b87"/></mesh>
      <mesh position-z={.043}><planeGeometry args={[.53,.46]}/><meshBasicMaterial map={marks.roof}/></mesh>
    </group>
    <group position={[.888,.57,-.47]} rotation-y={Math.PI/2}>
      <mesh><boxGeometry args={[.49,.54,.029]}/><meshLambertMaterial color="#849691"/></mesh>
      <mesh position-z={.016}><planeGeometry args={[.46,.51]}/><meshBasicMaterial map={marks.poster}/></mesh>
    </group>
    <group position={[-.49,.59,.26]} scale={[1/site.sx,1,1/site.sz]}>
      <mesh rotation-x={Math.PI/2}><cylinderGeometry args={[.113,.123,.035,32]}/><meshLambertMaterial color="#a48c67"/></mesh>
      <mesh position-z={.020}><circleGeometry args={[.108,32]}/><meshBasicMaterial map={marks.seal}/></mesh>
      <mesh position-z={.022}><torusGeometry args={[.111,.009,6,32]}/><meshLambertMaterial color="#d5c3a1"/></mesh>
    </group>
  </group>;
}
