"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import type { CupMode, Name, StreetFrame } from "../../../../lib/worlds/clean-city/street";
import { BOT_COLOURS } from "./story";
import styles from "./StreetDemo.module.css";

const NAMES: readonly Name[] = ["Olive", "Basil"];
const CUP_SLOTS = 12;
const at = (x: number, z: number) => `translate(${x.toFixed(2)} ${z.toFixed(2)})`;

/** Plan geometry, in map units. The hopper tag sits clear above the sweeper, so its initial stays readable. */
export const BOT_RADIUS = 0.62;
export const HOPPER_Y = -1.22;
export const HOPPER_HEIGHT = 0.56;
const HOPPER_PAD = 0.34, HOPPER_CHAR = 0.22;

export type PlanLayout = {
  bots: { name: Name; x: number; z: number }[];
  /** Cups on the road or under a brush, drawn where they are. */
  loose: { id: number; x: number; z: number; mode: CupMode }[];
  /** Cups riding in a hopper (carrying or tipping), tagged above their sweeper until the bin accepts them. */
  hoppers: { name: Name; x: number; z: number; cups: number[] }[];
};

/** Where the plan draws everything in a frame. Every cup the frame still holds is drawn exactly once. */
export function planLayout(frame: StreetFrame): PlanLayout {
  const bots = frame.robots.map(r => ({ name: r.name, x: r.x, z: r.z }));
  const held = new Map<Name, number[]>();
  const loose: PlanLayout["loose"] = [];
  for (const cup of frame.cups) {
    if (cup.mode === "carried" && cup.by && bots.some(b => b.name === cup.by)) held.set(cup.by, [...(held.get(cup.by) ?? []), cup.id]);
    else loose.push({ id: cup.id, x: cup.x, z: cup.z, mode: cup.mode });
  }
  const hoppers = bots.flatMap(b => {
    const cups = held.get(b.name);
    return cups ? [{ name: b.name, x: b.x, z: b.z, cups }] : [];
  });
  return { bots, loose, hoppers };
}

export const hopperLabel = (cups: readonly number[]) => cups.map(id => `#${id}`).join(" ");
const hopperWidth = (label: string) => HOPPER_PAD + label.length * HOPPER_CHAR;

type PlanProps = {
  getFrame: () => StreetFrame;
  /** Adds a redraw to the demo's clock; returns its removal. */
  register: (draw: () => void) => () => void;
};

/**
 * The lighter view, for browsers without WebGL: the working street from above,
 * in the map's own coordinates (x east, z south). Redrawn from the same frames
 * as the 3D street, by attribute, without React updates. Layers, bottom to top:
 * sweepers, loose cups, then hopper tags.
 */
export default function StreetPlan({ getFrame, register }: PlanProps) {
  const bots = useRef<Partial<Record<Name, SVGGElement | null>>>({});
  const hoppers = useRef<Partial<Record<Name, SVGGElement | null>>>({});
  const cups = useRef<(SVGGElement | null)[]>([]);

  useEffect(() => {
    const draw = () => {
      const layout = planLayout(getFrame());
      for (const bot of layout.bots) bots.current[bot.name]?.setAttribute("transform", at(bot.x, bot.z));
      for (const name of NAMES) {
        const tag = hoppers.current[name];
        if (!tag) continue;
        const hopper = layout.hoppers.find(h => h.name === name);
        tag.setAttribute("visibility", hopper ? "visible" : "hidden");
        if (!hopper) continue;
        tag.setAttribute("transform", at(hopper.x, hopper.z));
        tag.setAttribute("data-cups", hopper.cups.join(" "));
        const label = hopperLabel(hopper.cups), text = tag.querySelector("text");
        if (text && text.textContent !== label) {
          text.textContent = label;
          const width = hopperWidth(label);
          tag.querySelector("rect")?.setAttribute("x", (-width / 2).toFixed(3));
          tag.querySelector("rect")?.setAttribute("width", width.toFixed(3));
        }
      }
      cups.current.forEach((slot, i) => {
        if (!slot) return;
        const cup = layout.loose[i];
        slot.setAttribute("visibility", cup ? "visible" : "hidden");
        if (!cup) return;
        slot.setAttribute("transform", at(cup.x, cup.z));
        slot.setAttribute("data-mode", cup.mode);
        const label = slot.querySelector("text");
        if (label && label.textContent !== String(cup.id)) label.textContent = String(cup.id);
      });
    };
    draw();
    return register(draw);
  }, [getFrame, register]);

  const blank = hopperWidth("#0");
  return (
    <svg className={styles.plan} viewBox="-10 -5.6 20 11.2" aria-hidden="true">
      {/* Boulevard at z = 0, cross streets at x = −7, 0, 7. */}
      <rect x={-10} y={-1.1} width={20} height={2.2} className={styles.planRoad} />
      {[-7, 0, 7].map(x => <rect key={x} x={x - 1.1} y={-5.6} width={2.2} height={11.2} className={styles.planRoad} />)}
      <line x1={0} y1={-1.1} x2={0} y2={1.1} className={styles.planLine} />
      <text x={-3.5} y={-2.3} className={styles.planLabel}>Café Row</text>
      <text x={3.5} y={-2.3} className={styles.planLabel}>Market Square</text>
      <text x={0} y={-1.5} className={styles.planNote}>ward line</text>
      {[-8.2, 8.2].map(x => (
        <g key={x} transform={at(x, 3)}>
          <rect x={-0.45} y={-0.45} width={0.9} height={0.9} rx={0.18} className={styles.planBin} />
          <text y={1.35} className={styles.planNote}>bin</text>
        </g>
      ))}
      <g data-layer="sweepers">
        {NAMES.map(name => (
          <g key={name} ref={el => { bots.current[name] = el; }} className={styles.planBot} style={{ "--bot": BOT_COLOURS[name] } as CSSProperties}>
            <circle r={BOT_RADIUS} />
            <text y={0.22}>{name[0]}</text>
          </g>
        ))}
      </g>
      <g data-layer="cups">
        {Array.from({ length: CUP_SLOTS }, (_, i) => (
          <g key={i} ref={el => { cups.current[i] = el; }} visibility="hidden" className={styles.planCup}>
            <circle r={0.26} />
            <text y={-0.48}>{""}</text>
          </g>
        ))}
      </g>
      <g data-layer="hoppers">
        {NAMES.map(name => (
          <g key={name} ref={el => { hoppers.current[name] = el; }} visibility="hidden" className={styles.planHopper} data-sweeper={name}>
            <line x1={0} y1={-BOT_RADIUS} x2={0} y2={HOPPER_Y + HOPPER_HEIGHT / 2} />
            <rect x={-blank / 2} y={HOPPER_Y - HOPPER_HEIGHT / 2} width={blank} height={HOPPER_HEIGHT} rx={0.16} />
            <text y={HOPPER_Y + 0.13}>{""}</text>
          </g>
        ))}
      </g>
    </svg>
  );
}
