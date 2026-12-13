"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { PAVE, POST_LAMP, STATION_POSTS as POSTS } from "../town/map";
import { BINS, type Clock, TAU } from "./layout";

/** A sweeper counts as docked this close to a bin approach. */
const DOCK = 0.9;
const IDLE = new T.Color("#d9cfae"), LIVE = new T.Color("#3fd07c");

/**
 * The service stations' lights: the lamp on each post and an outline round its bay. Both are pale while the
 * bay is free and breathe green while a sweeper charges there. Reads the frame, never the wall clock.
 */
export default function Stations({ clock, reducedMotion }: { clock: RefObject<Clock>; reducedMotion: boolean }) {
  const parts = useMemo(() => ({ lamp: new T.SphereGeometry(0.085, 16, 10), glow: bayOutline() }), []);
  const mats = useMemo(() => BINS.map(() => ({
    lamp: new T.MeshBasicMaterial({ color: IDLE, toneMapped: false }),
    glow: new T.MeshBasicMaterial({ color: LIVE, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
  })), []);
  useEffect(() => () => {
    parts.lamp.dispose(); parts.glow.dispose();
    mats.forEach((m) => { m.lamp.dispose(); m.glow.dispose(); });
  }, [parts, mats]);
  const glows = useRef<(T.Mesh | null)[]>([]);

  useFrame(() => {
    const { frame, time } = clock.current;
    if (!frame) return;
    BINS.forEach(({ approach }, i) => {
      const live = frame.robots.some((r) => r.status === "charging" && Math.hypot(r.x - approach.x, r.z - approach.z) < DOCK);
      const pulse = reducedMotion ? 1 : 0.75 + 0.25 * Math.sin(time * TAU * 0.5);
      mats[i].lamp.color.copy(IDLE).lerp(LIVE, live ? pulse : 0);
      mats[i].glow.opacity = live ? 0.85 * pulse : 0;
      const glow = glows.current[i];
      if (glow) glow.visible = live;
    });
  });

  return (
    <group name="Service stations">
      {BINS.map(({ approach }, i) => (
        <group key={i}>
          <mesh geometry={parts.lamp} material={mats[i].lamp} position={[POSTS[i].x, PAVE + POST_LAMP - 0.04, POSTS[i].z]} />
          <mesh ref={(v) => { glows.current[i] = v; }} geometry={parts.glow} material={mats[i].glow}
            position={[approach.x, 0.018, approach.z]} visible={false} renderOrder={2} />
        </group>
      ))}
    </group>
  );
}

/** A flat rectangular outline just outside the painted bay. */
function bayOutline() {
  const w = 1.94, d = 1.82, t = 0.07, shape = new T.Shape(), hole = new T.Path();
  const rect = (path: T.Path, x: number, y: number) => path.moveTo(-x, -y).lineTo(x, -y).lineTo(x, y).lineTo(-x, y).closePath();
  rect(shape, w / 2, d / 2);
  rect(hole, w / 2 - t, d / 2 - t);
  shape.holes.push(hole);
  return new T.ShapeGeometry(shape).rotateX(-Math.PI / 2);
}
