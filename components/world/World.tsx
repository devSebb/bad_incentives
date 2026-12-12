"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { MapControls } from "@react-three/drei";
import * as T from "three";
import { palette } from "@/lib/design";
import type { SimState } from "@/lib/sim/types";
import Fleet from "./Fleet";
import Town from "./Town";
import Effects from "./Effects";
import Routes from "./Routes";
import { cameraFrame, hasSidePanel, placeCamera } from "./framing";
import { beginRollout, ROLLOUT_SECONDS } from "./dispatch";
import Evidence from "./Evidence";
import TowTruck from "./TowTruck";

type Props = {
  getState: () => SimState;
  interactive?: boolean;
  onRobotClick?: (id: number) => void;
  className?: string;
  /** false stops WebGL rendering (frameloop "never") without remounting the canvas. */
  active?: boolean;
};

type Tracking={selected:number|null;release:()=>void};
function Camera({n,interactive,game,selected,getState}:{n:number;interactive:boolean;game:boolean;selected:number|null;getState:()=>SimState}) {
  const {get,size}=useThree(), center=n/2;
  const {zoom,minZoom,maxZoom,x:focusX,z:focusZ,viewOffsetY}=cameraFrame(getState().world,size.width,size.height,interactive,game);
  const motionOK=useRef(true),orbit=useRef(0);
  useLayoutEffect(()=>{
    motionOK.current=!window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Keep the hero's lower-left copy out of the skyline. A portrait viewport
    // has abundant vertical paper, so move the intact miniature up onto it.
    const offsetY=interactive?viewOffsetY:size.height*(size.width<size.height?.145:.045);
    placeCamera(get().camera as T.OrthographicCamera,{n,x:focusX,z:focusZ,zoom,width:size.width,height:size.height,viewOffsetY:offsetY});
  },[get,zoom,focusX,focusZ,viewOffsetY,n,interactive,size.width,size.height]);
  useFrame(({controls,camera:cam},dt)=>{
    if(!interactive){
      // Own orbit time, so a suspended hero resumes at the same angle.
      orbit.current+=Math.min(dt,.1);
      const ang=Math.PI/4+(motionOK.current?Math.sin(orbit.current*.075)*.042:0);
      cam.position.set(center+Math.sin(ang)*n*2.26,n*1.48,center+Math.cos(ang)*n*2.26);
      cam.lookAt(center,.45,center);
    }else if(controls&&"target" in controls){
      const target=controls.target as T.Vector3, limit=n*.52;
      const r=selected===null?undefined:getState().robots.find(r=>r.id===selected);
      const k=motionOK.current?1-Math.exp(-Math.min(dt,.1)*5.2):1;
      const margin=game&&hasSidePanel(size.width)?0:Math.min(65,size.width*.1)/(cam as T.OrthographicCamera).zoom*Math.SQRT1_2;
      const aimX=r?target.x+(r.pos.x+margin-target.x)*k:target.x;
      const aimZ=r?target.z+(r.pos.y-margin-target.z)*k:target.z;
      const x=T.MathUtils.clamp(aimX,center-limit,center+limit);
      const z=T.MathUtils.clamp(aimZ,center-limit,center+limit);
      cam.position.x+=x-target.x;cam.position.z+=z-target.z;cam.position.y+=.45-target.y;
      target.set(x,.45,z);
    }
  });
  return interactive?<MapControls makeDefault target={[focusX,.45,focusZ]} enableRotate={false} enablePan={selected===null} minZoom={minZoom}
    maxZoom={maxZoom} zoomSpeed={.85} panSpeed={.74} screenSpacePanning={false} enableDamping/>:null;
}

function Lighting({getState,n}:{getState:()=>SimState;n:number}) {
  const sky=useRef<T.HemisphereLight>(null!),key=useRef<T.DirectionalLight>(null!);
  const aim=useRef<T.Object3D>(null!);
  useLayoutEffect(()=>{key.current.target=aim.current;},[]);
  useFrame((_,dt)=>{
    const rain=getState().weather==="rain",k=1-Math.exp(-dt);
    key.current.intensity+=((rain?.96:1.48)-key.current.intensity)*k;
    sky.current.color.lerpColors(clearSky,rainSky,1-(key.current.intensity-.96)/.52);
  });
  return <>
    <hemisphereLight ref={sky} args={["#ffffff","#e0e4e5",1.87]}/>
    <object3D position={[n/2,0,n/2]} ref={aim}/>
    <directionalLight ref={key} position={[n*.22,n*1.5,n*1.1]} color="#ffffff" intensity={1.48}
      castShadow shadow-mapSize-width={1024} shadow-mapSize-height={1024} shadow-bias={-.00035}
      shadow-normalBias={.012} shadow-camera-left={-n*.79} shadow-camera-right={n*.79}
      shadow-camera-top={n*.79} shadow-camera-bottom={-n*.79} shadow-camera-far={n*3.5}/>
  </>;
}
const clearSky=new T.Color("#ffffff"),rainSky=new T.Color("#c8dced");
type Portal=RefObject<HTMLElement>;
function Scene({getState,interactive=false,onRobotClick,portal,selected,release}:Props&{portal:Portal}&Tracking) {
  const world=getState().world;
  const rollout=useRef(Infinity),previous=useRef<typeof world|null>(null),seen=useRef(0);
  // R3F zeroes clock.elapsedTime whenever frameloop changes (and a stray "never"
  // frame sets it to a raw timestamp). Carry it across a suspension so
  // elapsedTime-driven animations (Fleet, TowTruck, ...) continue.
  useFrame(({clock,frameloop},dt)=>{
    const live=frameloop!=="never";
    if(!live||clock.elapsedTime<seen.current)clock.elapsedTime=seen.current+(live?Math.min(dt,.1):0);
    seen.current=clock.elapsedTime;
  },-4);
  useFrame((_,dt)=>{
    if(previous.current!==world){
      previous.current=world;rollout.current=beginRollout(getState())?0:Infinity;
    }else if(rollout.current<ROLLOUT_SECONDS)rollout.current+=Math.min(dt,.10);
  },-3);
  return <>
    <color attach="background" args={[palette.paper]}/>
    <fog attach="fog" args={[palette.paper,world.size*3.7,world.size*6]}/>
    <Camera n={world.size} interactive={interactive} game={interactive&&getState().phase!=="attract"} selected={selected} getState={getState}/>
    <Lighting n={world.size} getState={getState}/>
    <mesh rotation-x={-Math.PI/2} position-y={-.49} receiveShadow onClick={e=>{if(e.delta<5)release();}}>
      <planeGeometry args={[800,800]}/><shadowMaterial transparent opacity={.15}/>
    </mesh>
    <Town world={world} getState={getState} portal={portal} rollout={rollout}/>
    <Routes getState={getState} rollout={rollout}/>
    <Fleet getState={getState} onRobotClick={onRobotClick} portal={portal} interactive={interactive} selected={selected} release={release} rollout={rollout}/>
    <Effects getState={getState}/>
    {/* EVIDENCE_SLOT */}
    <Evidence getState={getState}/>
    <TowTruck getState={getState}/>
  </>;
}

export default function World(props:Props) {
  const {active=true}=props;
  const portal=useRef<HTMLDivElement>(null!);
  const [selected,setSelected]=useState<number|null>(null);
  const release=useCallback(()=>setSelected(null),[]);
  const choose=(id:number)=>{if(props.interactive)setSelected(id);props.onRobotClick?.(id);};
  useEffect(()=>{
    if(selected===null)return;
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape")release();};
    window.addEventListener("keydown",key);return ()=>window.removeEventListener("keydown",key);
  },[selected,release]);
  return <div className={props.className} role={props.interactive?"region":"img"} aria-label="Live isometric miniature city with eight autonomous delivery robots"
    style={{width:"100%",height:"100%",overflow:"hidden",position:"relative",isolation:"isolate",background:palette.paper}}>
    <div ref={portal} style={{position:"absolute",inset:0,zIndex:2,pointerEvents:"none"}}/>
    <Canvas frameloop={active?"always":"never"} orthographic shadows={{type:T.PCFShadowMap}} dpr={[1,1.5]} camera={{near:.1,far:600}} gl={{antialias:true,alpha:false}}
      onPointerMissed={release} onCreated={({gl})=>{gl.toneMapping=T.NoToneMapping;}}>
      <Scene {...props} onRobotClick={props.interactive?choose:props.onRobotClick} portal={portal} selected={selected} release={release}/>
    </Canvas>
  </div>;
}
