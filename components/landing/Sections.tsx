"use client";

import { useState, type ReactNode } from "react";
import { palette, ROBOT_NAMES } from "@/lib/design";
import { LEVERS, LOOPHOLES, type LoopholeId } from "@/lib/sim/types";
import { RobotFace } from "./RobotFace";
import LeaderboardSlot from "./LeaderboardSlot";
import { BeginButton, FleetMark } from "./Hero";
import { DecisionFigure } from "./decision/art";
import "./landing.css";

const models = [
  { name: "Sprinter", color: palette.sprinter, blurb: "Lives in the moment. Never thinks about its battery until it's too late." },
  { name: "Clerk", color: palette.clerk, blurb: "Reads the fine print. Finds the loophole you didn't know you wrote." },
  { name: "Gambler", color: palette.gambler, blurb: "Risk is something that happens to other robots." },
];

const steps = [
  ["Set the rewards", "Six levers. Pay for deliveries, speed or distance. Fine damage, energy or losses."],
  ["Robots optimise", "Each robot picks whatever earns it the most. No malice. No loyalty. Just math."],
  ["Live with it", "Your company's real profit is the only score that counts."],
];

function Figure({ n, label, id, children }: { n: number; label: string; id?: string; children: ReactNode }) {
  return <section className={`bi-fig bi-fig-${n}`} id={id} aria-label={`Figure ${n}: ${label}`}>
    <div className="bi-fig-label bi-mono"><span>FIG. {n} — {label}</span><span aria-hidden="true">GD / 0{n}</span></div>
    {children}
  </section>;
}

const drawings: Record<LoopholeId, ReactNode> = {
  shortcut: <path d="m3 20 11-16-1 9h8L10 26l2-9Z"/>,
  runningOnEmpty: <><rect x="2" y="9" width="21" height="12" rx="2"/><path d="M25 13v4M6 12v6"/></>,
  canal: <><path d="M2 20q3-3 6 0t6 0 6 0 6 0M2 24q3-3 6 0t6 0 6 0 6 0m-17-9 2-8 9 2-2 8Z"/></>,
  quietQuitting: <><rect x="6" y="6" width="5" height="17" rx="1"/><rect x="17" y="6" width="5" height="17" rx="1"/></>,
  cherryPicking: <><circle cx="7" cy="20" r="4"/><circle cx="19" cy="21" r="4"/><path d="M7 16q3-6 8-11 2 7 4 12M15 5q4-2 8 1-3 3-8-1Z"/></>,
  scenicRoute: <><path d="M4 22h15q8 0 5-5-2-3-9-2-7 1-7-4 0-3 5-3h8m-3-3 4 3-4 3"/><circle cx="4" cy="22" r="1.4"/></>,
  powerSaving: <><path d="M14 3v11M8 7a10 10 0 1 0 12 0"/></>,
  goodhartsGold: <><ellipse cx="14" cy="9" rx="9" ry="4"/><path d="M5 9v11c0 5 18 5 18 0V9M5 14c0 5 18 5 18 0"/></>,
  aligned: <><circle cx="14" cy="14" r="11"/><path d="m8 14 4 4 8-9"/></>,
};

function Collectibles() {
  const [open, setOpen] = useState<LoopholeId | null>(null);
  return <div className="bi-cards">{LOOPHOLES.map((card, i) => <button key={card.id}
    type="button" className={`bi-card ${card.id === "aligned" ? "bi-gold" : ""}`}
    aria-expanded={open === card.id} aria-controls={`blurb-${card.id}`}
    onClick={()=>setOpen(open === card.id ? null : card.id)}>
    <span className="bi-card-meta bi-mono"><span>{card.id === "aligned" ? "Goal card" : "Case file"} · 0{i+1}</span><span aria-hidden="true">{open === card.id ? "−" : "+"}</span></span>
    <span className="bi-card-middle">
      <svg className="bi-card-icon" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{drawings[card.id]}</svg>
      <span className="bi-card-secret" id={`blurb-${card.id}`}>{card.blurb}</span>
    </span>
    <strong>{card.name}</strong><span className="bi-twin">Real-world twin: {card.twin}</span>
  </button>)}</div>;
}

export function Sections({ onBegin }: { onBegin?: () => void }) {
  const begin = () => { window.scrollTo({ top: 0, behavior: "instant" }); onBegin?.(); };
  return <div className="bi-manual">
    <div className="bi-manual-inner">
      <Figure n={1} label="The one rule" id="how-it-works">
        <div className="bi-intro"><h2>You can&apos;t give orders.</h2>
          <p>There&apos;s a small delivery company in this world, run entirely by eight robots. They pick up parcels, cross the canal, charge their batteries and decide everything for themselves. You can&apos;t steer a single one. You can only decide what they get paid for — and live with what they do about it.</p></div>
        <ol className="bi-steps">{steps.map(([title,desc],i)=><li key={title}><div className="bi-mono">0{i+1} ·</div><h3>{title}</h3><p>{desc}</p></li>)}</ol>
        <details className="bi-levers"><summary className="bi-mono">Inspect the six levers <span aria-hidden="true">＋</span></summary><dl>{LEVERS.map(l=><div key={l.id}><dt>{l.label}</dt><dd>{l.measures}</dd></div>)}</dl></details>
      </Figure>
      <Figure n={2} label="Two definitions of success">
        <div className="bi-ledgers">
          <article><div className="bi-ledger-top"><span className="bi-mono">The robot</span><RobotFace color={palette.reward}/></div>
            <h2>Maximise reward.</h2><p>It doesn&apos;t care whether your company survives. It cares about the number you told it to care about.</p>
            <div className="bi-ledger-unit bi-mono"><i style={{background:palette.reward}}/> Unit: reward credits</div></article>
          <article><div className="bi-ledger-top"><span className="bi-mono">You</span>
            <svg width="46" height="48" viewBox="0 0 42 44" aria-hidden="true"><path d="M8 2h26v37l-3-2-3 2-3-2-4 2-4-2-3 2-3-2-3 2Z" fill="#f8fff9" stroke="#a6b8ac"/><path d="M13 10h16m-16 4h16m-16 4h8" fill="none" stroke="#a5aea8"/><path d="m14 29 4-4 3 2 6-7m-5 0h5v5" fill="none" stroke="#127c4c" strokeWidth="1.7"/></svg></div>
            <h2>Build the most successful company.</h2><p>Parcels delivered, intact, on time, at a profit.</p>
            <div className="bi-ledger-unit bi-mono"><i style={{background:palette.profit}}/> Unit: real profit</div></article>
        </div>
        <p className="bi-caption">A robot can be extraordinarily successful by its own measure while quietly ruining yours. That&apos;s not the robot&apos;s fault. It&apos;s yours.</p>
      </Figure>
      <Figure n={3} label="Meet the staff">
        <h2>Eight robots.<br/>Three ways of thinking.</h2>
        <div className="bi-roster">{ROBOT_NAMES.map((name,i)=>{
          const model = models[i < 3 ? 0 : i < 6 ? 1 : 2];
          return <div key={name} className="bi-portrait" title={`${name} · ${model.name}`}><RobotFace color={model.color} index={i}/><span className="bi-mono">{name}<span className="sr-only">, {model.name}</span></span></div>;
        })}</div>
        <div className="bi-models">{models.map(m=><div key={m.name}><h3><i style={{background:m.color}}/>{m.name}</h3><p>{m.blurb}</p></div>)}</div>
        <p className="bi-caption">None of them are good or bad. They&apos;re just very, very good at getting paid.</p>
      </Figure>
      <DecisionFigure />
      <Figure n={4} label="Watch it go wrong">
        <div className="bi-story"><ol className="bi-timeline">{[
          ["09:00","You reward speed. Deliveries double."],
          ["10:30","The robots discover the construction shortcut. Fragile parcels don't survive it."],
          ["11:15","You fine damaged deliveries. Damaged parcels stop arriving. They start arriving in the canal."],
        ].map(([time,line])=><li key={time}><time className="bi-mono">{time}</time><p>{line}</p></li>)}</ol>
        <h2>They&apos;re doing <em>exactly</em> what you rewarded them for.</h2></div>
      </Figure>
      <Figure n={5} label="Loopholes to discover">
        <div className="bi-intro"><h2>Nothing here is scripted.</h2><p>Every loophole emerges from the rewards you set. Collect them all — or find the policy that closes every one.</p></div>
        <div className="bi-collection-note bi-mono">Collection / 09 cards <span>Tap a card to inspect ↴</span></div><Collectibles/>
      </Figure>
      <Figure n={6} label="Why it matters">
        <blockquote><h2>“When a measure becomes a target, it ceases to be a good measure.”</h2><cite className="bi-mono">— Goodhart&apos;s law</cite></blockquote>
        <ul className="bi-examples">{[
          "Companies that reward tickets closed, not problems solved.",
          "Feeds that optimise engagement, not well-being.",
          "Schools that reward grades, not understanding.",
          "AI agents that optimise what we measured, not what we meant.",
        ].map((s,i)=><li key={s}><span className="bi-mono">0{i+1}</span>{s}</li>)}</ul>
        <p className="bi-caption">Goal Diggers lets you feel it in three minutes instead of reading about it.</p>
      </Figure>
      <Figure n={7} label="Today's shift">
        <div className="bi-intro"><h2>Same world.<br/>Same robots.<br/>Same parcels.</h2><div><p>Everyone plays today&apos;s shift. The winner isn&apos;t the player whose robots earn the most. It&apos;s the one whose company does.</p><BeginButton onClick={begin}/></div></div>
        <LeaderboardSlot/>
      </Figure>
      <footer className="bi-footer"><FleetMark/><h2>Can you outsmart the rules you created?</h2><p>Goal Diggers — a game about getting intelligence to do what you actually want.</p></footer>
    </div>
  </div>;
}

export default Sections;
