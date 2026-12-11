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
  const [selected,setSelected]=useState<number|null>(null);
  const getState=useCallback(()=>sim,[sim]);
  useEffect(()=>{
    const timer=window.setInterval(()=>step(sim),100);
    return ()=>window.clearInterval(timer);
  },[sim]);
  const robot=sim.robots.find(r=>r.id===selected);
  return <main style={{position:"fixed",inset:0}}>
    <World getState={getState} interactive={interactive} onRobotClick={interactive?setSelected:undefined}/>
    {interactive&&robot&&<output aria-live="polite" style={{position:"absolute",right:18,bottom:16,
      padding:"6px 10px",borderRadius:6,border:"1px solid #dedbd3",background:"#fffefb",
      font:"12px ui-monospace, monospace",pointerEvents:"none"}}>
      {robot.name} · {robot.model} · Unit {String(robot.id+1).padStart(2,"0")}
    </output>}
  </main>;
}
