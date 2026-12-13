"use client";

/**
 * The static street town for the M4A street test: board, roads and paint, districts, planting and
 * soft contact shadows. No props and no per-frame work; bins, sweepers, cups, people, the tram and
 * the fountain's jets are drawn by the actors. Lighting and camera come from the scene.
 */
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as T from "three";
import { DOUBLE_SIDED, NO_SHADOW, SHAPES, geometryFor, slabGeometry, type Halo, type Part, type Shape, type Slab } from "./kit";
import { buildTown } from "./layout";

export function Batch({ shape, parts }: { shape: Shape; parts: readonly Part[] }) {
  const mesh = useRef<T.InstancedMesh>(null!);
  useLayoutEffect(() => {
    const o = new T.Object3D(), color = new T.Color();
    parts.forEach(({ at, size, spin, pitch, tilt, color: c }, i) => {
      o.position.set(...at);
      o.scale.set(...size);
      o.rotation.set(pitch, spin, tilt, "YXZ");
      o.updateMatrix();
      mesh.current.setMatrixAt(i, o.matrix);
      mesh.current.setColorAt(i, color.set(c));
    });
    mesh.current.instanceMatrix.needsUpdate = true;
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true;
    mesh.current.computeBoundingSphere();
  }, [parts]);
  return (
    <instancedMesh ref={mesh} args={[geometryFor(shape), undefined, parts.length]} castShadow={!NO_SHADOW.has(shape)} receiveShadow>
      <meshLambertMaterial flatShading side={DOUBLE_SIDED.has(shape) ? T.DoubleSide : T.FrontSide} />
    </instancedMesh>
  );
}

export function Ground({ slabs }: { slabs: readonly Slab[] }) {
  const geometry = useMemo(() => slabGeometry(slabs), [slabs]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} castShadow receiveShadow>
      <meshLambertMaterial vertexColors flatShading />
    </mesh>
  );
}

const QUAD = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

/** A soft, feathered alpha falloff: round for trees and props, a squircle for buildings. */
function softTexture(round: boolean) {
  const n = 64, data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = Math.abs((i + .5) / n * 2 - 1), v = Math.abs((j + .5) / n * 2 - 1);
    const d = round ? Math.hypot(u, v) : Math.pow(u ** 6 + v ** 6, 1 / 6);
    const a = Math.min(1, Math.max(0, (1 - d) / .5)), k = (j * n + i) * 4;
    data[k] = data[k + 1] = data[k + 2] = 255;
    data[k + 3] = Math.round(255 * .6 * a * a * (3 - 2 * a));
  }
  const texture = new T.DataTexture(data, n, n);
  texture.magFilter = texture.minFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function Contact({ items, round }: { items: readonly Halo[]; round: boolean }) {
  const mesh = useRef<T.InstancedMesh>(null!);
  const material = useMemo(() => new T.MeshBasicMaterial({
    color: "#756c5e", map: softTexture(round), transparent: true, depthWrite: false, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  }), [round]);
  useEffect(() => () => { material.map?.dispose(); material.dispose(); }, [material]);
  useLayoutEffect(() => {
    const o = new T.Object3D();
    items.forEach(({ x, y, z, w, d, spin }, i) => {
      o.position.set(x, y, z);
      o.rotation.set(0, spin, 0);
      o.scale.set(w, 1, d);
      o.updateMatrix();
      mesh.current.setMatrixAt(i, o.matrix);
    });
    mesh.current.instanceMatrix.needsUpdate = true;
    mesh.current.computeBoundingSphere();
  }, [items]);
  return <instancedMesh ref={mesh} args={[QUAD, material, items.length]} renderOrder={1} />;
}

export default function Town() {
  // A pure, deterministic layout of a few milliseconds: built once per mount.
  const model = useMemo(() => buildTown(), []);
  const [round, square] = useMemo(() => [model.halos.filter(h => h.round), model.halos.filter(h => !h.round)], [model]);
  return (
    <group name="street-town">
      <Ground slabs={model.slabs} />
      {SHAPES.map(s => model.parts[s].length > 0 && <Batch key={s} shape={s} parts={model.parts[s]} />)}
      <Contact items={square} round={false} />
      <Contact items={round} round />
    </group>
  );
}
