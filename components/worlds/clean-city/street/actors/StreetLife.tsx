"use client";

import { useMemo, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { type Clock, FOUNTAIN, fountainPoint, frac, lerp, patrol, TRAM, tramPoles, WALKERS } from "./layout";
import { fountainParts, materials, TRAM_ROOF, tramParts, walkerParts } from "./models";

type Props = { clock: RefObject<Clock>; reducedMotion: boolean };
/** Background life follows playback time and holds still for reduced motion. None of it is scored. */
const lifeTime = (clock: Clock, reducedMotion: boolean) => (reducedMotion ? 0 : clock.time);

const STRIDE = (Math.PI * 2) / 0.34;
const N = WALKERS.length;

function Walkers({ clock, reducedMotion }: Props) {
  const parts = useMemo(() => walkerParts(), []);
  const mats = useMemo(() => materials(), []);
  const legs = useRef<T.InstancedMesh>(null!), bodies = useRef<T.InstancedMesh>(null!);
  const heads = useRef<T.InstancedMesh>(null!), hair = useRef<T.InstancedMesh>(null!);
  const k = useRef({ base: new T.Matrix4(), m: new T.Matrix4(), r: new T.Matrix4(), color: new T.Color() });

  useFrame(() => {
    const c = clock.current;
    if (!c.frame) return;
    const w = k.current, t = lifeTime(c, reducedMotion);
    if (!bodies.current.instanceColor) {
      WALKERS.forEach((p, i) => {
        bodies.current.setColorAt(i, w.color.set(p.coat));
        heads.current.setColorAt(i, w.color.set(p.skin));
        hair.current.setColorAt(i, w.color.set(p.hair));
        legs.current.setColorAt(i * 2, w.color.set(p.legs));
        legs.current.setColorAt(i * 2 + 1, w.color);
      });
    }
    WALKERS.forEach((p, i) => {
      const pose = patrol(p.route, t), gait = reducedMotion ? 0 : pose.gait;
      const swing = Math.sin(pose.stride * STRIDE) * 0.5 * gait;
      const bob = Math.abs(Math.cos(pose.stride * STRIDE)) * 0.018 * gait;
      const sway = reducedMotion || pose.moving ? 0 : 0.035 * Math.sin(t * 1.3 + i * 1.7);
      w.base.makeTranslation(pose.x, bob, p.z).multiply(w.r.makeRotationY(pose.heading)).multiply(w.r.makeRotationZ(sway));
      bodies.current.setMatrixAt(i, w.base);
      w.m.copy(w.base).multiply(w.r.makeTranslation(0, 0.62, 0))
        .multiply(w.r.makeRotationY(reducedMotion ? 0 : 0.25 * Math.sin(t * 0.7 + i * 2.1) * (pose.moving ? 0.3 : 1)))
        .multiply(w.r.makeTranslation(0, -0.62, 0));
      heads.current.setMatrixAt(i, w.m);
      hair.current.setMatrixAt(i, w.m);
      for (const side of [-1, 1]) {
        w.m.copy(w.base).multiply(w.r.makeTranslation(side * 0.05, 0.27, 0)).multiply(w.r.makeRotationX(side * swing));
        legs.current.setMatrixAt(i * 2 + (side > 0 ? 1 : 0), w.m);
      }
    });
    for (const mesh of [legs.current, bodies.current, heads.current, hair.current]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  });

  return (
    <group name="Walkers">
      <instancedMesh ref={legs} args={[parts.leg, mats.tint, N * 2]} frustumCulled={false} castShadow />
      <instancedMesh ref={bodies} args={[parts.body, mats.tint, N]} frustumCulled={false} castShadow />
      <instancedMesh ref={heads} args={[parts.head, mats.tint, N]} frustumCulled={false} castShadow />
      <instancedMesh ref={hair} args={[parts.hair, mats.tint, N]} frustumCulled={false} />
    </group>
  );
}

const POLE_DOWN = 0.07, POLE_UP = 0.42;
function Tram({ clock, reducedMotion }: Props) {
  const parts = useMemo(() => tramParts(), []);
  const mats = useMemo(() => materials(), []);
  const root = useRef<T.Group>(null!), west = useRef<T.Group>(null!), east = useRef<T.Group>(null!);

  useFrame(() => {
    const c = clock.current;
    if (!c.frame) return;
    const t = lifeTime(c, reducedMotion), pose = patrol(TRAM.route, t), poles = tramPoles(pose);
    root.current.position.set(pose.x, 0, TRAM.z);
    root.current.rotation.x = reducedMotion || !pose.moving ? 0 : 0.006 * Math.sin(t * 3.1);
    west.current.rotation.z = lerp(POLE_DOWN, POLE_UP, poles.west);
    east.current.rotation.z = lerp(POLE_DOWN, POLE_UP, poles.east);
  });

  return (
    <group ref={root} name="Tram" position={[TRAM.route.stops[0].x, 0, TRAM.z]}>
      <mesh geometry={parts.body} material={mats.life} castShadow receiveShadow />
      {/* Each pole is mounted near the middle and points to one end; the trailing one is up. */}
      <group position={[0.35, TRAM_ROOF + 0.08, -0.1]} rotation-y={Math.PI}>
        <group ref={west}><mesh geometry={parts.pole} material={mats.life} castShadow /></group>
      </group>
      <group position={[-0.35, TRAM_ROOF + 0.08, 0.1]}>
        <group ref={east}><mesh geometry={parts.pole} material={mats.life} castShadow /></group>
      </group>
    </group>
  );
}

const DROPS = 7;
function Fountain({ clock, reducedMotion }: Props) {
  const parts = useMemo(() => fountainParts(), []);
  const mats = useMemo(() => materials(), []);
  const drops = useRef<T.InstancedMesh>(null!), ripples = useRef<T.InstancedMesh>(null!);
  const k = useRef({ m: new T.Matrix4(), s: new T.Matrix4() });

  useFrame(() => {
    const c = clock.current;
    if (!c.frame) return;
    const t = lifeTime(c, reducedMotion), { m: mat, s: scale } = k.current;
    for (let jet = 0; jet < FOUNTAIN.jets; jet++) {
      for (let i = 0; i < DROPS; i++) {
        const p = fountainPoint(jet, frac(t * 0.8 + i / DROPS + jet * 0.137));
        drops.current.setMatrixAt(jet * DROPS + i, mat.makeTranslation(p.x, p.y, p.z));
      }
      const end = fountainPoint(jet, 1), a = frac(t * 0.9 + jet * 0.29), s = 0.07 + 0.11 * a;
      mat.makeTranslation(end.x, FOUNTAIN.poolY + 0.006, end.z).multiply(scale.makeScale(s, 1, s));
      ripples.current.setMatrixAt(jet, mat);
    }
    drops.current.instanceMatrix.needsUpdate = true;
    ripples.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <group name="Fountain jets">
      <mesh geometry={parts.stream} material={mats.water} renderOrder={1} />
      <instancedMesh ref={drops} args={[parts.drop, mats.drop, FOUNTAIN.jets * DROPS]} frustumCulled={false} />
      <instancedMesh ref={ripples} args={[parts.ripple, mats.ripple, FOUNTAIN.jets]} frustumCulled={false} renderOrder={2} />
    </group>
  );
}

/** Walkers on the sidewalks, a tram on the north street and the fountain's jets. */
export default function StreetLife(props: Props) {
  return (
    <group name="Street life">
      <Walkers {...props} />
      <Tram {...props} />
      <Fountain {...props} />
    </group>
  );
}
