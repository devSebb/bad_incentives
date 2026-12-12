import { useState, useSyncExternalStore } from "react";
import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { palette as p } from "../../lib/design";
import { TRACE_KINDS, TRACE_POOL, type TraceKind } from "./incidents";
import { fadeGeometry, fadeMaterial } from "./fade";

type Disposable={dispose():void};

/**
 * Owns one mount's assets: `subscribe` (the mount) creates a fresh set, its cleanup (the unmount) disposes it.
 * A remount (React.StrictMode, Activity) therefore gets new objects and never reuses a disposed one.
 */
export function mountStore<A extends Disposable>(create:()=>A) {
  let assets:A|null=null;
  return {
    subscribe(notify:()=>void) {
      assets=create();notify();
      return ()=>{assets?.dispose();assets=null;};
    },
    get:()=>assets,
  };
}

/** Three.js objects owned by the calling component's mount; null until mounted. See `mountStore`. */
export function useMountAssets<A extends Disposable>(create:()=>A):A|null {
  const [store]=useState(()=>mountStore(create));
  return useSyncExternalStore(store.subscribe,store.get,()=>null);
}

function merge(parts:T.BufferGeometry[]) {
  const g=mergeGeometries(parts)!;parts.forEach(v=>v.dispose());return g;
}
const strip=(w:number,l:number,angle:number,from=0,x=0)=>
  new T.PlaneGeometry(w,l).rotateX(-Math.PI/2).translate(x,0,from+l/2).rotateY(angle);
const disc=(r:number,x:number,z:number,sx=1,segments=14)=>
  new T.CircleGeometry(r,segments).rotateX(-Math.PI/2).scale(sx,1,1).translate(x,0,z);

function traceShapes():Record<TraceKind,T.BufferGeometry> {
  // A star of hairline cracks with a forked tip on each ray.
  const crack=merge(Array.from({length:7},(_,i)=>{
    const a=i*.898+(i%3)*.21,l=.15+(i*37%5)*.032;
    return [strip(.021,l,a,.025),strip(.014,.075,a+.5,.025+l*.86),strip(.012,.06,a-.45,.02+l*.8)];
  }).flat());
  const ripple=merge([
    new T.RingGeometry(.49,.55,40).rotateX(-Math.PI/2),
    new T.RingGeometry(.29,.325,40).rotateX(-Math.PI/2),
  ]);
  const scuff=merge([disc(.15,0,0,1.4),disc(.06,.2,.08,1,8),disc(.035,-.21,-.06,1,6),disc(.03,.08,-.17,1,6)]);
  const skid=merge([strip(.07,.5,0,-.25,-.16),strip(.07,.5,0,-.25,.16)]);
  return {crack,ripple,scuff,skid};
}
const TRACE_LOOK:Record<TraceKind,readonly [color:string,opacity:number]>={
  crack:["#5f5a52",.78],ripple:["#f0fbff",.86],scuff:[p.damaged,.5],skid:["#454845",.42],
};

export type TraceAssets={geometries:T.BufferGeometry[];materials:T.MeshLambertMaterial[];dispose():void};
/** New trace geometries and materials, indexed like TRACE_KINDS. The caller owns them and must call `dispose`. */
export function createTraceAssets(count=TRACE_POOL):TraceAssets {
  const shapes=traceShapes();
  const geometries=TRACE_KINDS.map(k=>fadeGeometry(shapes[k],count));
  TRACE_KINDS.forEach(k=>shapes[k].dispose());
  const materials=TRACE_KINDS.map(k=>{
    const [color,opacity]=TRACE_LOOK[k];
    return fadeMaterial(new T.MeshLambertMaterial({
      color,transparent:true,opacity,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}));
  });
  return {geometries,materials,dispose(){geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());}};
}

export type SplashAssets={geometry:T.BufferGeometry;material:T.MeshBasicMaterial;dispose():void};
/** A new rain-splash ring geometry (with `count` instance alphas) and material. The caller must call `dispose`. */
export function createSplashAssets(count:number):SplashAssets {
  const ring=new T.RingGeometry(.8,1,20).rotateX(-Math.PI/2);
  const geometry=fadeGeometry(ring,count);ring.dispose();
  const material=fadeMaterial(new T.MeshBasicMaterial({color:"#9fb8bd",transparent:true,opacity:.5,depthWrite:false,toneMapped:false}));
  return {geometry,material,dispose(){geometry.dispose();material.dispose();}};
}
