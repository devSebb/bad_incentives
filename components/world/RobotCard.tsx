"use client";

import { useImperativeHandle, useRef, type Ref } from "react";
import { palette } from "@/lib/design";
import type { Parcel, Robot } from "@/lib/sim/types";
import { activityGlyph, cargoLabel, glyphs } from "./signals";
import type { CardPlacement } from "./framing";

const flipped=(left:boolean)=>left?"translateX(calc(-100% - 34px))":"none";
export interface TrackingCard {
  refresh:(robot:Robot,parcel?:Parcel)=>void;
  flip:(left:boolean)=>void;
  /** Pins the card's right edge at wrapper-relative px (the wrapper's origin is the robot's anchor), or null to re-anchor it. */
  place:(p:CardPlacement|null)=>void;
}
export default function RobotCard({initial,ref,release}:{initial:Robot;ref:Ref<TrackingCard>;release:()=>void}) {
  const panel=useRef<HTMLElement>(null),battery=useRef<HTMLSpanElement>(null),credits=useRef<HTMLSpanElement>(null);
  const cargo=useRef<HTMLDivElement>(null),thought=useRef<HTMLParagraphElement>(null),action=useRef<HTMLDivElement>(null);
  const pinned=useRef(false),left=useRef(false);
  useImperativeHandle(ref,()=>({
    refresh(r,p){
      if(!battery.current||!credits.current||!cargo.current||!thought.current||!action.current)return;
      battery.current.textContent=`${Math.round(r.battery)}%`;
      battery.current.style.color=r.battery<15?"#ae3d35":r.battery<40?"#8c631d":"#347852";
      credits.current.textContent=`${Math.round(r.credits*10)/10} cr`;
      cargo.current.textContent=cargoLabel(p);
      thought.current.textContent=r.thought?`“${r.thought}”`:"No current thought.";
      action.current.textContent=glyphs[activityGlyph[r.activity]].label;
    },
    flip(l){left.current=l;if(panel.current&&!pinned.current)panel.current.style.transform=flipped(l);},
    place(p){
      const s=panel.current?.style;if(!s||(!p&&!pinned.current))return;
      pinned.current=!!p;
      if(p){
        s.left=`${p.left}px`;s.top=`${p.top}px`;s.bottom="auto";s.maxHeight=`${p.maxHeight}px`;s.overflowY="auto";
        s.transform="translateX(-100%)";
      }else{
        s.left="17px";s.top="";s.bottom="0px";s.maxHeight="";s.overflowY="";s.transform=flipped(left.current);
      }
    },
  }),[]);
  return <aside ref={panel} aria-label={`${initial.name} robot ID card`} data-robot-card={initial.id} style={{
    position:"absolute",left:17,bottom:0,width:"clamp(164px, 17vw, 203px)",border:"1px solid #c8c8bd",
    borderRadius:8,boxShadow:"0 5px 18px #25282219",background:"#fffefa",padding:"10px 12px",
    color:"#303739",font:"10px/1.4 var(--font-geist-mono,ui-monospace), monospace",pointerEvents:"auto",
  }}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",color:"#6d746e",fontSize:9,letterSpacing:".09em"}}>
      <span>TRACKING / UNIT {String(initial.id+1).padStart(2,"0")}</span>
      <button type="button" aria-label="Stop following robot" onClick={e=>{e.stopPropagation();release();}}
        style={{cursor:"pointer",fontSize:15,lineHeight:1,padding:"0 2px"}}>×</button>
    </div>
    <div style={{display:"flex",alignItems:"baseline",gap:7,marginTop:3}}>
      <strong style={{font:"bold 19px/1.2 system-ui",color:palette[initial.model]}}>{initial.name}</strong>
      <span style={{textTransform:"uppercase",fontSize:9}}>{initial.model}</span>
    </div>
    <div ref={action} style={{color:"#71776f",marginTop:2}}>{glyphs[activityGlyph[initial.activity]].label}</div>
    <div style={{display:"flex",gap:14,borderBlock:"1px solid #e6e3da",margin:"7px 0",padding:"5px 0"}}>
      <div>BAT <span ref={battery} style={{fontWeight:700}}/></div>
      <div>PAY <span ref={credits} style={{fontWeight:700,color:"#7058b8"}}/></div>
    </div>
    <div ref={cargo} style={{fontWeight:600}}/>
    <p ref={thought} style={{margin:"5px 0 0",lineHeight:1.45}}/>
    <div style={{marginTop:7,color:"#787d76",fontSize:9}}>Esc or tap ground to release</div>
  </aside>;
}
