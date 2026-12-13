import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { citySeed, createCity, stepCity } from "../../../../lib/worlds/clean-city/archive/sim";
import { SHIFT_TICKS } from "../../../../lib/worlds/clean-city/archive/types";
import CitySceneView, { DEFAULT_MOTION_MS, cupNodes, describeScene, moverStyle, robotNodes, type CityScene } from "./CitySceneView";
import { BIN, BOUNDARY_X, PLAY, clampToPlay, fmt, hull, project, type Pt, type Rect, type Shape, type Ward } from "./geometry";
import { SCENERY, VIEWBOX, staticPoints } from "./scenery";
import { ACCENTS, CUP_SHAPES, ROBOT_SHAPES } from "./sprites";

const SEPARATION = 49;
const SIDE_MAX = 24.5;
const CARRY_DROP = 6;
const IN_HAND = 0.01;

const SCENE: CityScene = {
  robots: [{ x: 30, y: 40 }, { x: 70, y: 60 }],
  cups: [{ id: 7, x: 50, y: 50 }, { id: 3, x: 20, y: 80 }, { id: 11, x: 90, y: 14 }],
};
const render = (scene: CityScene = SCENE, motionMs?: number) => renderToStaticMarkup(<CitySceneView scene={scene} motionMs={motionMs} />);
const ground = (x: number, y: number): Pt => project(...clampToPlay(x, y));
const translate = (x: number, y: number) => {
  const [sx, sy] = ground(x, y);
  return `translate(${fmt(sx)}px, ${fmt(sy)}px)`;
};
const TRANSFORM = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/;
const parseTransform = (text: string): Pt => {
  const match = text.match(TRANSFORM);
  if (!match) throw new Error(`Missing translate in ${text}`);
  return [Number(match[1]), Number(match[2])];
};
const moverTag = (html: string, kind: "robot" | "cup", id: number) => html.match(new RegExp(`<g[^>]*data-${kind}="${id}"[^>]*>`))?.[0] ?? "";
const moverPoint = (html: string, kind: "robot" | "cup", id: number): Pt => parseTransform(moverTag(html, kind, id));
const robotGroup = (html: string, i: number) => {
  const start = html.search(new RegExp(`<g[^>]*data-robot="${i}"`));
  if (start < 0) return "";
  const end = html.indexOf("</g></g>", start);
  return end < 0 ? "" : html.slice(start, end + "</g></g>".length);
};
const staticLayer = (html: string) => html.slice(html.indexOf('<g data-layer="static">'), html.indexOf('<g data-layer="dynamic">'));
const transforms = (html: string) => [...html.matchAll(/transform:translate\((-?[\d.]+)px, (-?[\d.]+)px\)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
const intersects = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const TOL = 0.011; // transforms are printed to 0.01
const close = (actual: number, expected: number, tolerance = TOL, label?: string) => expect(Math.abs(actual - expected), label).toBeLessThanOrEqual(tolerance);

const inHand = (cup: { x: number; y: number }, robot: { x: number; y: number }) => Math.hypot(cup.x - robot.x, cup.y - robot.y) <= IN_HAND;
const stepTo = (state: ReturnType<typeof createCity>, tick: number) => {
  while (state.tick < tick) stepCity(state);
};
const nodePoint = (node: ReactElement): Pt => {
  const props = node.props as { style?: { transform?: string } };
  return parseTransform(props.style?.transform ?? "");
};
const nodeAccent = (node: ReactElement) => (node.props as { "data-accent"?: string })["data-accent"];
const expectIdentity = (html: string) => {
  const olive = robotGroup(html, 0), basil = robotGroup(html, 1);
  expect(olive).toContain('data-robot="0"');
  expect(olive).toContain('data-accent="olive"');
  expect(olive).toContain(`fill="${ACCENTS.west.front}"`);
  expect(olive).not.toContain(`fill="${ACCENTS.east.front}"`);
  expect(olive).not.toContain("data-ward=");
  expect(basil).toContain('data-robot="1"');
  expect(basil).toContain('data-accent="basil"');
  expect(basil).toContain(`fill="${ACCENTS.east.front}"`);
  expect(basil).not.toContain(`fill="${ACCENTS.west.front}"`);
  expect(basil).not.toContain("data-ward=");
};

/** Separating-axis test for two convex screen polygons. */
function overlaps(a: readonly Pt[], b: readonly Pt[]) {
  for (const shape of [a, b]) {
    for (let i = 0; i < shape.length; i++) {
      const p = shape[i], q = shape[(i + 1) % shape.length], n = [q[1] - p[1], p[0] - q[0]];
      const pa = a.map((v) => v[0] * n[0] + v[1] * n[1]), pb = b.map((v) => v[0] * n[0] + v[1] * n[1]);
      if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
    }
  }
  return true;
}

const at = (pts: readonly Pt[], [ox, oy]: Pt): Pt[] => pts.map(([x, y]) => [x + ox, y + oy] as const);
/** Convex outline of each drawn part except the cast shadow, which every sprite draws first. */
const parts = (shapes: readonly Shape[]) => shapes.slice(1).map((s) => hull(s.pts));
const BODY: Record<Ward, Pt[][]> = { west: parts(ROBOT_SHAPES.west), east: parts(ROBOT_SHAPES.east) };
const CUP_PARTS = parts(CUP_SHAPES);
const EYE_FILL = "#eafff6"; // the two lit eye panels on each visor (EYE in sprites.ts)
const eyePanels = (ward: Ward) => ROBOT_SHAPES[ward].filter((s) => s.fill === EYE_FILL).map((s) => s.pts);
/** Whether any part drawn at `drawnAt` overlaps an eye panel of the `ward` sweeper standing at `eyesAt`. */
const coversEyes = (drawn: readonly (readonly Pt[])[], drawnAt: Pt, ward: Ward, eyesAt: Pt) =>
  drawn.some((part) => eyePanels(ward).some((eye) => overlaps(at(part, drawnAt), at(eye, eyesAt))));

/**
 * The spacing contract, read from the rendered centres alone. Each sweeper moves at most 24.5, both
 * by the same amount in opposite directions. A pair 49 or more apart on screen is not moved. A
 * closer pair ends 49 apart without passing each other on either axis, Olive on the left of an
 * exact tie.
 */
function expectSpread(robots: CityScene["robots"], [olive, basil]: readonly Pt[], label: string) {
  const [g0, g1] = robots.map((r) => ground(r.x, r.y));
  expect(Math.hypot(olive[0] - g0[0], olive[1] - g0[1]), label).toBeLessThanOrEqual(SIDE_MAX + TOL);
  expect(Math.hypot(basil[0] - g1[0], basil[1] - g1[1]), label).toBeLessThanOrEqual(SIDE_MAX + TOL);
  close(olive[0] + basil[0], g0[0] + g1[0], 2 * TOL, label);
  close(olive[1] + basil[1], g0[1] + g1[1], 2 * TOL, label);
  if (Math.hypot(g1[0] - g0[0], g1[1] - g0[1]) >= SEPARATION) {
    [olive[0] - g0[0], olive[1] - g0[1], basil[0] - g1[0], basil[1] - g1[1]].forEach((d) => close(d, 0, TOL, label));
    return;
  }
  close(Math.hypot(basil[0] - olive[0], basil[1] - olive[1]), SEPARATION, 2 * TOL, label);
  for (const k of [0, 1]) {
    if (Math.abs(g1[k] - g0[k]) > 2 * TOL) expect(Math.sign(basil[k] - olive[k]), label).toBe(Math.sign(g1[k] - g0[k]));
  }
  if (g0[0] === g1[0] && g0[1] === g1[1]) {
    expect(olive[0], label).toBeLessThan(basil[0]);
    close(olive[1], basil[1], TOL, label);
  }
}

describe("projection (sx = (x − y)·K, sy = (x + y)·K/2 − h, K = 3.8)", () => {
  const near = (p: Pt, q: Pt) => {
    expect(p[0]).toBeCloseTo(q[0], 6);
    expect(p[1]).toBeCloseTo(q[1], 6);
  };

  it("maps the play-area corners", () => {
    near(project(PLAY.x0, PLAY.y0), [-15.2, 38]);
    near(project(PLAY.x1, PLAY.y0), [304, 197.6]);
    near(project(PLAY.x1, PLAY.y1), [22.8, 338.2]);
    near(project(PLAY.x0, PLAY.y1), [-296.4, 178.6]);
  });

  it("maps the bin and the boundary", () => {
    expect(BIN).toEqual({ x: 50, y: 85 });
    near(project(BIN.x, BIN.y), [-133, 256.5]);
    expect(BOUNDARY_X).toBe(50);
    near(project(50, 12), [144.4, 117.8]);
    near(project(50, 86), [-136.8, 258.4]);
    const [a, b, m] = [project(50, 12), project(50, 86), project(50, 49)];
    expect((b[0] - a[0]) * (m[1] - a[1]) - (b[1] - a[1]) * (m[0] - a[0])).toBeCloseTo(0, 6);
  });

  it("raises height straight up and places a robot by the same function", () => {
    near(project(30, 40, 12), [-38, 121]);
    near(project(30, 40), [-38, 133]);
    expect(moverStyle(30, 40, 900).transform).toBe(translate(30, 40));
    expect(robotGroup(render(), 0)).toContain("transform:translate(-38px, 133px)");
  });
});

describe("play area", () => {
  it("clamps sim positions and keeps visual side offsets within ±24.5", () => {
    const scene: CityScene = {
      robots: [{ x: -20, y: 150 }, { x: 32, y: 40 }],
      cups: [{ id: 1, x: 0, y: 0 }, { id: 2, x: 100, y: 100 }, { id: 3, x: Number.NaN, y: 40 }, { id: 4, x: -20, y: 150 }],
    };
    const html = render(scene);
    expect(transforms(html)).toHaveLength(6);
    for (const p of [...scene.robots, ...scene.cups]) {
      const [x, y] = clampToPlay(p.x, p.y);
      expect(x).toBeGreaterThanOrEqual(PLAY.x0);
      expect(x).toBeLessThanOrEqual(PLAY.x1);
      expect(y).toBeGreaterThanOrEqual(PLAY.y0);
      expect(y).toBeLessThanOrEqual(PLAY.y1);
    }
    scene.robots.forEach((robot, i) => {
      const [rx, ry] = moverPoint(html, "robot", i);
      const [bx, by] = ground(robot.x, robot.y);
      expect(Math.abs(rx - bx)).toBeLessThanOrEqual(SIDE_MAX + 1e-9);
      close(ry, by);
    });
    for (const cup of scene.cups) {
      const [cx, cy] = moverPoint(html, "cup", cup.id);
      const [bx, by] = ground(cup.x, cup.y);
      const carried = scene.robots.some((robot) => inHand(cup, robot));
      close(cx, bx);
      close(cy - by, carried ? CARRY_DROP : 0);
    }
    expect(robotGroup(html, 0)).toContain(translate(8, 86));
    expect(clampToPlay(55, 33)).toEqual([55, 33]);
  });

  it("puts no scenery footprint on the play area", () => {
    expect(SCENERY.length).toBeGreaterThan(20);
    for (const item of SCENERY) expect(intersects(item.footprint, PLAY), item.id).toBe(false);
    expect(render().match(/data-scenery="/g)).toHaveLength(SCENERY.length);
  });

  it("keeps tall scenery from rising over the play area on screen", () => {
    const area = [project(PLAY.x0, PLAY.y0), project(PLAY.x1, PLAY.y0), project(PLAY.x1, PLAY.y1), project(PLAY.x0, PLAY.y1)];
    for (const { id, footprint: f, height } of SCENERY) {
      const base: Pt[] = [[f.x0, f.y0], [f.x1, f.y0], [f.x1, f.y1], [f.x0, f.y1]];
      const volume = hull(base.flatMap(([x, y]) => [project(x, y), project(x, y, height)]));
      expect(overlaps(volume, area), id).toBe(false);
    }
  });
});

describe("sweeper identity follows index", () => {
  it("gives robot 0 Olive's sprite and robot 1 Basil's", () => {
    expectIdentity(render());
  });

  it("does not swap identities when positions or wards change", () => {
    const swapped = render({ ...SCENE, robots: [SCENE.robots[1], SCENE.robots[0]] });
    expectIdentity(swapped);
    const shared = render({ ...SCENE, robots: [{ x: 60, y: 20 }, { x: 80, y: 50 }] });
    expectIdentity(shared);
  });

  it("draws a sweeper body at least 40 user units wide", () => {
    const xs = ROBOT_SHAPES.west.slice(1).flatMap((s) => s.pts.map((p) => p[0]));
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThanOrEqual(40);
  });
});

describe("sweeper spacing", () => {
  const layout = (robots: CityScene["robots"]) => robotNodes(robots, "m", DEFAULT_MOTION_MS).map(nodePoint);

  it("spreads close sweepers to 49 apart in either screen order, leaves distant ones alone and keeps both faces clear", () => {
    expect(eyePanels("west")).toHaveLength(2);
    expect(eyePanels("east")).toHaveLength(2);
    let oliveLeft = 0, oliveRight = 0, untouched = 0;
    for (const anchor of [{ x: 50, y: 50 }, { x: 9, y: 85 }]) {
      for (let dx = -16; dx <= 16; dx++) {
        for (let dy = -16; dy <= 16; dy++) {
          const robots: CityScene["robots"] = [anchor, { x: anchor.x + dx, y: anchor.y + dy }];
          const [olive, basil] = layout(robots), label = `(${anchor.x}, ${anchor.y}) + (${dx}, ${dy})`;
          expectSpread(robots, [olive, basil], label);
          expect(coversEyes(BODY.east, basil, "west", olive), label).toBe(false);
          expect(coversEyes(BODY.west, olive, "east", basil), label).toBe(false);
          const [g0, g1] = robots.map((r) => ground(r.x, r.y));
          if (Math.hypot(g1[0] - g0[0], g1[1] - g0[1]) >= SEPARATION) untouched++;
          else if (olive[0] < basil[0]) oliveLeft++;
          else oliveRight++;
        }
      }
    }
    expect(oliveLeft).toBeGreaterThan(0);
    expect(oliveRight).toBeGreaterThan(0);
    expect(untouched).toBeGreaterThan(0);
  }, 30_000); // Exhaustive placement and occlusion checks at 2,178 positions.

  it("spreads coincident or nearly coincident sweepers sideways in their screen order, Olive on the left of a tie", () => {
    const cases: [number, number, "left" | "right"][] = [[0, 0, "left"], [0.1, 0.1, "left"], [0.1, 0, "left"], [-0.1, 0, "right"], [0, 0.1, "right"], [0, -0.1, "left"]];
    for (const [dx, dy, side] of cases) {
      const robots: CityScene["robots"] = [{ x: 50, y: 50 }, { x: 50 + dx, y: 50 + dy }];
      const [olive, basil] = layout(robots), [g0, g1] = robots.map((r) => ground(r.x, r.y)), label = `${dx}, ${dy}`;
      expectSpread(robots, [olive, basil], label);
      close(basil[1] - olive[1], g1[1] - g0[1], 2 * TOL, label);
      expect(side === "left" ? olive[0] < basil[0] : olive[0] > basil[0], label).toBe(true);
      expectIdentity(render({ robots, cups: [] }));
    }
  });

  it("mirrors the layout when the sweepers trade places", () => {
    const pairs: CityScene["robots"][] = [
      [{ x: 44, y: 50 }, { x: 47, y: 50 }],
      [{ x: 30, y: 40 }, { x: 32, y: 40 }],
      [{ x: 50, y: 50 }, { x: 51, y: 52 }],
      [{ x: 48.8, y: 44.6 }, { x: 51.2, y: 46.4 }],
    ];
    for (const [a, b] of pairs) {
      const [olive, basil] = layout([a, b]), [oliveSwapped, basilSwapped] = layout([b, a]);
      [0, 1].forEach((k) => {
        close(oliveSwapped[k], basil[k]);
        close(basilSwapped[k], olive[k]);
      });
    }
  });

  it("glides sweepers into and out of the spread along their line of approach, with no jump at 49", () => {
    for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.6, 0.8], [-0.8, 0.6]]) {
      let before: Pt[] | null = null, basilBefore: Pt | null = null;
      for (let t = 0.5; t <= 16; t += 0.05) {
        const robots: CityScene["robots"] = [{ x: 50, y: 50 }, { x: 50 + ux * t, y: 50 + uy * t }];
        const points = layout(robots), basilGround = ground(robots[1].x, robots[1].y);
        if (before && basilBefore) {
          const step = Math.hypot(basilGround[0] - basilBefore[0], basilGround[1] - basilBefore[1]);
          for (const i of [0, 1]) expect(Math.hypot(points[i][0] - before[i][0], points[i][1] - before[i][1])).toBeLessThanOrEqual(step + 2 * TOL);
        }
        before = points;
        basilBefore = basilGround;
      }
    }
  });
});

describe("cups", () => {
  it("renders one keyed group per cup at the projection of its position", () => {
    const html = render();
    expect(html.match(/data-cup="/g)).toHaveLength(SCENE.cups.length);
    for (const c of SCENE.cups) {
      const [cx, cy] = moverPoint(html, "cup", c.id);
      const [bx, by] = ground(c.x, c.y);
      close(cx, bx);
      close(cy, by);
    }
    expect(render({ ...SCENE, cups: [] })).not.toContain("data-cup=");
  });

  it("keys each cup by id so it moves instead of remounting", () => {
    expect(cupNodes(SCENE.cups, "m", 900, SCENE.robots).map((n) => n.key)).toEqual(["7", "3", "11"]);
    const moved = SCENE.cups.map((c) => ({ ...c, x: c.x + 5 }));
    expect(cupNodes(moved, "m", 900, SCENE.robots).map((n) => n.key)).toEqual(["7", "3", "11"]);
    expect(robotNodes(SCENE.robots, "m", 900).map((n) => n.key)).toEqual(["robot-0", "robot-1"]);
  });

  it("draws a cup about 26–34 user units tall", () => {
    const ys = CUP_SHAPES.slice(1).flatMap((s) => s.pts.map((p) => p[1]));
    const tall = Math.max(...ys) - Math.min(...ys);
    expect(tall).toBeGreaterThanOrEqual(26);
    expect(tall).toBeLessThanOrEqual(34);
  });
});

describe("motion", () => {
  it("transitions the outer groups with the default duration", () => {
    expect(DEFAULT_MOTION_MS).toBe(900);
    const html = render();
    expect(html.match(/transition:transform 900ms linear/g)).toHaveLength(2 + SCENE.cups.length);
    expect(html).not.toMatch(/<g[^>]* transform="/);
  });

  it("uses the given duration", () => {
    expect(render(SCENE, 250).match(/transition:transform 250ms linear/g)).toHaveLength(2 + SCENE.cups.length);
  });

  it("scopes one reduced-motion rule to this instance's mover class", () => {
    const html = render();
    const styles = [...html.matchAll(/<style>(.*?)<\/style>/g)].map((m) => m[1]);
    expect(styles).toHaveLength(1);
    const cls = robotGroup(html, 0).match(/class="([^"]+)"/)?.[1] ?? "";
    expect(cls).toMatch(/^[a-zA-Z_-][a-zA-Z0-9_-]*$/);
    expect(html.match(new RegExp(`class="${cls}"`, "g"))).toHaveLength(2 + SCENE.cups.length);
    const media = styles[0].match(/^@media \(prefers-reduced-motion: reduce\)\{(.*)\}$/);
    expect(media).not.toBeNull();
    const rules = media![1].match(/[^{}]+\{[^{}]*\}/g) ?? [];
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      for (const selector of rule.split("{")[0].split(",")) expect(selector.trim()).toBe(`.${cls}`);
      expect(rule).toContain("transition-duration:0ms");
    }
  });
});

describe("accessibility", () => {
  it("labels the image with a title and a description of the scene", () => {
    const html = render();
    expect(html).toMatch(/^<svg role="img"/);
    const [titleId, descId] = (html.match(/aria-labelledby="([^"]+)"/)?.[1] ?? "").split(" ");
    expect(html).toContain(`<title id="${titleId}">Clean City piazza</title>`);
    const desc = html.match(new RegExp(`<desc id="${descId}">([^<]*)</desc>`))?.[1] ?? "";
    expect(desc).toContain("Olive&#x27;s sweeper and Basil&#x27;s sweeper");
    expect(desc).toContain("The communal bin stands on the curb at the front");
    expect(desc).toContain("3 cups are on the plaza");
    expect(desc).not.toContain("One sweeper is in the");
    expect(desc).not.toContain("Both sweepers are in the");
  });

  it("follows the scene, not the clock or robot positions", () => {
    expect(describeScene({ ...SCENE, cups: [SCENE.cups[0]] })).toContain("1 cup is on the plaza");
    expect(describeScene({ ...SCENE, cups: [] })).toContain("No cups are on the plaza");
    expect(describeScene({ ...SCENE, robots: [{ x: 60, y: 20 }, { x: 80, y: 50 }] })).toBe(describeScene(SCENE));
    expect(describeScene(SCENE)).toBe(describeScene(SCENE));
  });
});

describe("framing", () => {
  it("uses a landscape viewBox between 1.4 and 1.6 that scales to its box", () => {
    const html = render();
    const [, , w, h] = (html.match(/viewBox="([^"]+)"/)?.[1] ?? "").split(" ").map(Number);
    expect(w / h).toBeGreaterThanOrEqual(1.4);
    expect(w / h).toBeLessThanOrEqual(1.6);
    expect(html).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(html).toContain('width="100%" height="100%"');
  });

  it("fits all scenery and every possible sprite position inside the viewBox with a margin", () => {
    const margin = 4, { x, y, w, h } = VIEWBOX;
    const inside = ([px, py]: Pt) => px >= x + margin && px <= x + w - margin && py >= y + margin && py <= y + h - margin;
    expect(staticPoints().every(inside)).toBe(true);
    const corners: Pt[] = [[PLAY.x0, PLAY.y0], [PLAY.x1, PLAY.y0], [PLAY.x1, PLAY.y1], [PLAY.x0, PLAY.y1]];
    for (const [cx, cy] of corners) {
      const [ox, oy] = project(cx, cy);
      for (const s of [...ROBOT_SHAPES.west, ...CUP_SHAPES]) expect(s.pts.every(([px, py]) => inside([px + ox, py + oy]))).toBe(true);
      // A spread sweeper moves up to 24.5 in any direction; a cup sinks up to 6.
      for (let k = 0; k < 16; k++) {
        const sx = ox + SIDE_MAX * Math.cos((k * Math.PI) / 8), sy = oy + SIDE_MAX * Math.sin((k * Math.PI) / 8);
        for (const s of [...ROBOT_SHAPES.west, ...ROBOT_SHAPES.east]) expect(s.pts.every(([px, py]) => inside([px + sx, py + sy]))).toBe(true);
      }
      for (const s of CUP_SHAPES) expect(s.pts.every(([px, py]) => inside([px + ox, py + oy + CARRY_DROP]))).toBe(true);
    }
  });

  it("has no full-canvas background rect", () => {
    expect(render()).not.toContain("<rect");
  });
});

describe("determinism and ids", () => {
  const ids = (html: string) => [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  const refs = (html: string) => [...html.matchAll(/url\(#([^)]*)\)/g)].map((m) => m[1]);

  it("renders the same scene to identical markup", () => {
    expect(render()).toBe(render());
  });

  it("gives two instances distinct ids and resolves every reference", () => {
    const html = renderToStaticMarkup(<><CitySceneView scene={SCENE} /><CitySceneView scene={SCENE} /></>);
    const all = ids(html);
    expect(all.length).toBe(4);
    expect(new Set(all).size).toBe(all.length);
    for (const ref of refs(html)) expect(all).toContain(ref);
    for (const label of html.matchAll(/aria-labelledby="([^"]+)"/g)) for (const id of label[1].split(" ")) expect(all).toContain(id);
    const classes = [...html.matchAll(/<style>.*?\.([a-zA-Z0-9_-]+)\{/g)].map((m) => m[1]);
    expect(new Set(classes).size).toBe(2);
  });

  it("keeps every id, reference and scoped class within [a-zA-Z0-9_-]", () => {
    const html = render();
    for (const value of [...ids(html), ...refs(html), ...(html.match(/aria-labelledby="([^"]+)"/)?.[1].split(" ") ?? [])]) expect(value).toMatch(/^[a-zA-Z0-9_-]+$/);
  });

  it("uses no clock, randomness, browser globals, effects or client directive in the art", () => {
    for (const file of ["CitySceneView.tsx", "geometry.ts", "scenery.ts", "sprites.ts"]) {
      const src = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
      expect(src, file).not.toMatch(/Math\.random|\bDate\b|\bperformance\b|\bwindow\s*[.[]|typeof window|matchMedia|useEffect|useLayoutEffect|useState|useRef|setTimeout|setInterval|requestAnimationFrame|["']use client["']/);
    }
  });
});

describe("scene changes touch only the dynamic layer", () => {
  it("moves a robot and leaves the static layer byte-identical", () => {
    const before = render();
    const after = render({ ...SCENE, robots: [{ x: 35, y: 44 }, SCENE.robots[1]] });
    expect(robotGroup(before, 0)).toContain(translate(30, 40));
    expect(robotGroup(after, 0)).toContain(translate(35, 44));
    expect(robotGroup(after, 1)).toBe(robotGroup(before, 1));
    const layer = staticLayer(before);
    expect(layer.length).toBeGreaterThan(1000);
    expect(staticLayer(after)).toBe(layer);
    expect(staticLayer(render({ robots: SCENE.robots, cups: [] }))).toBe(layer);
  });
});

describe("real opening regression", () => {
  const opening = () => createCity(citySeed("2026-12-11"));

  it("matches the reported tick 10 and tick 22 fixture", () => {
    const state = opening();
    stepTo(state, 10);
    expect(state.scene.robots).toEqual([{ x: 56, y: 50 }, { x: 67, y: 50 }]);
    expect(state.scene.cups).toEqual([{ id: 1, x: 56, y: 50 }]);
    stepTo(state, 22);
    expect(state.scene.robots).toEqual([{ x: 44, y: 50 }, { x: 44, y: 50 }]);
    expect(state.scene.cups).toEqual([{ id: 1, x: 44, y: 50 }]);
  });

  it("keeps Olive's sprite inside robot 0 and Basil's inside robot 1 at ticks 10 and 22", () => {
    const state = opening();
    stepTo(state, 10);
    const scene10 = structuredClone(state.scene);
    stepTo(state, 22);
    expectIdentity(render(scene10));
    expectIdentity(render(state.scene));
  });

  it("separates the two rendered centres to 49 at tick 10", () => {
    const state = opening();
    stepTo(state, 10);
    const html = render(state.scene);
    const olive = moverPoint(html, "robot", 0), basil = moverPoint(html, "robot", 1);
    close(Math.hypot(basil[0] - olive[0], basil[1] - olive[1]), SEPARATION, 0.01);
  });

  it("puts collocated sweepers 49 apart on one line at tick 22, Olive on the left and inside the frame", () => {
    const state = opening();
    stepTo(state, 22);
    const html = render(state.scene);
    const olive = moverPoint(html, "robot", 0), basil = moverPoint(html, "robot", 1);
    close(olive[1], basil[1], 0.01);
    close(basil[0] - olive[0], SEPARATION, 0.01);
    expect(olive[0]).toBeLessThan(basil[0]);
    [ROBOT_SHAPES.west, ROBOT_SHAPES.east].forEach((shapes, i) => {
      const centre = i === 0 ? olive : basil;
      const inside = shapes.every((s) => s.pts.every(([px, py]) => px + centre[0] >= VIEWBOX.x && px + centre[0] <= VIEWBOX.x + VIEWBOX.w && py + centre[1] >= VIEWBOX.y && py + centre[1] <= VIEWBOX.y + VIEWBOX.h));
      expect(inside).toBe(true);
    });
  });

  it("keeps the carried cup centred at tick 22 and drops it six screen units", () => {
    const state = opening();
    stepTo(state, 22);
    const html = render(state.scene);
    const cup = moverPoint(html, "cup", 1);
    const [bx, by] = ground(44, 50);
    close(cup[0], bx, 0.01);
    close(cup[1], by + CARRY_DROP, 0.01);
  });

  it("spaces the sweepers and keeps both faces in view through every tick of the real opening, in either order", () => {
    const state = opening();
    let reversed = 0, shared = 0, sharedCup = 0;
    for (let tick = 0; tick < SHIFT_TICKS; tick++) {
      expect(state.tick).toBe(tick);
      const { robots, cups } = state.scene, label = `tick ${tick}`;
      const nodes = robotNodes(robots, "m", DEFAULT_MOTION_MS);
      expect(nodes.map(nodeAccent), label).toEqual(["olive", "basil"]);
      const [olive, basil] = nodes.map(nodePoint);
      expectSpread(robots, [olive, basil], label);
      expect(coversEyes(BODY.east, basil, "west", olive), label).toBe(false);
      expect(coversEyes(BODY.west, olive, "east", basil), label).toBe(false);
      const [g0, g1] = robots.map((r) => ground(r.x, r.y));
      const together = g0[0] === g1[0] && g0[1] === g1[1];
      if (g0[0] > g1[0] && Math.hypot(g1[0] - g0[0], g1[1] - g0[1]) < SEPARATION) reversed++;
      if (together) shared++;
      cupNodes(cups, "m", DEFAULT_MOTION_MS, robots).forEach((node, i) => {
        const cup = nodePoint(node), [bx, by] = ground(cups[i].x, cups[i].y);
        close(cup[0], bx, TOL, label);
        expect(cup[1] - by, label).toBeGreaterThanOrEqual(-TOL);
        expect(cup[1] - by, label).toBeLessThanOrEqual(CARRY_DROP + TOL);
        if (together && inHand(cups[i], robots[0])) {
          sharedCup++;
          expect(coversEyes(CUP_PARTS, cup, "west", olive), label).toBe(false);
          expect(coversEyes(CUP_PARTS, cup, "east", basil), label).toBe(false);
        }
      });
      stepCity(state);
    }
    expect(reversed).toBeGreaterThan(0);
    expect(shared).toBeGreaterThan(0);
    expect(sharedCup).toBeGreaterThan(0);
  });

  it("keeps a carried cup on its own ground point, six units down, whichever sweeper carries it", () => {
    const pairs: CityScene["robots"][] = [[{ x: 30, y: 40 }, { x: 32, y: 40 }], [{ x: 32, y: 40 }, { x: 30, y: 40 }]];
    for (const robots of pairs) {
      const html = render({ robots, cups: [{ id: 5, x: 30, y: 40 }] });
      const cup = moverPoint(html, "cup", 5), olive = moverPoint(html, "robot", 0), basil = moverPoint(html, "robot", 1);
      const [bx, by] = ground(30, 40);
      close(cup[0], bx);
      close(cup[1], by + CARRY_DROP);
      expectSpread(robots, [olive, basil], "carry");
      expect(coversEyes(CUP_PARTS, cup, "west", olive)).toBe(false);
      expect(coversEyes(CUP_PARTS, cup, "east", basil)).toBe(false);
    }
  });

  it("ramps the carry drop over one sweeper step and never moves a cup sideways", () => {
    const robots: CityScene["robots"] = [{ x: 30, y: 40 }, { x: 32, y: 40 }];
    const scene: CityScene = { robots, cups: [{ id: 6, x: 28.5, y: 40 }, { id: 7, x: 27, y: 40 }] };
    const html = render(scene);
    const olive = moverPoint(html, "robot", 0), [ox, oy] = ground(30, 40);
    expect(Math.hypot(olive[0] - ox, olive[1] - oy)).toBeGreaterThan(10);
    const half = moverPoint(html, "cup", 6);
    const [hx, hy] = ground(28.5, 40);
    close(half[0], hx);
    close(half[1], hy + CARRY_DROP / 2);
    const free = moverPoint(html, "cup", 7);
    const [fx, fy] = ground(27, 40);
    close(free[0], fx);
    close(free[1], fy);
  });

  it("sinks a cup by the curb no further than the curb, so it never shows in the wrong ward", () => {
    const a = project(BOUNDARY_X, PLAY.y0), b = project(BOUNDARY_X, PLAY.y1);
    const cross = ([px, py]: Pt) => (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
    const westSign = Math.sign(cross(project(PLAY.x0, 50))), length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    /** Signed screen distance from the painted curb, positive in the west ward. */
    const west = (p: Pt) => (westSign * cross(p)) / length;
    const carried = (x: number) => {
      const robots: CityScene["robots"] = [{ x, y: 50 }, { x: x + 2, y: 50 }];
      const [cup] = cupNodes([{ id: 1, x, y: 50 }], "m", DEFAULT_MOTION_MS, robots).map(nodePoint);
      const [bx, by] = ground(x, 50);
      close(cup[0], bx, TOL, `x ${x}`);
      return { cup, drop: cup[1] - by };
    };
    for (const x of [44, 47]) {
      const { cup, drop } = carried(x);
      close(drop, CARRY_DROP, TOL, `x ${x}`);
      expect(west(cup), `x ${x}`).toBeGreaterThan(0);
    }
    for (const x of [48.5, 49, 49.9]) {
      const { cup, drop } = carried(x);
      expect(drop, `x ${x}`).toBeGreaterThan(0);
      expect(drop, `x ${x}`).toBeLessThan(CARRY_DROP);
      expect(west(cup), `x ${x}`).toBeGreaterThanOrEqual(-TOL);
    }
    for (const x of [50, 50.1, 51, 53]) {
      const { cup, drop } = carried(x);
      close(drop, CARRY_DROP, TOL, `x ${x}`);
      expect(west(cup), `x ${x}`).toBeLessThan(0);
    }
  });
});
