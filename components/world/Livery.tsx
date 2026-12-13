import { useEffect, useMemo } from "react";
import * as T from "three";
import type { Paint, Pin } from "../../lib/garage";
import { Kit } from "./kit";

export const finishes = {
  factory: null,
  signal: { enamel: "#007ce7", shade: "#073877", trim: "#ffffff" },
  founders: { enamel: "#fff2cf", shade: "#775125", trim: "#d9962e" },
  night: { enamel: "#283039", shade: "#121922", trim: "#69ffd0" },
  service: { enamel: "#de341c", shade: "#891f1b", trim: "#ffecb0" },
};

// Factory geometry belongs to the fleet cache. Keep only the current custom shell per mount,
// not a permanent cache of every robot × paint × fitting ever tried on.
export function useShell<Id extends string>(make: (id: Id, paint: Paint) => T.BufferGeometry, id: Id, paint: Paint) {
  const shell = useMemo(() => make(id, paint), [make, id, paint]);
  useEffect(() => () => { if (paint !== "factory") shell.dispose(); }, [paint, shell]);
  return shell;
}

/** Raised enamel plate facing +Z. The FE monogram is solid geometry, not a font or a canvas map. */
export function plate(k: Kit, paint: Paint, y: number, z: number, scale = 1) {
  const finish = finishes[paint];
  if (!finish) return;
  const { trim, shade } = finish;
  const bar = (x: number, dy: number, w: number, h: number, angle = 0) =>
    k.box(w * scale, h * scale, .008 * scale, 0, paint === "founders" ? "#ffdb79" : trim,
      [x * scale, y + dy * scale, z + .019 * scale], [0, 0, angle]);
  k.box(.304 * scale, .115 * scale, .028 * scale, .012 * scale, trim, [0, y, z]);
  k.box(.283 * scale, .094 * scale, .01 * scale, .005 * scale, shade, [0, y, z + .011 * scale]);
  if (paint === "founders") {
    for (const x of [-.068, .014]) {
      bar(x, 0, .017, .072);
      bar(x + .024, .029, .052, .014);
      bar(x + .02, 0, .045, .014);
    }
    bar(.038, -.029, .052, .014);
    for (const x of [-.112, .112]) k.ball(.009 * scale, trim, [x * scale, y, z + .016 * scale]);
  } else if (paint === "service") {
    for (let i = -2; i <= 2; i++) bar(i * .049, 0, .024, .074, -.25);
  } else if (paint === "signal") {
    for (const x of [-.043, .043]) bar(x, 0, .055, .081, -.55);
  } else {
    bar(0, 0, .22, .021);
  }
}

const pins = new Map<Pin, T.BufferGeometry>();
export function pinGeometry(pin: Exclude<Pin, "none">) {
  const cached = pins.get(pin);
  if (cached) return cached;
  const k = new Kit(), gold = "#ffcc58", dark = "#273137";
  const disc = (r: number, depth: number, z: number, color: string) =>
    k.cyl(r, r, depth, color, [0, 0, z], [Math.PI / 2, 0, 0], 32);
  // A short stem reaches the shell even on the rounded gambler and sweeper shoulders.
  disc(.31, 1.12, -.86, dark);
  disc(1, .42, -.14, dark);
  disc(.96, .14, .105, gold);
  disc(.83, .08, .18, pin === "inspector" ? "#133555" : "#0a5a47");
  if (pin === "inspector") {
    k.add(new T.TorusGeometry(.35, .095, 6, 24), "#fffcea", [-.115, .115, .26]);
    k.box(.19, .54, .12, .05, gold, [.31, -.31, .26], [0, 0, Math.PI / 4]);
    k.ball(.26, "#6addff", [-.115, .115, .22], [1, 1, .35]);
  } else {
    for (const side of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const a = .22 + i * .54;
        k.ball(1, gold, [side * .54 * Math.sin(a), -.54 * Math.cos(a), .25],
          [.112, .193, .07], [0, 0, side * (a - 1.12)], 10, 6);
      }
    }
    k.box(.25, .25, .08, .02, "#fff6c2", [0, 0, .26], [0, 0, Math.PI / 4]);
  }
  const model = k.build();
  pins.set(pin, model);
  return model;
}

/** On the shoulder facing the turntable camera; clear of the visor, mast and cargo. */
export function Lapel({ pin, position, radius }: { pin: Pin; position: [number, number, number]; radius: number }) {
  return pin === "none" ? null : (
    <mesh name={`${pin} pin`} geometry={pinGeometry(pin)} position={position}
      rotation={[-.32, .76, 0, "YXZ"]} scale={radius} castShadow>
      <meshStandardMaterial vertexColors roughness={.39} />
    </mesh>
  );
}
