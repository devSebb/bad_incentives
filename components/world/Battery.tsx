"use client";

import { useLayoutEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { SimState, RobotModel } from "@/lib/sim/types";
import { batteryReading } from "./signals";

const tray=new RoundedBoxGeometry(.51,.037,.098,1,.013);
const pip=new RoundedBoxGeometry(.076,.021,.065,1,.008);
const housing=new T.MeshLambertMaterial({color:"#37423f"});
const led=new T.MeshBasicMaterial({color:"white",toneMapped:false});
const ink=new T.Color();
const mount:Record<RobotModel,[number,number,number]>={
  sprinter:[0,.654,-.525],clerk:[0,.913,-.16],gambler:[0,.783,-.077],
};
export default function Battery({id,model,getState}:{id:number;model:RobotModel;getState:()=>SimState}){
  const lamps=useRef<T.InstancedMesh>(null!),last=useRef(NaN);
  useLayoutEffect(()=>{
    const matrix=new T.Matrix4();
    for(let i=0;i<5;i++)lamps.current.setMatrixAt(i,matrix.makeTranslation((i-2)*.095,.023,0));
    lamps.current.instanceMatrix.needsUpdate=true;
  },[]);
  useFrame(()=>{
    const robot=getState().robots.find(r=>r.id===id);if(!robot||last.current===robot.battery)return;
    last.current=robot.battery;
    const {lit,color}=batteryReading(robot.battery);
    for(let i=0;i<5;i++)lamps.current.setColorAt(i,ink.set(i<lit?color:lit===0?"#88443e":"#535f59"));
    if(lamps.current.instanceColor)lamps.current.instanceColor.needsUpdate=true;
  });
  return <group position={mount[model]} rotation-x={-.20}>
    <mesh geometry={tray} material={housing}/>
    <instancedMesh ref={lamps} args={[pip,led,5]}/>
  </group>;
}
