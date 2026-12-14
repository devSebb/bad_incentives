"use client";

import { useMemo, useRef, useState, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import {
  clamp01, type Clock, collected, type Cup, cupPool, drawnBy, follow, frac, handoffCounts, lerp, type Name, smooth, type StreetEvent, TAU,
} from "./layout";
import { COBALT, CUP, cupParts, materials } from "./models";

const BITS = 5, PUFFS = 4, PIPS = 5;
const BIT_COLORS = ["#fbf8f0", "#d8c3a0", COBALT, "#efe6d2", "#c9c6bd"].map((c) => new T.Color(c));

type Track = {
  x: number; z: number; gx: number; gz: number; grime: number; tip: number; lying: boolean; mode: Cup["mode"] | null;
  yaw: number; dirX: number; dirZ: number; speed: number; born: number; seen: boolean; clean: boolean;
};
/** Deterministic per-cup scatter, so the same cup always has the same litter around it. */
const hash = (id: number, k: number) => frac(Math.sin(id * 12.9898 + k * 78.233) * 43758.5453);

/**
 * Street and pushed cups at the frame's x/z. A cup tips over once it has been pushed and skids on
 * its side with a little dust; paper bits and a grimy patch mark the spot until a sweeper collects
 * the cup. A cup that has been handed off wears a ring with one pip per handoff.
 */
export default function Cups({ clock, reducedMotion }: { clock: RefObject<Clock>; reducedMotion: boolean }) {
  const parts = useMemo(() => cupParts(), []);
  const mats = useMemo(() => materials(), []);
  const cups = useRef<T.InstancedMesh>(null!), stains = useRef<T.InstancedMesh>(null!);
  const bits = useRef<T.InstancedMesh>(null!), puffs = useRef<T.InstancedMesh>(null!);
  const rings = useRef<T.InstancedMesh>(null!), pips = useRef<T.InstancedMesh>(null!);
  // Instances allocated per mesh. It grows before the street outgrows it, so a cup is never left undrawn.
  const [pool, setPool] = useState(() => cupPool(0));
  const tracks = useRef(new Map<number, Track>());
  const counted = useRef<{ events: readonly StreetEvent[] | null; length: number; counts: Map<number, number> }>(
    { events: null, length: -1, counts: new Map() });
  const k = useRef({
    m: new T.Matrix4(), r: new T.Matrix4(), p: new T.Vector3(), q: new T.Quaternion(), s: new T.Vector3(), e: new T.Euler(),
  });

  useFrame(() => {
    const c = clock.current, f = c.frame;
    if (!f) return;
    // Give the litter its instance colours before the first draw, so its shader includes them.
    if (!bits.current.instanceColor) for (let i = 0; i < pool * BITS; i++) bits.current.setColorAt(i, BIT_COLORS[i % BIT_COLORS.length]);
    const t = c.time, dt = c.dt, still = reducedMotion, snap = c.snap || still, w = k.current;
    const room = cupPool(f.cups.length, pool);
    if (room !== pool) setPool(room);
    if (c.snap) tracks.current.clear();
    const memo = counted.current;
    if (memo.events !== f.events || memo.length !== f.events.length) {
      memo.events = f.events; memo.length = f.events.length; memo.counts = handoffCounts(f.events);
    }
    const counts = memo.counts, names = new Set<Name>(f.robots.map((r) => r.name));
    for (const tr of tracks.current.values()) tr.seen = false;
    let nc = 0, nd = 0, nr = 0, np = 0;
    const put = (mesh: T.InstancedMesh, i: number) => mesh.setMatrixAt(i, w.m);

    for (const cup of f.cups) {
      let tr = tracks.current.get(cup.id);
      if (!tr) {
        tr = { x: cup.x, z: cup.z, gx: cup.x, gz: cup.z, grime: c.snap ? 1 : 0, tip: 0, lying: false, mode: null, yaw: hash(cup.id, 1) * TAU,
          dirX: 0, dirZ: 1, speed: 0, born: c.snap ? -Infinity : t, seen: true, clean: false };
        tracks.current.set(cup.id, tr);
      }
      tr.seen = true;
      // A cup in a hopper, or being swept into one, is drawn by that sweeper; the spot it left is clean.
      tr.clean = collected(cup, names);
      if (drawnBy(cup, names, still) !== "street" || nc >= pool) continue;
      const dx = cup.x - tr.x, dz = cup.z - tr.z, dist = Math.hypot(dx, dz), jump = dist > 2;
      if (dist > 1e-4 && !jump) { tr.dirX = dx / dist; tr.dirZ = dz / dist; }
      if (dt > 0) tr.speed = follow(tr.speed, jump ? 0 : dist / dt, 10, dt);
      tr.x = cup.x; tr.z = cup.z; tr.gx = cup.x; tr.gz = cup.z;
      const handoffs = counts.get(cup.id) ?? 0, pushed = cup.mode === "pushed";
      tr.lying = tr.lying || pushed || handoffs > 0;
      tr.tip = snap ? (tr.lying ? 1 : 0) : follow(tr.tip, tr.lying ? 1 : 0, 14, dt);
      // Knocked over broadside to the brush that takes it, then turning a little as it skids.
      const pusher = pushed ? f.robots.find((r) => r.name === cup.by) : undefined;
      if (pusher && tr.mode !== "pushed") tr.yaw = pusher.heading + (cup.id % 2 ? 0.2 : -0.2);
      else if (pushed && !jump) tr.yaw += dist * 0.5 * (cup.id % 2 ? 1 : -1);
      tr.mode = cup.mode;

      // Upright on its base, or on its side, skidding with a slight wobble.
      // A pause can land exactly on the spawn frame. A new cup must already be visible then.
      const grow = still ? 1 : lerp(0.75, 1, smooth((t - tr.born) / 0.25)), wobble = pushed && !still ? 0.08 * Math.sin(t * 19 + cup.id) : 0;
      const tip = smooth(tr.tip), angle = tip * (Math.PI / 2 - CUP.lean);
      w.m.makeTranslation(cup.x, lerp(CUP.h / 2, CUP.lieY, tip) * grow, cup.z);
      w.m.multiply(w.r.makeRotationY(tr.yaw));
      w.m.multiply(w.r.makeRotationZ(angle));
      w.m.multiply(w.r.makeRotationX(wobble));
      w.m.multiply(w.r.makeTranslation(0, -CUP.h / 2 * grow, 0));
      w.m.multiply(w.r.makeScale(grow, grow, grow));
      put(cups.current, nc++);

      // Small dust puffs where a skidding cup scrapes the road, drifting out to either side.
      if (pushed && !still && tr.speed > 0.05) {
        const px = -tr.dirZ, pz = tr.dirX;
        for (let i = 0; i < PUFFS; i++) {
          const a = frac(t * 2.4 + i / PUFFS + cup.id * 0.31), side = (i % 2 ? 1 : -1) * (0.22 + a * 0.3), back = 0.05 - a * 0.12;
          w.p.set(cup.x + tr.dirX * back + px * side, 0.03 + a * 0.12, cup.z + tr.dirZ * back + pz * side);
          w.s.setScalar(0.085 * Math.sin(a * Math.PI));
          w.m.compose(w.p, w.q.identity(), w.s);
          put(puffs.current, nd++);
        }
      }

      // Handed off: a ring around the cup, one pip per handoff.
      if (handoffs > 0) {
        w.m.makeTranslation(cup.x, 0.012, cup.z);
        put(rings.current, nr++);
        for (let i = 0; i < Math.min(handoffs, PIPS); i++) {
          const a = -Math.PI / 2 + (i - (Math.min(handoffs, PIPS) - 1) / 2) * 0.42;
          w.m.makeTranslation(cup.x + Math.cos(a) * 0.445, 0.03, cup.z + Math.sin(a) * 0.445);
          put(pips.current, np++);
        }
      }
    }

    // Litter around each cup on the street; it fades once the cup is collected or binned.
    let ns = 0, nb = 0;
    for (const [id, tr] of tracks.current) {
      const goal = !tr.seen || tr.clean ? 0 : 1;
      tr.grime = snap ? goal : follow(tr.grime, goal, goal ? 3 : 4.5, dt);
      if (!tr.seen && tr.grime < 0.01) { tracks.current.delete(id); continue; }
      if (tr.grime < 0.01 || ns >= pool) continue;
      const g = smooth(clamp01(tr.grime));
      w.m.makeTranslation(tr.gx, 0.008, tr.gz);
      w.m.multiply(w.r.makeRotationY(hash(id, 2) * TAU));
      w.m.multiply(w.r.makeScale(g * (0.85 + 0.3 * hash(id, 3)), 1, g * (0.75 + 0.3 * hash(id, 4))));
      put(stains.current, ns++);
      for (let i = 0; i < BITS; i++) {
        const a = (i / BITS) * TAU + hash(id, 10 + i) * 1.1, r = 0.3 + 0.24 * hash(id, 20 + i);
        w.e.set(0, hash(id, 30 + i) * TAU, (hash(id, 40 + i) - 0.5) * 0.3);
        w.q.setFromEuler(w.e);
        w.p.set(tr.gx + Math.cos(a) * r, 0.006, tr.gz + Math.sin(a) * r);
        w.s.setScalar(g * (0.7 + 0.6 * hash(id, 50 + i)));
        w.m.compose(w.p, w.q, w.s);
        bits.current.setMatrixAt(nb, w.m);
        bits.current.setColorAt(nb++, BIT_COLORS[(id + i) % BIT_COLORS.length]);
      }
    }

    for (const [mesh, n] of [[cups.current, nc], [puffs.current, nd], [rings.current, nr], [pips.current, np],
      [stains.current, ns], [bits.current, nb]] as const) {
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (bits.current.instanceColor) bits.current.instanceColor.needsUpdate = true;
  });

  return (
    <group name="Cups">
      <instancedMesh ref={cups} args={[parts.cup, mats.paper, pool]} frustumCulled={false} castShadow receiveShadow />
      <instancedMesh ref={stains} args={[parts.stain, mats.stain, pool]} frustumCulled={false} renderOrder={1} />
      <instancedMesh ref={bits} args={[parts.bit, mats.bit, pool * BITS]} frustumCulled={false} receiveShadow />
      <instancedMesh ref={puffs} args={[parts.puff, mats.dust, pool * PUFFS]} frustumCulled={false} />
      <instancedMesh ref={rings} args={[parts.ring, mats.marker, pool]} frustumCulled={false} renderOrder={2} />
      <instancedMesh ref={pips} args={[parts.pip, mats.pip, pool * PIPS]} frustumCulled={false} />
    </group>
  );
}
