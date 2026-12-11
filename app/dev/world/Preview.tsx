"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { createSim, step } from "@/lib/sim";

const World=dynamic(()=>import("@/components/world/World"),{ssr:false});

export default function Preview() {
  const interactive=!useSearchParams().has("attract");
  const [sim]=useState(()=>{
    const state=createSim(411,"attract");
    for(let i=0;i<340;i++)step(state);
    return state;
  });
  const getState=useCallback(()=>sim,[sim]);
  useEffect(()=>{
    const timer=window.setInterval(()=>step(sim),100);
    return ()=>window.clearInterval(timer);
  },[sim]);
  return <main style={{position:"fixed",inset:0}}><World getState={getState} interactive={interactive}/></main>;
}
