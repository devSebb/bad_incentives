"use client";

import { memo, useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { useLook } from "../../../../../lib/garage/useGarage";
import Hull from "./Hull";
import {
  arcPoint, BINS, BRUSH_SPIN, clamp, clamp01, type Clock, type Cup, drawnBy, follow, frac, hopperLift, hopperLip, hopperSlot,
  lastEvent, lerp, type Name, nearestBin, progressBetween, RIG, smooth, statusLook, TAU, toLocal, toWorld, wrapAngle,
} from "./layout";
import { LOOKS } from "./looks";
import { AMBER, BIN, cupParts, materials, sweeperMaterials, sweeperParts } from "./models";

const SLOTS = 6;
/** Share of the tip (by the cup's own progress towards the bin) spent tilting before it leaves the lip. */
const LAUNCH = 0.35;
const HANDOFF_SECONDS = 1.4, BIN_SECONDS = 1.8;
const DIM = new T.Color("#5b4a2c"), LIT = new T.Color(AMBER), GO = new T.Color("#7df0a0");
const STATUS_HUE = { charge: GO, fault: new T.Color("#ff4b3a"), tow: LIT } as const;
const xyz = (v: readonly [number, number, number]): [number, number, number] => [v[0], v[1], v[2]];

type Motion = {
  x: number; z: number; heading: number; speed: number; wheel: number; spin: number;
  lift: number; yaw: number; tilt: number; brush: number; open: number; gaze: number; pitch: number; droop: number;
  /** Where each cup the brush is sweeping in started, in this sweeper's frame. */
  intake: Map<number, { x: number; z: number }>;
};
const fresh = (): Motion => ({
  x: NaN, z: NaN, heading: 0, speed: 0, wheel: 0, spin: 0, lift: 0, yaw: 0, tilt: 0, brush: 0, open: 1, gaze: 0, pitch: 0, droop: 0,
  intake: new Map(),
});

type Props = { name: Name; clock: RefObject<Clock>; reducedMotion: boolean; city: boolean };

// Only the hull subscribes to fittings. An equip never replaces the live rig or resets motion.
const EquippedHull = memo(function EquippedHull({ name }: { name: Name }) {
  const look = useLook("clean-city", name);
  return <Hull name={name} look={look} />;
});

/**
 * One street sweeper. Position, heading, action and the cups it holds come straight from the frame;
 * this draws how that looks. The brushes spin and drop to the road to sweep or push. A cup the brush
 * sweeps in rides up over the cab into the raised hopper as the simulation draws it in. At a bin the
 * hopper rises clear of the cab, turns to the bin and tilts, and the cup drops in as the simulation
 * carries it there. The face and beacon react to this sweeper's own handoffs and bin drops, and to a
 * special state: charging, stalled or towed.
 */
export default function Sweeper({ name, clock, reducedMotion, city }: Props) {
  const parts = useMemo(() => sweeperParts(name), [name]);
  const own = useMemo(() => sweeperMaterials(name), [name]);
  useEffect(() => () => {
    own.beacon.dispose();
    own.eye.dispose();
  }, [own]);
  const mats = useMemo(() => materials(), []);
  const cup = useMemo(() => cupParts().cup, []);
  const look = LOOKS[name];
  const root = useRef<T.Group>(null!), body = useRef<T.Group>(null!), antenna = useRef<T.Group>(null!);
  const lift = useRef<T.Group>(null!), swivel = useRef<T.Group>(null!), tilt = useRef<T.Group>(null!);
  const pistons = useRef<T.Mesh>(null!), brushL = useRef<T.Mesh>(null!), brushR = useRef<T.Mesh>(null!);
  const axleF = useRef<T.Mesh>(null!), axleR = useRef<T.Mesh>(null!);
  const eyeL = useRef<T.Mesh>(null!), eyeR = useRef<T.Mesh>(null!), happy = useRef<T.Mesh>(null!);
  const dust = useRef<T.InstancedMesh>(null!), flyer = useRef<T.Mesh>(null!);
  const slots = useRef<(T.Mesh | null)[]>([]);
  const motion = useRef<Motion>(fresh());
  const scratch = useRef({ m: new T.Matrix4(), q: new T.Quaternion(), p: new T.Vector3(), s: new T.Vector3() });

  useFrame(() => {
    const c = clock.current, f = c.frame;
    if (!f) return;
    const bot = f.robots.find((r) => r.name === name);
    flyer.current.visible = false;
    root.current.visible = !!bot;
    if (!bot) return;
    const t = c.time, dt = c.dt, still = reducedMotion, snap = c.snap || still, state = statusLook(bot.status);
    // First frame or a replay: take the frame as it is, with nothing in progress.
    if (c.snap || !Number.isFinite(motion.current.x)) motion.current = Object.assign(fresh(), { x: bot.x, z: bot.z, heading: bot.heading });
    const s = motion.current;

    // Travel. The simulation eases position and heading itself, so both are used as given.
    const moved = Math.hypot(bot.x - s.x, bot.z - s.z);
    const ahead = (bot.x - s.x) * Math.sin(bot.heading) + (bot.z - s.z) * Math.cos(bot.heading);
    if (dt > 0) s.speed = follow(s.speed, moved / dt, 10, dt);
    if (moved < 1) s.wheel = (s.wheel + (ahead < 0 ? -moved : moved) / RIG.wheelR) % TAU;
    const turn = dt > 0 ? wrapAngle(bot.heading - s.heading) / dt : 0;
    s.x = bot.x; s.z = bot.z; s.heading = bot.heading;
    root.current.position.set(bot.x, 0, bot.z);
    root.current.rotation.y = bot.heading;
    const moving = s.speed > 0.05;

    // Cups this sweeper draws: in its hopper, or still on the street while its brush sweeps them in.
    const present = new Set<Name>(f.robots.map((r) => r.name));
    const held = f.cups.filter((cp) => drawnBy(cp, present, still) === name).sort((a, b) => a.id - b.id);
    for (const cp of held) {
      if (cp.mode === "street" && !s.intake.has(cp.id)) s.intake.set(cp.id, toLocal(bot.heading, cp.x - bot.x, cp.z - bot.z));
    }
    for (const id of s.intake.keys()) if (!held.some((cp) => cp.id === id && cp.mode === "street")) s.intake.delete(id);

    // Events this sweeper completed: a handoff earns a shrug and a glance back, a bin drop a beam.
    const ev = lastEvent(f.events, t, (e) => e.name === name);
    const age = ev ? t - ev.time : Infinity;
    const handoff = ev?.kind === "handoff" && age < HANDOFF_SECONDS ? age : -1;
    const binned = ev?.kind === "bin" && age < BIN_SECONDS ? age : -1;

    // Hopper: up on its pistons while holding a cup; to tip it rises clear of the cab, turns to the
    // bin and tilts; then the reverse.
    const tipping = bot.action === "tip";
    const busy = tipping || Math.abs(s.yaw) > 0.25 || s.tilt > 0.1;
    const holding = held.length > 0;
    s.lift = snap ? hopperLift(holding, tipping) : follow(s.lift, hopperLift(holding, busy), 9, dt);
    const bin = BINS[nearestBin(bot.x, bot.z)];
    const toBin = toLocal(bot.heading, bin.x - bot.x, bin.z - bot.z);
    const yawGoal = tipping ? Math.atan2(toBin.x, toBin.z) : 0, raised = s.lift > RIG.hopper.tipping * 0.8;
    s.yaw = snap ? yawGoal : s.yaw + wrapAngle(yawGoal - s.yaw) * ((tipping ? raised : s.tilt < 0.2) && dt > 0 ? 1 - Math.exp(-11 * dt) : 0);
    const tiltGoal = tipping && (snap || (raised && Math.abs(wrapAngle(yawGoal - s.yaw)) < 0.35)) ? 1 : 0;
    s.tilt = snap ? tiltGoal : follow(s.tilt, tiltGoal, 9, dt);
    lift.current.position.y = RIG.bodyTop + s.lift;
    swivel.current.rotation.y = s.yaw;
    tilt.current.rotation.x = s.tilt * RIG.hopper.tip;
    pistons.current.visible = s.lift > 0.01;
    pistons.current.scale.y = Math.max(0.001, s.lift);

    // Each held cup: riding up from the brush, sitting in the hopper, or (tipping) sliding to the
    // lip and then dropping into the bin. Progress is the cup's own simulated position.
    const H = RIG.hopper, slotY = H.floor, origin = { y: RIG.bodyTop + s.lift, z: H.z };
    let launched: { cup: Cup; u: number } | null = null;
    for (let i = 0; i < SLOTS; i++) {
      const mesh = slots.current[i], cp: Cup | undefined = held[i];
      if (!mesh) continue;
      mesh.visible = false;
      if (!cp) continue;
      const slot = hopperSlot(i, held.length);
      const start = s.intake.get(cp.id);
      if (cp.mode === "street") {
        // Swept in: the simulation draws the cup from the street to the sweeper's centre. (With
        // reduced motion `drawnBy` leaves it to the street layer until it is carried.)
        if (!start) continue;
        const u = progressBetween(toLocal(bot.heading, cp.x - bot.x, cp.z - bot.z), start, { x: 0, z: 0 });
        const p = arcPoint({ x: start.x, y: 0.02 - origin.y, z: start.z - origin.z }, { x: slot.x, y: slotY + slot.y, z: slot.z }, u, 1.1);
        // A cup that was knocked over earlier (handed off) is picked up off its side.
        const lying = f.events.some((e) => e.kind === "handoff" && e.cupId === cp.id);
        mesh.position.set(p.x, p.y + (lying ? 0.2 * (1 - smooth(u * 3)) : 0), p.z);
        mesh.rotation.set(-Math.sin(u * Math.PI) * 0.9, slot.yaw * u, lying ? (1 - smooth(u * 2)) * (Math.PI / 2 - 0.1) : 0);
        mesh.scale.setScalar(lerp(1, slot.scale, u));
        mesh.visible = true;
        continue;
      }
      if (cp.mode !== "carried") continue;
      const u = tipping ? progressBetween(cp, bin.approach, bin) : 0;
      if (!still && tipping && u >= LAUNCH) {
        if (!launched) launched = { cup: cp, u: (u - LAUNCH) / (1 - LAUNCH) };
        continue;
      }
      const rattle = still || !moving ? 0 : 0.04 * Math.sin(t * 13 + i);
      mesh.position.set(slot.x, slotY + slot.y, slot.z + s.tilt * 0.12);
      mesh.rotation.set(s.tilt * 0.35 + rattle, slot.yaw, rattle * 0.5);
      mesh.scale.setScalar(slot.scale);
      mesh.visible = true;
    }
    if (launched) {
      const lip = hopperLip(s.lift, s.yaw, s.tilt), w = toWorld(bot.heading, lip.x, lip.z);
      const mouth = { x: bin.x + (bin.approach.x - bin.x) * 0.08, y: BIN.mouthY, z: bin.z + (bin.approach.z - bin.z) * 0.08 };
      const u = launched.u, p = arcPoint({ x: bot.x + w.x, y: lip.y, z: bot.z + w.z }, mouth, u, 0.4);
      const scale = hopperSlot(0, 1).scale * (u > 0.7 ? 1 - smooth((u - 0.7) / 0.3) * 0.85 : 1);
      flyer.current.position.set(p.x, p.y, p.z);
      flyer.current.rotation.set(0.6 + u * 2.4, bot.heading + s.yaw, 0.5);
      flyer.current.scale.setScalar(scale);
      flyer.current.visible = true;
    }

    // Street brushes: they spin while sweeping or pushing and sit down on the road to do it.
    const boost = s.intake.size > 0 ? 1.5 : 1;
    s.spin = (s.spin + (still ? 0 : BRUSH_SPIN[bot.action] * boost * dt)) % TAU;
    brushL.current.rotation.y = s.spin;
    brushR.current.rotation.y = -s.spin;
    const down = bot.action === "sweep" || bot.action === "push" ? 1 : bot.action === "approach" ? 0.6 : 0;
    s.brush = snap ? down : follow(s.brush, down, 6, dt);
    brushL.current.position.y = brushR.current.position.y = (1 - s.brush) * 0.06;
    axleF.current.rotation.x = axleR.current.rotation.x = s.wheel;

    // Body language.
    const hop = !still && binned >= 0 && binned < 0.5 ? 0.085 * Math.sin((binned / 0.5) * Math.PI) : 0;
    const shrug = !still && handoff >= 0 && handoff < 0.7 ? 0.07 * Math.sin(handoff * 22) * (1 - handoff / 0.7) : 0;
    body.current.position.y = (still || !moving ? 0 : 0.012 * Math.abs(Math.sin(t * 15))) + hop;
    body.current.rotation.z = (still ? 0 : clamp(-turn * 0.025, -0.06, 0.06)) + shrug;
    s.pitch = snap ? state?.pitch ?? 0 : follow(s.pitch, state?.pitch ?? 0, 5, dt);
    s.droop = snap ? state?.droop ?? 0 : follow(s.droop, state?.droop ?? 0, 4, dt);
    body.current.rotation.x = s.pitch;
    const nod = handoff >= 0 ? Math.sin(handoff * 18) * (1 - handoff / HANDOFF_SECONDS) : 0;
    let swayX = 0, swayZ = 0;
    if (!still && look.sway === "whip") {
      swayX = -0.1 * Math.min(s.speed, 1.5) + (moving ? 0.06 : 0.02) * Math.sin(t * 6.3) + 0.14 * nod;
      swayZ = (moving ? 0.05 : 0.02) * Math.sin(t * 4.1 + 1);
    } else if (!still && look.sway === "sprout") {
      swayX = 0.06 * Math.sin(t * 1.7) - 0.05 * Math.min(s.speed, 1.5);
      swayZ = 0.1 * Math.sin(t * 2.3) + 0.12 * nod;
    } else if (!still) {
      swayX = -0.03 * Math.min(s.speed, 1.5) + 0.06 * nod;
      swayZ = moving ? 0.025 * Math.sin(t * 9) : 0;
    }
    antenna.current.rotation.x = swayX + s.droop;
    antenna.current.rotation.z = swayZ;

    // Face: eyes follow the cup it is after; on a handoff they half-close and glance back at the
    // cup it just passed on; after a bin drop they become happy arcs.
    const lookAt = handoff >= 0 && ev ? f.cups.find((cp) => cp.id === ev.cupId) ?? ev
      : bot.target !== null ? f.cups.find((cp) => cp.id === bot.target) : undefined;
    let gaze = 0;
    if (lookAt) {
      const l = toLocal(bot.heading, lookAt.x - bot.x, lookAt.z - bot.z), d = Math.hypot(l.x, l.z);
      if (d > 0.05) gaze = clamp(l.x / d, -1, 1) * 0.055;
    }
    const mood = state ? state.eyes : handoff >= 0 ? 0.55 : bot.action === "push" ? 0.62 : bot.action === "sweep" ? 0.75 : bot.action === "carry" ? 1.06 : 1;
    s.open = snap ? mood : follow(s.open, mood, 14, dt);
    s.gaze = snap ? gaze : follow(s.gaze, gaze, 10, dt);
    const blink = look.blink, b = frac((t + blink.offset) / blink.every) * blink.every;
    const lid = still || b > 0.16 ? 1 : 1 - 0.92 * Math.sin((b / 0.16) * Math.PI);
    const frown = bot.action === "push" && handoff < 0 ? 0.22 : 0;
    const joyful = binned >= 0 && !state;
    happy.current.visible = joyful;
    for (const [eye, side] of [[eyeL.current, -1], [eyeR.current, 1]] as const) {
      eye.visible = !joyful;
      eye.position.x = side * RIG.eye.x + s.gaze;
      eye.scale.y = Math.max(0.08, s.open * lid);
      eye.rotation.z = side * frown;
    }
    happy.current.position.y = RIG.eye.y + (still ? 0 : 0.01 * Math.sin(t * 9));

    // Roof beacon: turns while working, flashes amber for a handoff and green for a bin drop. A special
    // state takes it over: breathing green on charge, red when stalled, amber under tow.
    let glow = bot.action === "idle" ? 0.15 : still ? 0.85 : 0.55 + 0.45 * Math.max(0, Math.sin(t * 7.5));
    let hue = LIT;
    if (state) {
      hue = STATUS_HUE[state.beacon];
      glow = still ? 1 : 0.55 + 0.45 * Math.sin(t * state.flash * TAU);
    } else if (binned >= 0) { hue = GO; glow = still || Math.sin(binned * 16) > 0 ? 1 : 0.35; }
    else if (handoff >= 0 && handoff < 0.8) glow = still || Math.sin(handoff * 20) > 0 ? 1 : 0.3;
    own.beacon.color.copy(DIM).lerp(hue, glow);

    // Grit kicked up at the brushes.
    const k = scratch.current, sweeping = !still && (bot.action === "sweep" || bot.action === "push");
    dust.current.count = sweeping ? 6 : 0;
    if (sweeping) {
      for (let i = 0; i < 6; i++) {
        const side = i < 3 ? -1 : 1, a = frac(t * 1.8 + i / 3 + (side > 0 ? 0.17 : 0));
        k.p.set(side * (RIG.brush.x + 0.18 + a * 0.14), 0.04 + a * 0.16, RIG.brush.z - 0.08 - a * 0.26);
        k.s.setScalar(0.07 * Math.sin(a * Math.PI) * (0.6 + 0.4 * clamp01(s.speed)));
        k.m.compose(k.p, k.q.identity(), k.s);
        dust.current.setMatrixAt(i, k.m);
      }
      dust.current.instanceMatrix.needsUpdate = true;
    }
  });

  const H = RIG.hopper;
  return (
    <>
      <group ref={root} name={`${name} sweeper`}>
        <mesh geometry={parts.blob} material={mats.blob} position={[0, 0.006, 0.04]} scale={[0.74, 1, 0.86]} />
        <group ref={body}>
          {city ? <EquippedHull name={name} /> : <mesh geometry={parts.body} material={mats.enamel} castShadow receiveShadow />}
          <mesh geometry={parts.visor} material={mats.visor} />
          <mesh ref={eyeL} geometry={parts.eye} material={own.eye} position={[-RIG.eye.x, RIG.eye.y, RIG.eye.z]} />
          <mesh ref={eyeR} geometry={parts.eye} material={own.eye} position={[RIG.eye.x, RIG.eye.y, RIG.eye.z]} />
          <mesh ref={happy} geometry={parts.happy} material={own.eye} position={[0, RIG.eye.y, RIG.eye.z]} visible={false} />
          <mesh geometry={parts.beacon} material={own.beacon} position={xyz(look.beacon)} />
          <group ref={antenna} position={xyz(look.antenna)}>
            <mesh geometry={parts.antenna} material={mats.enamel} castShadow />
          </group>
          <mesh ref={pistons} geometry={parts.pistons} material={mats.enamel} position={[0, RIG.bodyTop, H.z]} visible={false} />
          <group ref={lift} position={[0, RIG.bodyTop, H.z]}>
            <group ref={swivel}>
              <group ref={tilt} position-z={H.d / 2}>
                <group position-z={-H.d / 2}>
                  <mesh geometry={parts.hopper} material={mats.enamel} castShadow receiveShadow />
                  {Array.from({ length: SLOTS }, (_, i) => (
                    <mesh key={i} ref={(v) => { slots.current[i] = v; }} geometry={cup} material={mats.paper} visible={false} castShadow />
                  ))}
                </group>
              </group>
            </group>
          </group>
          <mesh ref={brushL} geometry={parts.brush} material={mats.matte} position={[-RIG.brush.x, 0, RIG.brush.z]} castShadow />
          <mesh ref={brushR} geometry={parts.brush} material={mats.matte} position={[RIG.brush.x, 0, RIG.brush.z]} castShadow />
          <mesh ref={axleF} geometry={parts.axle} material={mats.enamel} position={[0, RIG.wheelR, RIG.axleZ]} castShadow />
          <mesh ref={axleR} geometry={parts.axle} material={mats.enamel} position={[0, RIG.wheelR, -RIG.axleZ]} castShadow />
        </group>
        <instancedMesh ref={dust} args={[parts.puff, mats.dust, 6]} frustumCulled={false} />
      </group>
      <mesh ref={flyer} geometry={cup} material={mats.paper} visible={false} castShadow />
    </>
  );
}
