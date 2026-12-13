"use client";

import { lazy, Suspense, useState } from "react";
import type { Look, RobotInfo } from "../../../lib/garage";
import { EMPTY } from "../../../lib/garage/model";
import { palette } from "../../../lib/design";
import { LoadBoundary, useWebgl2 } from "../../worlds/clean-city/street/client";
import { LOOKS } from "../../worlds/clean-city/street/actors/looks";
import styles from "./Preview.module.css";

const Depot = lazy(() => import("./Depot"));
const City = lazy(() => import("./City"));
export type PreviewProps = { robot: RobotInfo; look: Look };

function SweeperRoof({ name }: { name: string }) {
  switch (name) {
    case "Basil": return <>
      <path d="M57 4Q57-10 71-10h58q14 0 14 14Z" />
      <path d="M92-9Q70-8 69-26Q87-25 92-9Q91-31 119-34Q114-10 92-9" fill="#94cb62" />
    </>;
    case "Mint": return <>
      <path d="M72 3a28 26 0 0 1 56 0Z" />
      <path d="M83 3q0-18 17-26q-7 13-6 26Zm23 0q2-14-6-26q18 10 18 26Z" fill="white" />
    </>;
    case "Sage": return <path d="M60 4V-4h15v-6h50v6h15v8Zm53-14 4-24h6l5 24Z" />;
    case "Fennel": return <path d="M47 1 100-20 153 1v5l-53-14L47 6Z" />;
    case "Thyme": return <>
      <path d="M62-8a10 10 0 0 1 20 0Zm56 0a10 10 0 0 1 20 0Z" />
      <circle cy="-11" cx="100" r="17" fill="#fff6df" stroke={LOOKS.Thyme.accent} strokeWidth="4" />
      <path d="M92-15l8 5 9-8" fill="none" stroke="#483124" strokeWidth="3" />
    </>;
    default: return <>
      <path d="M129 4v-23" stroke="#465151" strokeWidth="4" />
      <circle cx="129" cy="-22" r="8" />
    </>;
  }
}

/** Printed elevation for no WebGL, lost contexts, and while the selected model downloads. */
function Elevation({ robot, look }: PreviewProps) {
  const { model } = robot, city = model === "sweeper", clerk = model === "clerk";
  const sweeper = city ? LOOKS[robot.name as keyof typeof LOOKS] : undefined;
  const factory = city ? "#9ee5c5" : palette[model];
  const color = look.paint === "factory" ? factory : EMPTY.paints.find(p => p.id === look.paint)?.color;
  const trim = { factory: "#f8efdb", signal: "white", founders: "#bd8637", night: "#7bffde", service: "#ffecb0" }[look.paint];
  const y = city || clerk ? 43 : model === "gambler" ? 53 : 65;
  return (
    <svg aria-hidden="true" viewBox="0 0 200 160" className={styles.print}>
      <ellipse cx="100" cy="133" rx="80" ry="15" fill="#d1cec3" />
      <ellipse cx="100" cy="130" rx="80" ry="14" fill="#e9e6dd" />
      <ellipse cx="100" cy="129" rx="58" ry="8" fill="#282418" opacity=".17" />
      <rect x="48" y="98" width="104" height="32" rx="9" fill="#303535" />
      <g transform={`translate(0 ${y})`}>
        <rect x="52" width="96" height={120 - y} rx={model === "gambler" ? 32 : 12} fill={color} stroke="#17171b44" />
        {sweeper ? <g fill={sweeper.accent}><SweeperRoof name={robot.name} /></g> : <>
          <path d="M129 4v-23" stroke="#465151" strokeWidth="4" />
          {clerk ? <rect x="121" y="-32" width="17" height="20" fill="#fff6d7" stroke="#465151" /> :
            <circle cx="129" cy="-22" r="8" fill={factory} />}
        </>}
        <rect x="55" y="6" width="90" height="35" rx="10" fill="#253033" />
        {[85, 115].map(x => <g key={x}>
          <ellipse cx={x} cy="23" rx="5" ry="7" fill="#fffef8" />
          {clerk && <rect x={x - 13} y="12" width="26" height="22" fill="none" stroke="#cfdcda" strokeWidth="2" />}
        </g>)}
        {look.pin !== "none" && <g transform="translate(147 34)" stroke="#ffcf75" strokeWidth="2">
          <circle r="12" fill={look.pin === "inspector" ? "#133555" : "#0a5a47"} />
          {look.pin === "inspector" ? <>
            <circle cx="-1.5" cy="-1.5" r="4" fill="#6addff" />
            <path d="M1 1l5 5" />
          </> : <path d="M-5-6Q-11 3 0 7Q11 3 5-6M-6 0l4 2M6 0L2 2" fill="none" />}
        </g>}
      </g>
      <path stroke={trim} strokeWidth="5" d="M53 113h94" />
      {look.paint !== "factory" && <rect x="77" y="106" width="46" height="16" rx="3" fill="#253033" />}
      {look.paint === "founders" && <text x="100" y="118" textAnchor="middle" fontWeight="bold" fontSize="12" fill={trim}>FE</text>}
      {look.paint === "night" && <path stroke={trim} strokeWidth="3" d="M83 114h34" />}
      {look.paint === "signal" && <path stroke={trim} strokeWidth="6" d="M91 120l8-12M102 120l8-12" />}
      {look.paint === "service" && <path stroke={trim} strokeWidth="4" d="M86 109v10m7 0v-10m7 0v10m7 0v-10m7 0v10" />}
      {sweeper && <path fill={sweeper.bristle} d="M36 117h22l8 16H28zm106 0h22l8 16h-38z" />}
    </svg>
  );
}

export default function RobotPreview({ robot, look }: PreviewProps) {
  const available = useWebgl2();
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  const Model = robot.world === "depot" ? Depot : City;
  const fallback = <Elevation robot={robot} look={look} />;
  const paint = EMPTY.paints.find(item => item.id === look.paint)?.name;
  const pin = EMPTY.pins.find(item => item.id === look.pin)?.name;
  const interactive = available && !failed;
  const onError = () => setFailed(true);
  return (
    <div className={styles.preview}>
      <div role="img" aria-label={`${robot.name}, ${robot.model}. ${paint}. ${look.pin === "none" ? "No accessory" : pin}.`}
        className={styles.stage}>
        {interactive ? (
          <LoadBoundary onError={onError}>
            <Suspense fallback={fallback}>
              <Model robot={robot} look={look} turn={turn} onError={onError} />
            </Suspense>
          </LoadBoundary>
        ) : fallback}
      </div>
      {interactive ? (
        <div role="group" aria-label="Turntable" className={styles.controls}>
          <button type="button" aria-label="Rotate left" onClick={() => setTurn(t => (t - 1) % 8)}>
            <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden="true">
              <path d="M9 14C-1 13 0 5 11 5c12 0 11 8 3 9M17 10l-4 4 5 2" />
            </svg>
          </button>
          <button type="button" aria-label="Reset view" onClick={() => setTurn(0)}>Reset</button>
          <button type="button" aria-label="Rotate right" onClick={() => setTurn(t => (t + 1) % 8)}>
            <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden="true">
              <path transform="translate(22 0) scale(-1 1)" d="M9 14C-1 13 0 5 11 5c12 0 11 8 3 9M17 10l-4 4 5 2" />
            </svg>
          </button>
        </div>
      ) : <span className={styles.notice}>{available === null ? "Front view" : "Static view · 3D unavailable"}</span>}
    </div>
  );
}
