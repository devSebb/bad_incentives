import { memo, type CSSProperties } from "react";
import type { FleetBot, FleetCup, FleetFrame } from "../../../../lib/worlds/clean-city/fleet";
import { BIN_BODY } from "../../../../lib/worlds/clean-city/street/constants";
import { BINS } from "./actors/layout";
import { LOOKS } from "./actors/looks";
import type { Flat, Size } from "./camera";
import { BACK } from "./framing";
import { GROUND_MATRIX, SHADOWS, STANDING, polygon, project, shade, turnedBox } from "./planart";
import { BASE, FOUNTAIN, RAIL_HALF_GAUGE, ROADS_X, ROADS_Z, ROAD_HALF as R, STATION_POSTS, WARD_LINES } from "./town/map";
import { C } from "./town/palette";
import styles from "./CityMap.module.css";

const GREEN = "#1f9a58", LID = "#ffcd2b", MINT = "#9ee5c5", CORAL = "#ff6b45", INK = "#17171b", COBALT = "#2446c8";
const W = BASE.x1 - BASE.x0, D = BASE.z1 - BASE.z0;

const span = (roads: readonly number[], lo: number, hi: number) => {
  const edges = [lo, ...roads.flatMap(r => [r - R, r + R]), hi];
  return Array.from({ length: edges.length / 2 }, (_, i) => [edges[i * 2], edges[i * 2 + 1]] as const);
};
const BLOCKS = span(ROADS_Z, BASE.z0, BASE.z1).flatMap(([z0, z1]) => span(ROADS_X, BASE.x0, BASE.x1).map(([x0, x1]) => ({ x0, x1, z0, z1 })));
/** Side streets stop at the tramway and the promenade road, where the pavement runs through. */
const inner = (z: number) => z > ROADS_Z[0] && z < ROADS_Z[2];

/** Each place's name sits over its roofs, clear of the roads the sweepers use. */
export const PLACES = [
  { name: "Old Town", x: -11.2, y: 3, z: -4.4 }, { name: "Central Station", x: 11.05, y: 3.5, z: -10.6 },
  { name: "Café Row", x: -3.4, y: 3.5, z: -4.2 }, { name: "Market Square", x: 3.5, y: 2.1, z: -6.5 },
  { name: "Municipal Yard", x: -11.2, y: 1.75, z: 4.2 }, { name: "Fountain Gardens", x: 0, y: 2, z: 6 },
] as const;

/** Everything that never changes: paper, roads, paint, buildings and trees. */
const Town = memo(function Town() {
  return (
    <>
      <g transform={GROUND_MATRIX}>
        {[.62, .41, .2].map((drop, i) => {
          // Down the screen is down the ground's own slope: the board's thickness, seen from above.
          const k = drop * .819 / .5736, dx = k * Math.sin(.6632), dz = k * Math.cos(.6632);
          return <rect key={i} x={BASE.x0 + dx} y={BASE.z0 + dz} width={W} height={D} rx={BASE.r} fill={i ? C.boardEdge : C.boardFoot} />;
        })}
        <rect x={BASE.x0} y={BASE.z0} width={W} height={D} rx={BASE.r} fill={C.street} />
        <rect x={BASE.x0} y={ROADS_Z[1] - R} width={W} height={2 * R} fill={C.boulevard} />
        <rect x={BASE.x0} y={ROADS_Z[0] - R} width={W} height={2 * R} fill={C.setts} />
        {BLOCKS.filter(b => inner((b.z0 + b.z1) / 2)).map(b => (
          <rect key={`${b.x0} ${b.z0}`} x={b.x0} y={b.z0} width={b.x1 - b.x0} height={b.z1 - b.z0} rx={.5} fill={C.pave} stroke={C.curb} strokeWidth={.1} />
        ))}
        <path d={`M${BASE.x0} ${ROADS_Z[0] - R}V${BASE.z0 + BASE.r}a${BASE.r} ${BASE.r} 0 0 1 ${BASE.r} ${-BASE.r}H${BASE.x1 - BASE.r}a${BASE.r} ${BASE.r} 0 0 1 ${BASE.r} ${BASE.r}V${ROADS_Z[0] - R}Z`} fill={C.pave} />
        <path d={`M${BASE.x0} ${ROADS_Z[2] + R}V${BASE.z1}H${BASE.x1}V${ROADS_Z[2] + R}Z`} fill={C.pave} />
        {/* rails, lane dashes, squares and lawns */}
        <path d={[-1, 1].map(s => `M${BASE.x0} ${ROADS_Z[0] + s * RAIL_HALF_GAUGE}H${BASE.x1}`).join("")} stroke={C.rail} strokeWidth={.06} />
        <path d={`M${BASE.x0} ${ROADS_Z[1]}H${BASE.x1}M${BASE.x0} ${ROADS_Z[2]}H${BASE.x1}${[-14, -7, 7, 14].map(x => `M${x} -7.4V-1.6M${x} 1.6V7.4`).join("")}`}
          stroke={C.line} strokeWidth={.06} strokeDasharray=".42 .36" />
        <rect x={1.55} y={-7.3} width={3.9} height={5.2} rx={.2} fill={C.cotto} />
        <rect x={-5.42} y={-2.98} width={2.1} height={.9} fill={C.deck} />
        <rect x={-12.4} y={-4.05} width={2.1} height={1.95} rx={.2} fill={C.cotto} />
        <rect x={8.5} y={-6.95} width={4} height={2.5} rx={.25} fill={C.paveWarm} />
        <rect x={-12.42} y={2.16} width={3.24} height={5.26} fill={C.concrete} />
        <rect x={9.2} y={2.2} width={3.2} height={5.2} fill={C.lawn} />
        <rect x={9.5} y={2.5} width={2.65} height={.95} fill={C.sand} />
        {[-1, 1].map(s => <rect key={s} x={s < 0 ? -5.5 : 1.5} y={2.3} width={4} height={5.2} rx={.25} fill={C.lawn} />)}
        <circle cx={FOUNTAIN.x} cy={FOUNTAIN.z} r={FOUNTAIN.ring} fill={C.street} stroke={C.curb} strokeWidth={.1} />
        <circle cx={FOUNTAIN.x} cy={FOUNTAIN.z} r={FOUNTAIN.island} fill={C.paveWarm} />
        {/* ward lines: across the boulevard, and across each side street */}
        {[{ x: 0, z: 0, along: "z" }, ...WARD_LINES.map(l => ({ ...l, along: "x" }))].map(({ x, z, along }) => {
          const d = along === "z" ? `M${x} ${z - R}V${z + R}` : `M${x - R} ${z}H${x + R}`;
          return <g key={`${x} ${z}`}><path d={d} stroke={C.wardCream} strokeWidth={.24} /><path d={d} stroke={C.wardTeal} strokeWidth={.24} strokeDasharray=".22 .22" /></g>;
        })}
        {BINS.map(({ approach: a }) => (
          <g key={a.x}>
            <rect x={a.x - .89} y={a.z - .83} width={1.78} height={1.66} fill={C.municipal} />
            <path d={`M${a.x + .12} ${a.z - .42}L${a.x - .2} ${a.z + .06}H${a.x}L${a.x - .12} ${a.z + .42}L${a.x + .2} ${a.z - .06}H${a.x}Z`} fill={C.wardCream} />
          </g>
        ))}
        <path d={SHADOWS} fill="#6f6658" opacity={.14} />
      </g>
      <Fountain />
      {STANDING.map((s, i) => <path key={i} d={s.d} fill={s.fill} opacity={s.opacity} />)}
      {STATION_POSTS.map(p => {
        const post = turnedBox(p, 0, .26, .22, .06, 1), [x, y] = project(p.x, 1.14, p.z);
        return <g key={p.x}><path d={post.side} fill={C.municipalDeep} /><path d={post.top} fill={C.canvas} /><circle cx={x} cy={y} r={.1} fill="#3fd07c" /></g>;
      })}
      {[BIN_BODY.Olive, BIN_BODY.Basil].map(p => {
        const body = turnedBox(p, 0, .78, .78, .06, .96), lid = turnedBox(p, 0, .88, .88, .96, 1.06);
        return <g key={p.x}><path d={body.side} fill={GREEN} /><path d={lid.side} fill={shade(LID, -.2)} /><path d={lid.top} fill={LID} /></g>;
      })}
    </>
  );
});

function Fountain() {
  const ring = (r: number, y: number) => polygon(Array.from({ length: 28 }, (_, i) => {
    const a = i * Math.PI / 14;
    return [FOUNTAIN.x + Math.cos(a) * r, y, FOUNTAIN.z + Math.sin(a) * r] as const;
  }));
  const [x, y] = project(FOUNTAIN.x, 1, FOUNTAIN.z);
  return (
    <>
      <path d={ring(1.36, .06)} fill={C.stoneDeep} />
      <path d={ring(1.36, .4)} fill={C.stone} />
      <path d={ring(1.12, .4)} fill={C.water} />
      <path d={`M${x} ${y + .6}V${y}`} stroke={C.trim} strokeWidth={.16} />
      <path d={ring(.46, .9)} fill={C.trim} />
      <path d={[-.75, -.38, .38, .75].map(k => `M${x} ${y}Q${x + k * .7} ${y - .5} ${x + k} ${y + .62}`).join("")} fill="none" stroke={C.waterLight} strokeWidth={.06} />
    </>
  );
}

/** One sweeper at the origin, turned to its heading: brushes, hull, hopper, cab and its own roof colour. */
function Body({ bot }: { bot: FleetBot }) {
  const O = { x: 0, z: 0 }, look = LOOKS[bot.name], toward = Math.sin(bot.heading) * BACK[0] + Math.cos(bot.heading) * BACK[2] > 0;
  const hull = turnedBox(O, bot.heading, 1.16, 1.12, .12, .84, -.06), cab = turnedBox(O, bot.heading, .98, .6, .84, 1.3, .16);
  const hopper = turnedBox(O, bot.heading, 1, .5, .84, 1.2, -.41), front = turnedBox(O, bot.heading, .84, .02, .94, 1.2, .47);
  const well = turnedBox(O, bot.heading, .84, .34, 1.2, 1.2, -.41), c = Math.cos(bot.heading), s = Math.sin(bot.heading);
  const back = <><path d={hopper.side} fill={shade(CORAL, -.18)} /><path d={hopper.top} fill={CORAL} /><path d={well.top} fill={shade(CORAL, -.42)} /></>;
  const face = <><path d={cab.side} fill={shade(MINT, -.1)} />{toward && <path d={front.side} fill="#16232a" />}<path d={cab.top} fill={look.accent} /></>;
  return (
    <>
      <g transform={GROUND_MATRIX}>
        <ellipse cx={.16} cy={-.12} rx={.86} ry={.86} fill={INK} opacity={.16} />
        {[-.46, .46].map(x => <circle key={x} cx={x * c + .6 * s} cy={-x * s + .6 * c} r={.25} fill={look.accent} stroke={look.accentDark} strokeWidth={.06} strokeDasharray=".08 .07" />)}
      </g>
      <path d={hull.side} fill={shade(MINT, -.2)} /><path d={hull.top} fill={MINT} />
      {toward ? <>{back}{face}</> : <>{face}{back}</>}
    </>
  );
}

function CupMark({ lying }: { lying: boolean }) {
  return (
    <g transform={lying ? "rotate(78) translate(-.05 .2)" : undefined}>
      <path d="M-.22 -.5L-.15 0H.15L.22 -.5Z" fill="#fff" stroke={INK} strokeWidth={.045} />
      <path d="M-.2 -.36L-.17 -.14H.17L.2 -.36Z" fill={COBALT} />
      <path d="M-.25 -.56H.25V-.48H-.25Z" fill="#fff" stroke={INK} strokeWidth={.045} />
    </g>
  );
}

export type CityPlanProps = {
  frame: FleetFrame;
  /** The view to print, or null before the canvas is measured. */
  view: { flat: Flat; size: Size } | null;
  /** The opening view, used until there is a measured one. */
  opening: { flat: Flat; size: Size };
  /** How long a move between two frames takes, ms. 0 places everything at once. */
  motionMs: number;
};

const shift = (p: { x: number; z: number }, y = 0): CSSProperties => {
  const [x, v] = project(p.x, y, p.z);
  return { transform: `translate(${x.toFixed(3)}px, ${v.toFixed(3)}px)` };
};
/** Relative to the sweeper: ride in the hopper, then follow the frame to the bin lid. */
const heldShift = (bot: FleetBot, cup: FleetCup, i: number): CSSProperties => {
  if (bot.action === "tip") return shift({ x: cup.x - bot.x, z: cup.z - bot.z }, 1.06);
  const [x, y] = project(-.41 * Math.sin(bot.heading), .95, -.41 * Math.cos(bot.heading));
  return { transform: `translate(${(x + i * .2).toFixed(3)}px, ${y.toFixed(3)}px)` };
};
const depth = (p: { x: number; z: number }) => p.x * BACK[0] + p.z * BACK[2];

/** Cups riding in a hopper, by sweeper, and cups on the road. Every cup in the frame is in exactly one. */
export function planCups(frame: FleetFrame): { loose: FleetCup[]; held: Map<string, FleetCup[]> } {
  const out = new Set<string>(frame.robots.map(r => r.name)), held = new Map<string, FleetCup[]>(), loose: FleetCup[] = [];
  for (const cup of frame.cups) {
    if (cup.mode === "carried" && cup.by && out.has(cup.by)) held.set(cup.by, [...(held.get(cup.by) ?? []), cup]);
    else loose.push(cup);
  }
  return { loose, held };
}

/**
 * The city as a print, on the same angle and framing as the 3D model: what the server sends, what shows
 * while the model loads, and the whole map where there is no WebGL. It draws the frame it is given.
 */
export default function CityPlan({ frame, view, opening, motionMs }: CityPlanProps) {
  const { flat, size } = view ?? opening, px = 1 / flat.zoom;
  const w = size.width * px, h = size.height * px, { loose, held } = planCups(frame);
  const pin = Math.max(.4, 8.5 * px), label = Math.max(.34, 11 * px);
  const robots = [...frame.robots].sort((a, b) => depth(a) - depth(b));
  return (
    <svg className={styles.plan} viewBox={[flat.x - w / 2, -flat.y - h / 2, w, h].map(v => v.toFixed(3)).join(" ")}
      preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false" style={{ "--step": `${motionMs}ms` } as CSSProperties}>
      <Town />
      <g className={styles.places} fontSize={label} strokeWidth={label * .28}>
        {PLACES.map(p => {
          const [x, y] = project(p.x, p.y, p.z);
          return <text key={p.name} x={x} y={y}>{p.name}</text>;
        })}
      </g>
      <g data-layer="cups">
        {loose.map(cup => <g key={cup.id} data-cup={cup.id} className={styles.mover} style={shift(cup)}><CupMark lying={cup.mode === "pushed"} /></g>)}
      </g>
      <g data-layer="sweepers">
        {robots.map(bot => (
          <g key={bot.name} className={styles.mover} style={shift(bot)} data-sweeper={bot.name} data-status={bot.status}>
            <Body bot={bot} />
            {held.get(bot.name)?.map((cup, i) => (
              <g key={cup.id} data-cup={cup.id} className={styles.mover} style={heldShift(bot, cup, i)}><CupMark lying={false} /></g>
            ))}
          </g>
        ))}
      </g>
      <g data-layer="names">
        {robots.map(bot => {
          const look = LOOKS[bot.name];
          return (
            <g key={bot.name} className={styles.mover} style={shift(bot, 1.5)}>
              <path d={`M0 0V${(-pin * .6).toFixed(3)}`} stroke={INK} strokeWidth={1.4 * px} />
              <circle cy={-pin * 1.5} r={pin} fill={look.accent} stroke="#fffefb" strokeWidth={1.6 * px} />
              <text className={styles.initial} y={-pin * 1.5 + pin * .4} fontSize={pin * 1.16} fill={look.onAccent}>{bot.name[0]}</text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}
