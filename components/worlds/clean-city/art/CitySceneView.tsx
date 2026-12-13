import { memo, useId, type ReactElement } from "react";
import type { CityScene } from "../../../../lib/worlds/clean-city/archive/types";
import { BOUNDARY_X, K, clampToPlay, fmt, project, type Pt, type Shape } from "./geometry";
import { STATIC_LAYERS, VIEWBOX } from "./scenery";
import { ACCENTS, CUP_SHAPES, ROBOT_SHAPES } from "./sprites";

export type { CityScene } from "../../../../lib/worlds/clean-city/archive/types";

export const DEFAULT_MOTION_MS = 900;

const SEPARATION = 49; // screen distance kept between the two sweepers' centres
const COINCIDENT = 1; // below this screen distance the line between two centres has no usable direction
const CARRY_DROP = 6;
const STEP = 3; // one sim tick of sweeper travel, in plan units

function Paths({ shapes }: { shapes: readonly Shape[] }) {
  return shapes.map((s, i) => (
    <path
      key={i}
      d={s.d}
      fill={s.fill ?? "none"}
      stroke={s.stroke}
      strokeWidth={s.sw}
      opacity={s.op}
    />
  ));
}

const STATIC_LAYER = (
  <g data-layer="static">
    <g data-part="ground"><Paths shapes={STATIC_LAYERS.ground} /></g>
    <g data-part="boundary"><Paths shapes={STATIC_LAYERS.boundary} /></g>
    <g data-part="shadows"><Paths shapes={STATIC_LAYERS.shadows} /></g>
    {STATIC_LAYERS.scenery.map((item) => (
      <g key={item.id} data-scenery={item.id} data-kind={item.kind}><Paths shapes={item.shapes} /></g>
    ))}
    <g data-part="bin"><Paths shapes={STATIC_LAYERS.bin} /></g>
  </g>
);

/** Scenery, boundary and bin: no props, rendered once and skipped on every scene change. */
const StaticLayer = memo(function StaticLayer() {
  return STATIC_LAYER;
});

const ROBOT_LAYERS = {
  west: <Paths shapes={ROBOT_SHAPES.west} />,
  east: <Paths shapes={ROBOT_SHAPES.east} />,
};
const CUP_LAYER = <Paths shapes={CUP_SHAPES} />;

const projected = (x: number, y: number) => project(...clampToPlay(x, y));

/**
 * Screen offset added to robot 1 and subtracted from robot 0, from the current scene alone.
 *
 * Sweepers at least SEPARATION apart on screen are not moved. A closer pair is pushed apart along
 * the line through both centres until they are exactly SEPARATION apart: both move the same
 * distance, at most SEPARATION / 2, and neither passes the other on either axis. When the centres
 * (nearly) coincide that line has no direction, so the pair spreads horizontally in its current
 * screen order, Olive (robot 0) on the left on an exact tie. A stateless layout therefore swaps
 * the sweepers' sides in one step when they drive through each other; the CSS transition carries it.
 */
function spread(robots: CityScene["robots"]): Pt {
  const [x0, y0] = projected(robots[0].x, robots[0].y), [x1, y1] = projected(robots[1].x, robots[1].y);
  const dx = x1 - x0, dy = y1 - y0, gap = Math.hypot(dx, dy);
  if (gap >= SEPARATION) return [0, 0];
  const [ux, uy] = gap >= COINCIDENT ? [dx / gap, dy / gap] : [dx < 0 ? -1 : 1, 0];
  const along = dx * ux + dy * uy, across = dx * uy - dy * ux;
  const half = (Math.sqrt(SEPARATION * SEPARATION - across * across) - along) / 2;
  return [ux * half, uy * half];
}

/** CSS translate to the projected ground point. Attributes can't transition, so position is style. */
export function moverStyle(x: number, y: number, motionMs: number, dx = 0, dy = 0) {
  const [sx, sy] = projected(x, y);
  return { transform: `translate(${fmt(sx + dx)}px, ${fmt(sy + dy)}px)`, transition: `transform ${motionMs}ms linear` };
}

export function robotNodes(robots: CityScene["robots"], cls: string, motionMs: number): ReactElement[] {
  const [sx, sy] = spread(robots);
  return robots.map((r, i) => {
    const variant = i === 0 ? "west" : "east";
    const sign = i === 0 ? -1 : 1;
    return (
      <g key={`robot-${i}`} className={cls} data-robot={i} data-accent={ACCENTS[variant].name.toLowerCase()} style={moverStyle(r.x, r.y, motionMs, sign * sx, sign * sy)}>
        <g data-facing="front">{ROBOT_LAYERS[variant]}</g>
      </g>
    );
  });
}

/**
 * How far a cup sinks below its own ground point. A cup never moves sideways, so it does not follow
 * a spread sweeper onto the other one or over the curb. Within one sweeper step of a sweeper's
 * ground point it sinks up to CARRY_DROP, so a carried cup sits a little low. Sinking by d moves
 * the painted curb 2d to the left at the cup's new height, so a west-ward cup sinks at most
 * K · (BOUNDARY_X − x) and is never drawn east of the curb.
 */
function carryDrop(cup: CityScene["cups"][number], robots: CityScene["robots"]): number {
  let weight = 0;
  for (const robot of robots) {
    const distance = Math.hypot(cup.x - robot.x, cup.y - robot.y);
    if (Number.isFinite(distance)) weight = Math.max(weight, 1 - distance / STEP);
  }
  const [x] = clampToPlay(cup.x, cup.y);
  return Math.min(CARRY_DROP * weight, x < BOUNDARY_X ? (BOUNDARY_X - x) * K : CARRY_DROP);
}

export function cupNodes(cups: CityScene["cups"], cls: string, motionMs: number, robots?: CityScene["robots"]): ReactElement[] {
  return cups.map((c) => (
    <g key={c.id} className={cls} data-cup={c.id} style={moverStyle(c.x, c.y, motionMs, 0, robots ? carryDrop(c, robots) : 0)}>
      {CUP_LAYER}
    </g>
  ));
}

export function describeScene(scene: CityScene): string {
  const n = scene.cups.length;
  const cups = n === 0 ? "No cups are" : n === 1 ? "1 cup is" : `${n} cups are`;
  return `A painted curb splits the piazza into the west ward and the east ward. Olive's sweeper and Basil's sweeper are on the plaza. The communal bin stands on the curb at the front. ${cups} on the plaza.`;
}

const safe = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "");

export default function CitySceneView({ scene, className, motionMs = DEFAULT_MOTION_MS }: {
  scene: CityScene;
  className?: string;
  motionMs?: number;
}): ReactElement {
  const uid = safe(useId());
  const titleId = `cc${uid}title`, descId = `cc${uid}desc`, cls = `cc${uid}move`;
  const ms = Number.isFinite(motionMs) && motionMs >= 0 ? Math.round(motionMs) : DEFAULT_MOTION_MS;
  return (
    <svg
      role="img"
      aria-labelledby={`${titleId} ${descId}`}
      className={className}
      width="100%"
      height="100%"
      viewBox={`${VIEWBOX.x} ${VIEWBOX.y} ${VIEWBOX.w} ${VIEWBOX.h}`}
      preserveAspectRatio="xMidYMid meet"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <title id={titleId}>Clean City piazza</title>
      <desc id={descId}>{describeScene(scene)}</desc>
      <style>{`@media (prefers-reduced-motion: reduce){.${cls}{transition-duration:0ms!important}}`}</style>
      <StaticLayer />
      <g data-layer="dynamic">
        <g data-part="robots">{robotNodes(scene.robots, cls, ms)}</g>
        <g data-part="cups">{cupNodes(scene.cups, cls, ms, scene.robots)}</g>
      </g>
    </svg>
  );
}
