"use client";

import type { ReactNode } from "react";
import AccountLink from "../account/AccountLink";
import GarageLink from "../garage/GarageLink";
import Depot from "./Depot";
import "./landing.css";

export function FleetMark() {
  return <svg width="31" height="30" viewBox="0 0 32 30" fill="none" aria-hidden="true">
    <path d="M14.5 8V5.5l4-2" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/>
    <circle cx="19.5" cy="3" r="2" fill="currentColor"/>
    <rect x="3" y="8" width="26" height="18" rx="5" fill="currentColor"/>
    <rect x="8" y="13" width="5" height="6" rx="1.5" fill="var(--background)"/>
    <rect x="19" y="13" width="5" height="6" rx="1.5" fill="var(--background)"/>
    <path d="M7 26v2m18-2v2" stroke="currentColor" strokeWidth="4" strokeLinecap="round"/>
  </svg>;
}

export function BeginButton({ onClick }: { onClick?: () => void }) {
  return <button type="button" className="bi-begin" onClick={onClick}>Begin shift <span aria-hidden="true">→</span></button>;
}

export function Hero({ onBegin, stage, worldSelector }: { onBegin?: () => void; stage?: ReactNode; worldSelector?: ReactNode }) {
  return <section className="bi-hero" id="top" aria-labelledby="bi-title" data-fallback={stage == null}>
    <div className="bi-stage">{stage ?? <Depot />}</div>
    <header className="bi-mast">
      <div className="bi-brand"><FleetMark /><span>Goal Diggers</span></div>
      {worldSelector}
      <div className="bi-mast-tools">
        <AccountLink />
        <GarageLink world="depot" />
      </div>
    </header>
    <div className="bi-hero-overlay"><div className="bi-hero-copy">
      <p className="bi-mono bi-eyebrow"><span aria-hidden="true" className="bi-rule" /> A game about bad incentives</p>
      <h1 id="bi-title">Goal <em>Diggers</em></h1>
      <p className="bi-pitch">You don&apos;t control the robots.<br />You control what they get rewarded for.</p>
      <p className="bi-goal">Set the rewards. Watch eight robots exploit them. Run the most profitable shift of the day.</p>
      <div className="bi-actions"><BeginButton onClick={onBegin} /><a href="#how-it-works">How to play <span aria-hidden="true">↓</span></a></div>
      <p className="bi-live"><span className="bi-signal" aria-hidden="true"><i/><i/><i/></span>8 robots online · About 3 minutes at 2× speed</p>
    </div></div>
  </section>;
}

export default Hero;
