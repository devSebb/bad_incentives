"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import type { SimState } from "@/lib/sim/types";
import { ageTraces, createTracePool, syncTraces, TRACE_KINDS, TRACE_POOL, traceAlpha, traceScale, type TraceKind } from "./incidents";
import { createTraceAssets, useMountAssets } from "./assets";

const SLOT:Record<TraceKind,number>={crack:0,ripple:1,scuff:2,skid:3};

/** Temporary ground marks left by real incidents. Fixed pool, instanced, cleared on reset; never touches the sim. */
export default function Traces({getState}:{getState:()=>SimState}) {
  const meshes=useRef<(T.InstancedMesh|null)[]>([]);
  const pool=useRef(createTracePool()),counts=useRef(new Int32Array(TRACE_KINDS.length)),drawn=useRef(0);
  const reduced=useRef(false);
  const obj=useMemo(()=>new T.Object3D(),[]);
  const assets=useMountAssets(createTraceAssets);
  useEffect(()=>{reduced.current=window.matchMedia("(prefers-reduced-motion: reduce)").matches;},[]);
  useFrame((_,dt)=>{
    const traces=pool.current;
    syncTraces(traces,getState());
    const live=ageTraces(traces,dt);
    if(!live&&!drawn.current)return;
    drawn.current=live;
    const n=counts.current;n.fill(0);
    for(const t of traces.slots){
      if(!t)continue;
      const k=SLOT[t.kind],mesh=meshes.current[k];if(!mesh)continue;
      const i=n[k]++;
      obj.position.set(t.x,t.y,t.z);obj.rotation.set(0,t.angle,0);obj.scale.setScalar(traceScale(t,reduced.current));
      obj.updateMatrix();mesh.setMatrixAt(i,obj.matrix);
      (mesh.geometry.attributes.instanceAlpha as T.InstancedBufferAttribute).setX(i,traceAlpha(t,reduced.current));
    }
    meshes.current.forEach((mesh,k)=>{
      if(!mesh)return;
      mesh.count=n[k];
      if(n[k]){mesh.instanceMatrix.needsUpdate=true;mesh.geometry.attributes.instanceAlpha.needsUpdate=true;}
    });
  });
  if(!assets)return null;
  return <>{TRACE_KINDS.map((k,i)=><instancedMesh key={k} ref={m=>{meshes.current[i]=m;}}
    args={[assets.geometries[i],assets.materials[i],TRACE_POOL]} count={0} frustumCulled={false} receiveShadow renderOrder={1}/>)}</>;
}
