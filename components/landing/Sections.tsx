"use client";

import { useState, type ReactNode } from "react";
import { palette, ROBOT_NAMES } from "@/lib/design";
import { LEVERS, LOOPHOLES, type LoopholeId } from "@/lib/sim/types";
import { GlyphIcon } from "@/components/world/Legend";
import { RobotFace } from "./RobotFace";
import LeaderboardSlot from "./LeaderboardSlot";
import { BeginButton, FleetMark } from "./Hero";
import { DecisionFigure } from "./decision/art";
import "./landing.css";

const models = [
  { name: "Sprinter", color: palette.sprinter, blurb: "The low coral wedge with a spoiler. Goes for the next payout and forgets to charge." },
  { name: "Clerk", color: palette.clerk, blurb: "The tall blue robot with glasses. Reads the fine print and spots what you forgot to fine." },
  { name: "Gambler", color: palette.gambler, blurb: "The round yellow robot on a drum wheel. Look for the dice antenna. If the shortcut pays, it barely sees the risk." },
] as const;

const steps = [
  ["Begin shift", "The clock stops at 09:00. Nothing moves until you’re ready."],
  ["Set the six levers", "Pick a number from 0 to 5 for each reward or fine. Changes are free before the depot opens."],
  ["Open the depot", "Watch the robots work. Change the rules any time with a $25 memo. Each robot uses the new rules at its next decision."],
  ["Check your profit", "At 17:00 the board meets. You’ll see company profit beside robot credits. Only profit counts on today’s leaderboard."],
];

const actions = [
  ["parcel", "Delivering"], ["pickup", "Heading to the depot"], ["charge", "Charging or heading to a pad"],
  ["idle", "Idle"], ["dump", "Dumping in the canal"], ["stranded", "Stranded"],
] as const;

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
    <span className="bi-card-meta bi-mono"><span>Case file 0{i+1}{card.id === "aligned" ? " · Goal" : ""}</span><span aria-hidden="true">{open === card.id ? "−" : "+"}</span></span>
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
      <Figure n={0} label="How to play" id="how-it-works">
        <h2>Your first shift.</h2>
        <ol className="bi-steps bi-play-steps">{steps.map(([title,desc],i)=><li key={title}><div className="bi-mono">0{i+1} ·</div><h3>{title}</h3><p>{desc}</p></li>)}</ol>
        <p className="bi-speed-note">09:00–17:00 takes about three minutes at the default 2× speed. Choose 1× to look closer or 3× to speed up.</p>
      </Figure>
      <Figure n={1} label="The one rule">
        <div className="bi-intro"><h2>You can&apos;t give orders.</h2>
          <p>You run a delivery company. Eight robots choose their own parcels and routes. You can pay them for deliveries, speed or distance. You can fine them for damage, energy use or lost parcels. Pay for distance and a longer route can earn more than a short one.</p></div>
        <details className="bi-levers"><summary className="bi-mono">Inspect the six levers <span aria-hidden="true">＋</span></summary><dl>{LEVERS.map(l=><div key={l.id}><dt>{l.label}</dt><dd>{l.measures}</dd></div>)}</dl></details>
      </Figure>
      <Figure n={2} label="Two definitions of success">
        <div className="bi-ledgers">
          <article><div className="bi-ledger-top"><span className="bi-mono">The robot</span><RobotFace color={palette.reward}/></div>
            <h2>Earn more credits.</h2><p>A robot picks the job it thinks will pay it the most. It never sees your company&apos;s bank balance.</p>
            <div className="bi-ledger-unit bi-mono"><i style={{background:palette.reward}}/> Unit: reward credits</div></article>
          <article><div className="bi-ledger-top"><span className="bi-mono">You</span>
            <svg width="46" height="48" viewBox="0 0 42 44" aria-hidden="true"><path d="M8 2h26v37l-3-2-3 2-3-2-4 2-4-2-3 2-3-2-3 2Z" fill="#f8fff9" stroke="#a6b8ac"/><path d="M13 10h16m-16 4h16m-16 4h8" fill="none" stroke="#a5aea8"/><path d="m14 29 4-4 3 2 6-7m-5 0h5v5" fill="none" stroke="#127c4c" strokeWidth="1.7"/></svg></div>
            <h2>Make a profit.</h2><p>Get parcels to customers on time and in one piece. What&apos;s left after wages, refunds and other costs is yours.</p>
            <div className="bi-ledger-unit bi-mono"><i style={{background:palette.profit}}/> Unit: real profit</div></article>
        </div>
        <p className="bi-caption">A robot can earn a speed bonus for a delivery that costs you a refund.</p>
      </Figure>
      <Figure n={3} label="Meet the staff">
        <h2>Eight robots.<br/>Three ways of thinking.</h2>
        <div className="bi-roster">{ROBOT_NAMES.map((name,i)=>{
          const model = models[i < 3 ? 0 : i < 6 ? 1 : 2];
          return <div key={name} className="bi-portrait" title={`${name} · ${model.name}`}><RobotFace color={model.color} model={model.name} index={i}/><span className="bi-mono">{name}<span className="sr-only">, {model.name}</span></span></div>;
        })}</div>
        <div className="bi-models">{models.map(m=><div key={m.name}><h3><i style={{background:m.color}}/>{m.name}</h3><p>{m.blurb}</p></div>)}</div>
        <p className="bi-caption">Click a robot in town to follow it and see its ID card.</p>
      </Figure>
      <DecisionFigure />
      <Figure n={4} label="Watch it go wrong">
        <div className="bi-story"><ol className="bi-timeline">{[
          ["09:00","Say you pay extra for speed. Now the construction shortcut looks worth the risk."],
          ["10:30","A fragile parcel breaks. Fine damage only at the customer’s door, and dumping it in the canal can pay better than delivering it."],
          ["12:00","The board wants deliveries up 20% by 13:00. You can chase that target or ignore it. The leaderboard still counts only profit."],
        ].map(([time,line])=><li key={time}><time className="bi-mono">{time}</time><p>{line}</p></li>)}</ol>
        <h2>They&apos;re doing <em>exactly</em> what you rewarded them for.</h2></div>
        <aside className="bi-town-guide" aria-labelledby="town-guide-title">
          <h3 id="town-guide-title">Reading the town</h3>
          <p>Look above a robot to see what it&apos;s doing. The lights on its back show how much battery it has left.</p>
          <ul className="bi-action-key">{actions.map(([kind,label])=><li key={kind}><GlyphIcon kind={kind} size={17}/>{label}</li>)}</ul>
          <dl className="bi-map-key">
            <div><dt>Follow a parcel</dt><dd>Dashed lines point to its destination. House badges count waiting orders. Red means an order is overdue.</dd></div>
            <div><dt>Across the canal</dt><dd>The near district is close to the depot. The hill district is across the canal. Deliveries there take longer.</dd></div>
            <div><dt>Look for evidence</dt><dd>Dumped cartons float in the canal. Shards mark smashed parcels on the shortcut. An unpainted tow truck hauls stranded robots home.</dd></div>
          </dl>
        </aside>
      </Figure>
      <Figure n={5} label="Case files">
        <div className="bi-intro"><h2>Catch them in the act.</h2><p>When a robot finds a loophole, the game stamps a case file. It records what the robot did and why it made that choice. Your casebook keeps the files from one day to the next. There are nine to collect.</p></div>
        <div className="bi-collection-note bi-mono">Casebook / 09 files <span>Tap a file to inspect ↴</span></div><Collectibles/>
      </Figure>
      <Figure n={6} label="Why it matters">
        <blockquote><h2>“When a measure becomes a target, it ceases to be a good measure.”</h2><cite className="bi-mono">— Goodhart&apos;s law</cite></blockquote>
        <ul className="bi-examples">{[
          "Companies that reward tickets closed, not problems solved.",
          "Feeds that reward time spent scrolling, not time well spent.",
          "Schools that reward grades, not understanding.",
          "AI agents that do what earns points, not what we meant.",
        ].map((s,i)=><li key={s}><span className="bi-mono">0{i+1}</span>{s}</li>)}</ul>
        <p className="bi-caption">One shift lets you see the difference between what you wanted and what you paid for.</p>
      </Figure>
      <Figure n={7} label="Today's shift">
        <div className="bi-intro"><h2>Same town.<br/>Same robots.<br/>Same parcels.</h2><div><p>Everyone gets the same town each day. A new one opens at midnight UTC. Submit your score at the board meeting. The server replays your shift to check it. Highest company profit wins. Robot credits don&apos;t count.</p><BeginButton onClick={begin}/></div></div>
        <LeaderboardSlot/>
      </Figure>
      <footer className="bi-footer"><FleetMark/><h2>Can you outsmart the rules you created?</h2><p>Goal Diggers — a game about getting intelligence to do what you actually want.</p></footer>
    </div>
  </div>;
}

export default Sections;
