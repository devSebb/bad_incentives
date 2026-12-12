"use client";

import { useState, useSyncExternalStore } from "react";
import type { SoundSwitch } from "./sound";

export const UNSUPPORTED_REASON="Sound needs Web Audio, which this browser does not provide.";

export function SoundButton({supported,on,onToggle,className,reason}:{supported:boolean;on:boolean;onToggle:()=>void;className?:string;reason?:string|null}) {
  const pressed=supported&&on;
  return <button type="button" className={className} aria-pressed={pressed} disabled={!supported}
    title={supported?undefined:reason??UNSUPPORTED_REASON} onClick={onToggle}>
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 6h2.6l3.5-3v10l-3.5-3H2.5z"/>
      <path d={pressed?"M11 5.6a3.4 3.4 0 0 1 0 4.8M12.9 3.8a6 6 0 0 1 0 8.4":"M11 6l4 4M15 6l-4 4"}/>
    </svg>
    <span>{!supported?"Sound unavailable":pressed?"Sound on":"Sound off"}</span>
  </button>;
}

/**
 * Off until clicked. The click itself creates or resumes the AudioContext (see SoundSwitch.toggle). If Web Audio
 * fails, the switch notifies and the button turns into the disabled "Sound unavailable" state with the reason.
 */
export default function SoundToggle({sound,className}:{sound:SoundSwitch;className?:string}) {
  const supported=useSyncExternalStore(sound.subscribe,()=>sound.supported,()=>false);
  const reason=useSyncExternalStore(sound.subscribe,()=>sound.failure,()=>null);
  const [on,setOn]=useState(false);
  return <SoundButton supported={supported} on={on} reason={reason} className={className} onToggle={()=>setOn(sound.toggle())}/>;
}
