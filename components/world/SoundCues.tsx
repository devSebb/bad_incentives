"use client";

import { useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import type { SimState } from "@/lib/sim/types";
import { createCueCursor, selectCues, soundAllowed } from "./cues";
import type { SoundSwitch } from "./sound";
import type { RainTrack } from "./weather";

/** Plays each new event's cue once. Runs only while frames run, so an inactive world stays silent. */
export default function SoundCues({getState,interactive,sound,weather}:{getState:()=>SimState;interactive:boolean;sound:SoundSwitch;weather:RefObject<RainTrack>}) {
  const cursor=useRef(createCueCursor());
  useFrame(()=>{
    const s=getState(),enabled=sound.on&&soundAllowed(interactive,s);
    for(const cue of selectCues(cursor.current,s,enabled))sound.play(cue);
    sound.rain(enabled&&weather.current.target===1);
  });
  return null;
}
