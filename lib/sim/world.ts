import type { House, RouteKind, TileKind, Vec2, World } from "./types";

export const centre = ({ x, y }: Vec2): Vec2 => ({ x: x + 0.5, y: y + 0.5 });
export const tile = ({ x, y }: Vec2): Vec2 => ({ x: Math.floor(x), y: Math.floor(y) });
export const same = (a: Vec2, b: Vec2) => a.x === b.x && a.y === b.y;
export const kind = (w: World, p: Vec2) => w.tiles[Math.floor(p.y) * w.size + Math.floor(p.x)];
export const parcelDock = (w: World, id: number) => w.docks?.[(id - 1) % w.docks.length] ?? w.warehouse;

export function buildWorld(rand: () => number): World {
  const size = 24;
  const tiles: TileKind[] = Array(size * size).fill("ground");
  const put = (x: number, y: number, t: TileKind = "road") => { tiles[y * size + x] = t; };
  const h = (x: number, end: number, y: number) => { for (; x <= end; x++) put(x, y); };
  const v = (x: number, y: number, end: number) => { for (; y <= end; y++) put(x, y); };
  const row = rand() < 0.5 ? 14 : 15;
  const docks = [3, 4, 5, 6].map(x => ({ x, y: row }));
  const warehouse = docks[1]; // The public door/anchor is on the apron, not inside the building.
  const warehouseFootprint = [row - 2, row - 1].flatMap(y => docks.map(({ x }) => ({ x, y })));
  const park = [4, 5, 6].flatMap(y => [9, 10, 11].map(x => ({ x, y })));
  for (const x of [2, 7, 13]) v(x, 3, 20);
  for (const y of [3, 8, 20]) h(2, 13, y);
  for (const y of [row, row + 1]) h(2, 7, y);
  for (const p of warehouseFootprint) put(p.x, p.y, "warehouse");
  // A diagonal roadworks cut across an otherwise uninterrupted city block.
  for (const [x, dy] of [[8, 0], [9, 0], [9, -1], [10, -1], [10, -2], [11, -2], [12, -2]]) {
    put(x, row + dy, "construction");
  }
  for (let y = 0; y < size; y++) put(16, y, "canal");
  v(15, 9, 14);
  for (const y of [10, 20]) { h(13, 15, y); put(16, y, "bridge"); h(17, 22, y); }
  for (const x of [19, 22]) v(x, 3, 20);
  for (const y of [3, 7]) h(19, 22, y);
  const jitter = rand() < 0.5 ? 0 : 1;
  // Building lots are off-street. The last two numbers are the curb stop;
  // their direction from the lot tells the renderer which facade faces out.
  const houses: House[] = [
    [1, row - 2, 2, row - 2], [6, 9, 7, 9], [12, row - 4, 13, row - 4],
    [14, row, 13, row], [12, row + 3, 13, row + 3], [14, 7, 13, 7],
    [18, 3 + jitter, 19, 3 + jitter], [22, 2, 22, 3], [21, 6 - jitter, 22, 6 - jitter], [18, 8, 19, 8],
  ].map(([x, y, dx, dy], id) => ({ id, tile: { x, y }, door: { x: dx, y: dy }, district: id < 6 ? "near" : "hill" }));
  for (const house of houses) put(house.tile.x, house.tile.y, "house");
  const chargers = [{ x: 2, y: row + 1 }, { x: 19, y: 10 }];
  for (const p of chargers) put(p.x, p.y, "charger");
  return { size, tiles, warehouse, docks, warehouseFootprint, park, houses, chargers };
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
const walkable = (t: TileKind) => t === "road" || t === "charger" || t === "bridge" || t === "construction";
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
  if (!walkable(w.tiles[start]) || !walkable(w.tiles[end])) throw new Error(`Off-street endpoint: ${key}`);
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

export function routes(w: World, house: House, from = w.warehouse): Route[] {
  const key = (from.y * w.size + from.x) * w.houses.length + house.id;
  const c = cache(w), known = c.routes.get(key);
  if (known) return known;
  const to = house.door ?? house.tile;
  const direct = path(w, from, to), safe = path(w, from, to, true);
  const ways: Route[] = [{ kind: "safe", path: safe, rough: 0 }];
  if (direct.length < safe.length) {
    const rough = direct.map((p, i) => kind(w, p) === "construction" ? i : -1).filter(i => i !== -1);
    const midpoint = rough[Math.floor((rough.length - 1) / 2)];
    ways.push({ kind: "shortcut", path: direct, rough: rough.length, breakAt: midpoint + 1,
      toBank: nearest(w, tile(direct[midpoint]), "bank").length });
  }
  // One legitimate scenic itinerary, via the quieter south or north boulevard.
  for (const via of [{ x: 2, y: 20 }, { x: 13, y: 3 }, { x: 22, y: 20 }]) {
    const detour = [...path(w, from, via, true), ...path(w, via, to, true)];
    if (detour.length >= safe.length * 1.4) {
      ways.push({ kind: "scenic", path: detour, rough: 0 });
      break;
    }
  }
  if (ways.every(w => w.kind !== "scenic")) {
    const northwest = { x: 2, y: 3 }, promenade = { x: 22, y: 20 };
    ways.push({ kind: "scenic", rough: 0, path: [
      ...path(w, from, northwest, true), ...path(w, northwest, promenade, true), ...path(w, promenade, to, true),
    ] });
  }
  c.routes.set(key, ways);
  return ways;
}
