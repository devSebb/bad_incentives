"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import type { SimState } from "@/lib/sim/types";
import type { HqFrame } from "./Headquarters";
import { atLoadingBay, ROLLOUT_SECONDS } from "./dispatch";

const slat=new T.BoxGeometry(1,1,1);
const aluminium=new T.MeshLambertMaterial();
type Props={getState:()=>SimState;site:HqFrame;bays:number[];rollout:RefObject<number>};
export default function LoadingDoors({getState,site,bays,rollout}:Props){
  const mesh=useRef<T.InstancedMesh>(null!),opening=useRef(1);
  useLayoutEffect(()=>{
    const part=new T.Object3D(),c=new T.Color();
    for(let bay=0;bay<bays.length;bay++)for(let j=0;j<9;j++){
      part.position.set(bays[bay],-(j+.5)*.084,.290);part.scale.set(Math.min(.92,1.63/bays.length),.081,.030);
      part.updateMatrix();mesh.current.setMatrixAt(bay*9+j,part.matrix);
      mesh.current.setColorAt(bay*9+j,c.set(j===8?"#87938e":j%2?"#d9dcd5":"#c4cbc4"));
    }
    mesh.current.instanceMatrix.needsUpdate=true;
    if(mesh.current.instanceColor)mesh.current.instanceColor.needsUpdate=true;
    mesh.current.computeBoundingSphere();
  },[bays]);
  useFrame((_,dt)=>{
    const s=getState(),near=rollout.current<ROLLOUT_SECONDS||atLoadingBay(s.world,s.robots);
    opening.current=T.MathUtils.damp(opening.current,near?1:0,near?7:4,Math.min(dt,.10));
    mesh.current.scale.y=1-.955*opening.current;
  });
  return <group position={[site.cx,site.elevation+.075+.883,site.cz]} rotation-y={site.spin} scale={[site.sx,1,site.sz]}>
    <instancedMesh ref={mesh} name="HQ roll-up shutters" args={[slat,aluminium,bays.length*9]} scale-y={.045}/>
  </group>;
}
