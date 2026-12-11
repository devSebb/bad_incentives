"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { MapControls } from "@react-three/drei";
import * as T from "three";
import { palette } from "@/lib/design";
import type { SimState } from "@/lib/sim/types";
import Fleet from "./Fleet";
import Town from "./Town";
import Effects from "./Effects";
import Routes from "./Routes";

type Props = {
  getState: () => SimState;
  interactive?: boolean;
  onRobotClick?: (id: number) => void;
  className?: string;
};

function Camera({n,interactive,game}:{n:number;interactive:boolean;game:boolean}) {
  const {get,size}=useThree(), center=n/2;
  const rail=game&&size.width>=1000?Math.min(306,Math.max(248,size.width*.205)):0;
  const zoom=Math.min((size.width-2*rail)/(n*1.49+1.1),size.height/(n*.83+2.65));
  const motionOK=useRef(true);
  useLayoutEffect(()=>{
    const cam=get().camera as T.OrthographicCamera;
    motionOK.current=!window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    cam.zoom=zoom;
    // Keep the hero's lower-left copy out of the skyline. A portrait viewport
    // has abundant vertical paper, so move the intact miniature up onto it.
    if(!interactive)cam.setViewOffset(size.width,size.height,0,size.height*(size.width<size.height?.145:.045),size.width,size.height);
    else cam.clearViewOffset();
    cam.position.set(center+n*1.6,n*1.48,center+n*1.6);
    cam.lookAt(center,.45,center);cam.updateProjectionMatrix();
  },[get,zoom,center,n,interactive,size.width,size.height]);
  useFrame(({clock,controls,camera:cam})=>{
    if(!interactive){
      const ang=Math.PI/4+(motionOK.current?Math.sin(clock.elapsedTime*.075)*.042:0);
      cam.position.set(center+Math.sin(ang)*n*2.26,n*1.48,center+Math.cos(ang)*n*2.26);
      cam.lookAt(center,.45,center);
    }else if(controls&&"target" in controls){
      const target=controls.target as T.Vector3, limit=n*.31;
      const x=T.MathUtils.clamp(target.x,center-limit,center+limit);
      const z=T.MathUtils.clamp(target.z,center-limit,center+limit);
      cam.position.x+=x-target.x;cam.position.z+=z-target.z;cam.position.y+=.45-target.y;
      target.set(x,.45,z);
    }
  });
  return interactive?<MapControls makeDefault target={[center,.45,center]} enableRotate={false} minZoom={zoom*.85}
    maxZoom={zoom*4.8} zoomSpeed={.85} panSpeed={.74} screenSpacePanning={false} enableDamping/>:null;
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
function Scene({getState,interactive=false,onRobotClick,portal}:Props&{portal:Portal}) {
  const world=getState().world;
  return <>
    <color attach="background" args={[palette.paper]}/>
    <fog attach="fog" args={[palette.paper,world.size*3.7,world.size*6]}/>
    <Camera n={world.size} interactive={interactive} game={interactive&&getState().phase!=="attract"}/>
    <Lighting n={world.size} getState={getState}/>
    <mesh rotation-x={-Math.PI/2} position-y={-.49} receiveShadow>
      <planeGeometry args={[800,800]}/><shadowMaterial transparent opacity={.15}/>
    </mesh>
    <Town world={world} getState={getState} portal={portal}/>
    <Routes getState={getState}/>
    <Fleet getState={getState} onRobotClick={onRobotClick} portal={portal} interactive={interactive}/>
    <Effects getState={getState}/>
  </>;
}

export default function World(props:Props) {
  const portal=useRef<HTMLDivElement>(null!);
  return <div className={props.className} role="img" aria-label="Live isometric miniature city with eight autonomous delivery robots"
    style={{width:"100%",height:"100%",overflow:"hidden",position:"relative",isolation:"isolate",background:palette.paper}}>
    <div ref={portal} style={{position:"absolute",inset:0,zIndex:2,pointerEvents:"none"}}/>
    <Canvas orthographic shadows={{type:T.PCFShadowMap}} dpr={[1,1.5]} camera={{near:.1,far:600}} gl={{antialias:true,alpha:false}}
      onCreated={({gl})=>{gl.toneMapping=T.NoToneMapping;}}>
      <Scene {...props} portal={portal}/>
    </Canvas>
  </div>;
}
