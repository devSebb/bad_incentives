import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type V3 = readonly [number, number, number];
const ZERO: V3 = [0, 0, 0], ONE: V3 = [1, 1, 1];

// Material props are not fiber-owned nodes. Each committed canvas takes one lease;
// dispose releases Three's renderer listeners and allows a later mount to upload again.
export function materialOwners(list: () => readonly T.Material[]) {
  let owners = 0;
  return function retain() {
    owners++;
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      if (--owners === 0) for (const material of list()) material.dispose();
    };
  };
}

/** Collects painted, transformed parts and merges them into one geometry. Takes ownership of each source. */
export class Kit {
  private parts: T.BufferGeometry[] = [];
  add(source: T.BufferGeometry, color: string, at: V3 = ZERO, rot: V3 = ZERO, scale: V3 = ONE) {
    const g = source.index ? source.toNonIndexed() : source.clone();
    source.dispose();
    for (const key of Object.keys(g.attributes)) if (key !== "position" && key !== "normal") g.deleteAttribute(key);
    g.applyMatrix4(new T.Matrix4().compose(
      new T.Vector3(...at), new T.Quaternion().setFromEuler(new T.Euler(...rot)), new T.Vector3(...scale)));
    const c = new T.Color(color), n = g.attributes.position.count, rgb = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { rgb[i * 3] = c.r; rgb[i * 3 + 1] = c.g; rgb[i * 3 + 2] = c.b; }
    g.setAttribute("color", new T.BufferAttribute(rgb, 3));
    this.parts.push(g);
    return this;
  }
  box(w: number, h: number, d: number, r: number, color: string, at: V3 = ZERO, rot: V3 = ZERO, segments = 2) {
    return this.add(r > 0 ? new RoundedBoxGeometry(w, h, d, segments, r) : new T.BoxGeometry(w, h, d), color, at, rot);
  }
  cyl(top: number, bottom: number, h: number, color: string, at: V3 = ZERO, rot: V3 = ZERO, segments = 16) {
    return this.add(new T.CylinderGeometry(top, bottom, h, segments), color, at, rot);
  }
  ball(r: number, color: string, at: V3 = ZERO, scale: V3 = ONE, rot: V3 = ZERO, w = 16, h = 10) {
    return this.add(new T.SphereGeometry(r, w, h), color, at, rot, scale);
  }
  build() {
    const g = mergeGeometries(this.parts);
    this.parts.forEach((p) => p.dispose());
    this.parts = [];
    if (!g) throw new Error("Could not merge model parts");
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}
