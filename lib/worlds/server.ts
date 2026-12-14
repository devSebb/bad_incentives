import { CLEAN_CITY, CLEAN_CITY_FILING_OPEN, DEPOT, RELEASED_WORLDS, worldById, type Contest, type WorldDefinition } from "./catalog";
import { cleanCityServerAdapter } from "./clean-city/server";
import { depotServerAdapter } from "./depot/server";

/** Where a world's runs live: the Depot daily board keeps the legacy `runs` store, everything else is contest-keyed. */
export type ServerStorage = "depot-legacy" | "contest";

export type ServerReplay = {
  score: number; // filed and returned as `profit`, rounded to two decimals
  robotMetric: number; // returned raw as `robotCredits`, filed rounded as `robot_credits`
  ledger: unknown;
  stats: unknown;
  loopholes: string[];
};

export type MemoParse<Memo = unknown> = { ok: true; memos: Memo[] } | { ok: false; error: string };

export type ServerWorldAdapter<Memo = unknown> = {
  readonly world: WorldDefinition;
  readonly storage: ServerStorage;
  parseMemos(input: unknown): MemoParse<Memo>;
  seedFor(date: string): number;
  /** Only ever called with this adapter's own `seedFor` and `parseMemos` output. */
  replay(seed: number, memos: Memo[]): ServerReplay;
};

export type ServerRegistry = {
  readonly worlds: readonly WorldDefinition[];
  adapter(id: string): ServerWorldAdapter | undefined;
  acceptsFilings(worldId: string): boolean;
};

export type ContestError = { status: 400; error: string };
export type ContestMode = "GET" | "POST";
export type ContestFields = {
  world?: unknown;
  scenario?: unknown;
  simVersion?: unknown;
  date: string; // already validated by the caller, which owns the clock
};

const VERSION_ERROR: Record<ContestMode, string> = {
  GET: "This board uses a different version of the game.",
  POST: "This shift was played on an older version of the game. Reload the page and play again.",
};

const refuse = (error: string): ContestError => ({ status: 400, error });

export function createServerRegistry(
  adapters: readonly ServerWorldAdapter[], filingWorlds: readonly string[] = [DEPOT.id],
): ServerRegistry {
  const worlds = Object.freeze(adapters.map(adapter => adapter.world));
  worldById(DEPOT.id, worlds);
  const byId = new Map<string, ServerWorldAdapter>();
  for (const adapter of adapters) {
    const { id, scenario } = adapter.world;
    // file_run_v3 files the Depot daily contest in `runs` and every other contest in `contest_runs`.
    const storage: ServerStorage = id === DEPOT.id && scenario === DEPOT.scenario ? "depot-legacy" : "contest";
    if (adapter.storage !== storage) throw new Error(`Invalid storage for world "${id}"`);
    byId.set(id, adapter);
  }
  const filing = new Set(filingWorlds);
  for (const id of filing) {
    if (!byId.has(id)) throw new Error(`No server adapter for filing world "${id}"`);
  }
  return Object.freeze({ worlds, adapter: (id: string) => byId.get(id), acceptsFilings: (id: string) => filing.has(id) });
}

/** Exactly one adapter per released world, each built on the catalog's own definition. */
export function releasedServerRegistry(
  adapters: readonly ServerWorldAdapter[], released: readonly WorldDefinition[] = RELEASED_WORLDS,
  filingWorlds: readonly string[] = [DEPOT.id],
): ServerRegistry {
  const registry = createServerRegistry(adapters, []);
  for (const world of released) {
    if (registry.adapter(world.id)?.world !== world) throw new Error(`Missing server adapter for released world "${world.id}"`);
  }
  if (adapters.length !== released.length) throw new Error("Server adapter for an unreleased world");
  return createServerRegistry(adapters, filingWorlds);
}

export const RELEASED_SERVER_REGISTRY = releasedServerRegistry(
  [depotServerAdapter, cleanCityServerAdapter], RELEASED_WORLDS, CLEAN_CITY_FILING_OPEN ? [DEPOT.id, CLEAN_CITY.id] : [DEPOT.id],
);

/** The world and its scenario. A missing world is the Depot; a missing scenario is the world's own. */
export function resolveWorld(
  registry: ServerRegistry, fields: Pick<ContestFields, "world" | "scenario">,
): { adapter: ServerWorldAdapter } | ContestError {
  const id = fields.world === undefined ? DEPOT.id : fields.world;
  const adapter = typeof id === "string" ? registry.adapter(id) : undefined;
  if (!adapter) return refuse("Unknown world");
  if (fields.scenario !== undefined && fields.scenario !== adapter.world.scenario) return refuse("Unknown contest");
  return { adapter };
}

/**
 * One contest per request, or a 400. A board read may omit the version, or give it in canonical digits;
 * a filing must send it as a number.
 */
export function resolveContest(
  registry: ServerRegistry, mode: ContestMode, fields: ContestFields,
): { adapter: ServerWorldAdapter; contest: Contest } | ContestError {
  const resolved = resolveWorld(registry, fields);
  if ("error" in resolved) return resolved;
  const { adapter } = resolved;
  const { id, scenario, simVersion } = adapter.world;
  const sameVersion = mode === "POST"
    ? fields.simVersion === simVersion
    : fields.simVersion === undefined || fields.simVersion === String(simVersion);
  if (!sameVersion) return refuse(VERSION_ERROR[mode]);
  return { adapter, contest: Object.freeze({ world: id, date: fields.date, scenario, simVersion }) };
}
