"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { BINS, type Clock, follow, lastEvent, nearestBin, smooth } from "./layout";
import { LOOKS } from "./looks";
import { BIN, binParts, materials } from "./models";

const OPEN = 1.55, POP_SECONDS = 0.7, RING_SECONDS = 1.1;

/**
 * The two municipal bins, mouths towards their street approaches. A lid opens for a sweeper that
 * arrives carrying a cup or tips at it; a completed bin drop gives a small squash and a ring in
 * that sweeper's colour.
 */
export default function Bins({ clock, reducedMotion }: { clock: RefObject<Clock>; reducedMotion: boolean }) {
  const parts = useMemo(() => binParts(), []);
  const mats = useMemo(() => materials(), []);
  // Ring colours change per drop, so each mount owns its two ring materials.
  const rings = useMemo(() => BINS.map(() => new T.MeshBasicMaterial({
    transparent: true, opacity: 0, depthWrite: false, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  })), []);
  useEffect(() => () => rings.forEach((m) => m.dispose()), [rings]);
  const bodies = useRef<(T.Group | null)[]>([]), lids = useRef<(T.Group | null)[]>([]);
  const pulses = useRef<(T.Mesh | null)[]>([]);
  const lidAngle = useRef(BINS.map(() => 0));

  useFrame(() => {
    const c = clock.current, f = c.frame;
    if (!f) return;
    const t = c.time, still = reducedMotion, snap = c.snap || still;
    BINS.forEach((bin, i) => {
      const body = bodies.current[i], lid = lids.current[i], pulse = pulses.current[i];
      if (!body || !lid || !pulse) return;
      const ev = lastEvent(f.events, t, (e) => e.kind === "bin" && nearestBin(e.x, e.z) === i);
      const age = ev ? t - ev.time : Infinity;
      let open = age < 0.9;
      for (const r of f.robots) {
        const near = Math.hypot(r.x - bin.approach.x, r.z - bin.approach.z);
        const carrying = f.cups.some((cp) => cp.mode === "carried" && cp.by === r.name);
        if ((r.action === "tip" && nearestBin(r.x, r.z) === i && near < 2.5) || (carrying && near < 1.8)) open = true;
      }
      lidAngle.current[i] = snap ? (open ? 1 : 0) : follow(lidAngle.current[i], open ? 1 : 0, open ? 7 : 4, c.dt);
      const pop = !still && age < POP_SECONDS ? age / POP_SECONDS : 1;
      const squash = 0.05 * Math.sin(pop * Math.PI * 2.5) * (1 - pop), flap = 0.18 * Math.sin(pop * Math.PI * 3) * (1 - pop);
      lid.rotation.x = -(lidAngle.current[i] * OPEN + flap);
      body.scale.set(1 - squash * 0.5, 1 + squash, 1 - squash * 0.5);
      const ring = age < RING_SECONDS && ev ? age / RING_SECONDS : 1;
      pulse.visible = ring < 1;
      if (ev && ring < 1) {
        rings[i].color.set(LOOKS[ev.name].ring);
        rings[i].opacity = 0.55 * (1 - ring);
        pulse.scale.setScalar(still ? 1.1 : 0.75 + 0.6 * smooth(ring));
      }
    });
  });

  return (
    <group name="Bins">
      {BINS.map((bin, i) => (
        <group key={i} position={[bin.x, 0, bin.z]}>
          <group ref={(v) => { bodies.current[i] = v; }} rotation-y={bin.yaw}>
            <mesh geometry={parts.body} material={mats.enamel} castShadow receiveShadow />
            <group ref={(v) => { lids.current[i] = v; }} position={[0, BIN.lidY, BIN.lidHinge]}>
              <mesh geometry={parts.lid} material={mats.enamel} castShadow />
            </group>
          </group>
          <mesh ref={(v) => { pulses.current[i] = v; }} geometry={parts.ring} material={rings[i]} position-y={0.014} visible={false} renderOrder={2} />
        </group>
      ))}
    </group>
  );
}
