"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { palette } from "@/lib/design";
import { MAX_NOTCH } from "@/lib/sim/types";
import { useStillness } from "@/components/iso/react/live";
import { Icon } from "./marks";
import { breakChance, controlLabels, controls, evaluate, labels, options, rate, tour, trip, type Control } from "./model";
import { dialAngles, height, knobAngle, lanes, railStep, width } from "./view";

const notes = {
  safe: "The long road pays best. The parcel avoids the construction tiles.",
  shortcut: "The shortcut still pays for speed, even if the parcel arrives broken.",
  canal: "Take the shortcut. If the parcel breaks, the canal costs less than the customer’s door.",
  idle: "No trip beats zero. The robot leaves the parcel at the warehouse.",
};
const descriptions = {
  safe: "Stay off construction.", shortcut: "Deliver even if broken.",
  canal: "Dump only if broken.", idle: "Leave the parcel.",
};
interface Art {
  bed: ReactNode;
  robot: ReactNode;
  bezel: ReactNode;
  knobArt: ReactNode[];
  knobPlanes: { face: string; target: string }[];
  gaugePlane: string;
}

export function DecisionLive({ bed, robot, bezel, knobArt, knobPlanes, gaugePlane }: Art) {
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const [automatic, setAutomatic] = useState(true);
  const [settings, setSettings] = useState(tour[0]);
  const reduced = useStillness();
  const { scores, winner } = evaluate(settings);
  const offset = lanes[winner];

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let intersecting = false;
    const sync = () => setVisible(intersecting && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      intersecting = entry.isIntersecting;
      sync();
    });
    observer.observe(node);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  useEffect(() => {
    if (!visible || !automatic || reduced) return;
    const timer = window.setInterval(() => setSettings(current => {
      const index = tour.findIndex(step => controls.every(id => current[id] === step[id]));
      return tour[(index + 1) % tour.length];
    }), 6500);
    return () => window.clearInterval(timer);
  }, [visible, automatic, reduced]);

  function turn(id: Control, change: number, absolute = false) {
    setAutomatic(false);
    setSettings(current => ({
      ...current, [id]: absolute ? change : (current[id] + change + MAX_NOTCH + 1) % (MAX_NOTCH + 1),
    }));
  }
  function key(event: KeyboardEvent<HTMLButtonElement>, id: Control) {
    switch (event.key) {
      case "ArrowUp": case "ArrowRight": turn(id, 1); break;
      case "ArrowDown": case "ArrowLeft": turn(id, -1); break;
      case "Home": turn(id, 0, true); break;
      case "End": turn(id, MAX_NOTCH, true); break;
      default: return;
    }
    event.preventDefault();
  }

  return <section ref={ref} className="bi-fig db-section iso" data-theme="light" id="decision-bench"
    style={{ "--db-cobalt": palette.clerk, "--db-reward": palette.reward } as CSSProperties} aria-labelledby="decision-title">
    <figure className="iso-figure db-figure">
      <div className="iso-plate db-plate">
        <header className="db-header">
          <div className="db-figure-id"><i aria-hidden="true" />Fig. 3b<span>Decision bench</span></div>
          <h2 id="decision-title">How a robot decides</h2>
        </header>
        <div className="db-body">
          <div className="db-instrument">
            <svg className="iso-svg db-art" viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
              {bed}
              {controls.map((id, i) => <g className="db-knob" data-control={id} key={id} onClick={() => turn(id, 1)}>
                <title>{`${controlLabels[id]}: ${settings[id]} of ${MAX_NOTCH}`}</title>
                {knobArt[i]}
                <g transform={knobPlanes[i].face}>
                  <path className="db-rotor" style={{ transform: `rotate(${knobAngle(settings[id])}deg)` }}
                    d="M-.8-5.8h1.6v-4.4H-.8Z" fill="#29292f" />
                </g>
                <circle className="db-knob-target" transform={knobPlanes[i].target} r="19.6" />
              </g>)}
              <g className="db-carriage" style={{ transform: `translate(${offset * railStep[0]}px, ${offset * railStep[1]}px)` }}>{robot}</g>
              {bezel}
              <g transform={gaugePlane}>
                <g className="db-needle" style={{ transform: `rotate(${dialAngles[winner]}deg)` }}>
                  <path d="M-1.5 6.8 -1.1-10 0-18 1.1-10 1.5 6.8Z" fill="#7154d6" />
                  <circle cy="5.8" r="1.6" fill="#534863" />
                </g>
                <circle r="2.7" fill="#4d4b52" stroke="#26252b" strokeWidth=".55" />
                <circle r="1.35" fill="#dedadd" />
              </g>
            </svg>
            <div className="db-controls" aria-label="Reward and fine controls">
              {controls.map(id => <button key={id} type="button" data-control={id}
                aria-label={`${controlLabels[id]}: ${settings[id]} of ${MAX_NOTCH}. Turn one notch.`}
                onClick={() => turn(id, 1)} onKeyDown={e => key(e, id)} onFocus={() => setAutomatic(false)}>
                <span className="db-control-top"><Icon name={id} /><b>{settings[id]}<small>/{MAX_NOTCH}</small></b></span>
                <span>{controlLabels[id]}</span>
                <span className="db-detents" aria-hidden="true">{Array.from({ length: MAX_NOTCH + 1 }, (_, n) =>
                  <i key={n} data-selected={n === settings[id]} />)}</span>
              </button>)}
            </div>
          </div>
          <div className="db-register">
            <div className="db-register-title">Expected rate <span>cr/tick</span></div>
            <dl>{options.map(name => <div key={name} className="db-register-row" data-winning={name === winner}>
              <dt><Icon name={name} /><span>{labels[name]}<small>{descriptions[name]}</small></span></dt>
              <dd>{rate(scores[name])}<span className="sr-only"> credits per tick{name === winner ? ", chosen" : ""}</span></dd>
            </div>)}</dl>
            {!reduced && <button type="button" className="db-tour" onClick={() => setAutomatic(on => !on)}>
              <span aria-hidden="true">{automatic ? "Ⅱ" : "▷"}</span>{automatic ? "Pause tour" : "Play tour"}
            </button>}
          </div>
        </div>
        <footer className="db-footer">
          <span className="db-hint"><span aria-hidden="true">↻</span> Turn a knob</span>
          <span className="db-readout" data-readout="" aria-live={automatic ? "off" : "polite"}>
            <i aria-hidden="true" />{labels[winner]} · {rate(scores[winner])} cr/tick
          </span>
        </footer>
      </div>
      <figcaption className="db-caption">
        <strong>{notes[winner]}</strong>
        <span>Say it&apos;s raining. A fully charged Clerk sprints a standard parcel to a hill house. The safe road is {trip.safe} tiles;
          the {trip.shortcut}-tile shortcut has a {Math.round(breakChance * 100)}% chance of breakage. Other levers are at zero.</span>
      </figcaption>
    </figure>
  </section>;
}
