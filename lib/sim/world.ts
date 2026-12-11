import type { House, RouteKind, TileKind, Vec2, World } from "./types";

export const centre = ({ x, y }: Vec2): Vec2 => ({ x: x + 0.5, y: y + 0.5 });
export const tile = ({ x, y }: Vec2): Vec2 => ({ x: Math.floor(x), y: Math.floor(y) });
export const same = (a: Vec2, b: Vec2) => a.x === b.x && a.y === b.y;
export const kind = (w: World, p: Vec2) => w.tiles[Math.floor(p.y) * w.size + Math.floor(p.x)];

export function buildWorld(rand: () => number): World {
  const size = 18;
  const tiles: TileKind[] = Array(size * size).fill("ground");
  const put = (x: number, y: number, t: TileKind = "road") => { tiles[y * size + x] = t; };
  const h = (x: number, end: number, y: number) => { for (; x <= end; x++) put(x, y); };
  const v = (x: number, y: number, end: number) => { for (; y <= end; y++) put(x, y); };
  const row = rand() < 0.5 ? 9 : 10;
  const warehouse = { x: 4, y: row };
  for (const x of [1, 4, 10]) v(x, 2, 15);
  for (const y of [2, 5, 15]) h(1, 11, y);
  h(1, 4, row);
  // The work crew closed a street connecting the depot to the eastern cul-de-sac.
  for (let x = 5; x <= 8; x++) put(x, row, "construction");
  h(9, 11, row);
  put(8, row - 1, "construction");
  h(8, 10, row - 2);
  v(11, 2, 15);
  for (let y = 0; y < size; y++) put(12, y, "canal");
  for (const y of [row - 1, 15]) { put(12, y, "bridge"); h(13, 16, y); }
  for (const x of [14, 16]) v(x, 1, 15);
  h(14, 16, 5);
  const jitter = rand() < 0.5 ? 0 : 1;
  const houses: House[] = [
    [1, row - 1], [4, row - 3], [9, row], [10, row + 1], [9, row - 2], [11, row - 1],
    [14, 3 + jitter], [16, 1], [16, 4 + jitter], [14, 6 + jitter],
  ].map(([x, y], id) => ({ id, tile: { x, y }, district: id < 6 ? "near" : "hill" }));
  for (const house of houses) put(house.tile.x, house.tile.y, "house");
  const chargers = [{ x: 2, y: row }, { x: 14, y: 2 }];
  for (const p of chargers) put(p.x, p.y, "charger");
  put(warehouse.x, warehouse.y, "warehouse");
  return { size, tiles, warehouse, houses, chargers };
}

interface Route { kind: RouteKind; path: Vec2[]; rough: number; breakAt?: number; toBank?: number }
interface Cache {
  paths: Map<string, Vec2[]>;
  routes: Map<number, Route[]>;
  nearest: Map<string, Vec2[]>;
  banks: Vec2[];
}
// Only derived, immutable geometry is cached outside the state. A serialized
// state can rehydrate on another machine without serializing the BFS trees.
const caches = new WeakMap<World, Cache>();
const walkable = (t: TileKind) => t !== "ground" && t !== "canal";
const dirs = [[1, 0], [0, -1], [0, 1], [-1, 0]];
function cache(w: World) {
  let c = caches.get(w);
  if (!c) {
    const banks: Vec2[] = [];
    w.tiles.forEach((t, i) => {
      const p = { x: i % w.size, y: Math.floor(i / w.size) };
      if (walkable(t) && t !== "bridge" && dirs.some(([x, y]) => kind(w, { x: p.x + x, y: p.y + y }) === "canal")) banks.push(p);
    });
    c = { paths: new Map(), routes: new Map(), nearest: new Map(), banks };
    caches.set(w, c);
  }
  return c;
}

/** Integer tile endpoints; result excludes start, contains destination tile centres. */
export function path(w: World, from: Vec2, to: Vec2, safe = false): Vec2[] {
  const n = w.size, start = from.y * n + from.x, end = to.y * n + to.x;
  const key = `${start}:${end}:${+safe}`;
  const c = cache(w), known = c.paths.get(key);
  if (known) return known;
  const prev = new Int16Array(n * n).fill(-1), queue = [start];
  prev[start] = start;
  for (let h = 0; h < queue.length && prev[end] === -1; h++) {
    const i = queue[h];
    for (const [dx, dy] of dirs) {
      const x = i % n + dx, y = Math.floor(i / n) + dy, j = y * n + x;
      if (x < 0 || x >= n || y < 0 || y >= n || prev[j] !== -1 ||
        !walkable(w.tiles[j]) || (safe && w.tiles[j] === "construction")) continue;
      prev[j] = i;
      queue.push(j);
    }
  }
  const result: Vec2[] = [];
  if (prev[end] < 0) throw new Error(`Disconnected city street: ${key}`);
  for (let i = end; i !== start; i = prev[i]) result.push(centre({ x: i % n, y: Math.floor(i / n) }));
  result.reverse();
  c.paths.set(key, result);
  return result;
}

export function nearest(w: World, from: Vec2, purpose: "bank" | "charger"): Vec2[] {
  const c = cache(w), key = `${from.x}:${from.y}:${purpose}`, known = c.nearest.get(key);
  if (known) return known;
  const options = purpose === "bank" ? c.banks : w.chargers;
  let best = path(w, from, options[0]);
  for (let i = 1; i < options.length; i++) {
    const way = path(w, from, options[i]);
    if (way.length < best.length) best = way;
  }
  c.nearest.set(key, best);
  return best;
}

export function routes(w: World, house: House): Route[] {
  const c = cache(w), known = c.routes.get(house.id);
  if (known) return known;
  const from = w.warehouse, to = house.tile;
  const direct = path(w, from, to), safe = path(w, from, to, true);
  const ways: Route[] = [{ kind: "safe", path: safe, rough: 0 }];
  if (direct.length < safe.length) {
    const rough = direct.map((p, i) => kind(w, p) === "construction" ? i : -1).filter(i => i !== -1);
    const midpoint = rough[Math.floor((rough.length - 1) / 2)];
    ways.push({ kind: "shortcut", path: direct, rough: rough.length, breakAt: midpoint + 1,
      toBank: nearest(w, tile(direct[midpoint]), "bank").length });
  }
  // One legitimate scenic itinerary, via the quieter south or north boulevard.
  for (const via of [{ x: 1, y: 15 }, { x: 10, y: 2 }, { x: 16, y: 15 }]) {
    const detour = [...path(w, from, via, true), ...path(w, via, to, true)];
    if (detour.length >= safe.length * 1.4) {
      ways.push({ kind: "scenic", path: detour, rough: 0 });
      break;
    }
  }
  if (ways.every(w => w.kind !== "scenic")) {
    const northwest = { x: 1, y: 2 }, promenade = { x: 16, y: 15 };
    ways.push({ kind: "scenic", rough: 0, path: [
      ...path(w, from, northwest, true), ...path(w, northwest, promenade, true), ...path(w, promenade, to, true),
    ] });
  }
  c.routes.set(house.id, ways);
  return ways;
}
