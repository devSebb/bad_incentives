"use client";

import { useRef, useState, type CSSProperties } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { Vector3, type Camera, type Object3D } from "three";
import type { FleetEvent, FleetFrame } from "../../../../lib/worlds/clean-city/fleet";
import { LOOKS } from "./actors/looks";
import type { Pace } from "./playhead";
import { nextTag, tagText, type Tag } from "./tags";
import styles from "./CityMap.module.css";

/** Above the sweeper's roof, so the label never covers the cup or the bin. */
const LIFT = 2.1;
/** Half the widest label and its height, px: how far inside the canvas it is kept. */
const EDGE = { x: 84, top: 18, bottom: 18 };
/** An event this far inside the canvas, px, is worth a label. */
const INSIDE = 8;

const at = new Vector3();
function project(camera: Camera, width: number, height: number): [number, number] {
  at.project(camera);
  return [(at.x + 1) * width / 2, (1 - at.y) * height / 2];
}

/** Where the label goes: over its event, slid along the edge rather than cut off by it. */
function place(el: Object3D, camera: Camera, size: { width: number; height: number }) {
  at.setFromMatrixPosition(el.matrixWorld);
  const [x, y] = project(camera, size.width, size.height);
  const keep = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
  return [keep(x, EDGE.x, size.width - EDGE.x), keep(y, EDGE.top, size.height - EDGE.bottom)];
}

/**
 * One small label over the latest handoff or bin drop in view. Its time is real time while the street
 * plays, so it reads the same at every speed and stays put while paused. Updates React only when the
 * event changes.
 */
export default function CityTag({ getFrame, pace }: { getFrame: () => FleetFrame; pace: () => Pace }) {
  const get = useThree(s => s.get);
  const tag = useRef<Tag | null>(null);
  const [shown, setShown] = useState<{ key: string; event: FleetEvent } | null>(null);

  useFrame((_, dt) => {
    const { camera, size } = get();
    const visible = (event: FleetEvent) => {
      at.set(event.x, 0.3, event.z);
      const [x, y] = project(camera, size.width, size.height);
      return x > INSIDE && x < size.width - INSIDE && y > INSIDE && y < size.height - INSIDE;
    };
    const { playing, smooth } = pace();
    const next = nextTag(tag.current, getFrame(), playing ? Math.min(dt, smooth ? 0.1 : 0.5) : 0, visible);
    const changed = next?.key !== tag.current?.key;
    tag.current = next;
    if (changed) setShown(next && { key: next.key, event: next.event });
  });

  if (!shown) return null;
  const { event } = shown;
  return (
    <Html position={[event.x, LIFT, event.z]} center zIndexRange={[2, 1]} pointerEvents="none" calculatePosition={place}>
      <span key={shown.key} className={styles.tag} data-kind={event.kind} style={{ "--bot": LOOKS[event.name].accent } as CSSProperties}>
        <i /><b>{event.name}</b> {tagText(event)}
      </span>
    </Html>
  );
}
