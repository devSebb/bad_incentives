"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import * as T from "three";

const quad=new T.PlaneGeometry(1,1).rotateX(-Math.PI/2);
let shadow:T.MeshBasicMaterial|undefined;
export function contactMaterial() {
  if(shadow)return shadow;
  const canvas=document.createElement("canvas");canvas.width=canvas.height=64;
  const ctx=canvas.getContext("2d")!,g=ctx.createRadialGradient(32,32,1,32,32,32);
  g.addColorStop(0,"rgba(255,255,255,.66)");g.addColorStop(.48,"rgba(255,255,255,.38)");
  g.addColorStop(.79,"rgba(255,255,255,.085)");g.addColorStop(1,"rgba(255,255,255,0)");
  ctx.fillStyle=g;ctx.fillRect(0,0,64,64);
  const map=new T.CanvasTexture(canvas);
  shadow=new T.MeshBasicMaterial({color:"#73756e",map,transparent:true,depthWrite:false,toneMapped:false});
  return shadow;
}
export type Halo=[number,number,number,number,number];
export function Halos({items}:{items:Halo[]}) {
  const batch=useRef<T.InstancedMesh>(null!),material=useMemo(()=>contactMaterial(),[]);
  useLayoutEffect(()=>{
    const o=new T.Object3D();
    items.forEach(([x,y,z,w,d],i)=>{
      o.position.set(x,y,z);o.scale.set(w,1,d);o.updateMatrix();batch.current.setMatrixAt(i,o.matrix);
    });
    batch.current.instanceMatrix.needsUpdate=true;batch.current.computeBoundingSphere();
  },[items]);
  return <instancedMesh ref={batch} args={[quad,material,items.length]} renderOrder={1}/>;
}
export function RobotContact(){
  const material=useMemo(()=>contactMaterial(),[]);
  return <mesh geometry={quad} material={material} scale={[1.11,1,1.24]} position-y={.009} renderOrder={2}/>;
}
