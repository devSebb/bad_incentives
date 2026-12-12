// World-namespaced casebook: which case files a browser has opened, and when.
// Pure TypeScript with storage passed in, so it runs anywhere and never touches scoring.

export type CaseDate = string;
export type CaseBook = Record<string, CaseDate>;
export type CaseStorage = Pick<Storage, "getItem" | "setItem">;
export interface WorldCasebookSpec {
  worldId: string;
  caseIds: readonly string[];
  legacyKey?: string;
}

const WORLD_ID = /^(?=.{1,40}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Case ids may be camelCase (the Depot's stored loophole ids are), so uppercase is allowed after the first letter.
const CASE_ID = /^[a-z][A-Za-z0-9-]{0,39}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function worldCasebookKey(worldId: string): string {
  if (typeof worldId !== "string" || !WORLD_ID.test(worldId)) throw new TypeError(`Invalid world id: ${String(worldId)}`);
  return `gd.casebook.${worldId}`;
}

function validate(spec: WorldCasebookSpec): string {
  const key = worldCasebookKey(spec.worldId);
  if (!Array.isArray(spec.caseIds)) throw new TypeError("caseIds must be an array");
  for (const id of spec.caseIds) {
    if (typeof id !== "string" || !CASE_ID.test(id)) throw new TypeError(`Invalid case id: ${String(id)}`);
  }
  if (spec.legacyKey !== undefined && (typeof spec.legacyKey !== "string" || spec.legacyKey === key)) {
    throw new TypeError("legacyKey must be a string other than the world key");
  }
  return key;
}

function isCaseDate(value: unknown): value is CaseDate {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** `undefined` when the read itself failed; `{ raw: null }` when the key is simply absent. */
function safeGet(storage: CaseStorage, key: string): { raw: string | null } | undefined {
  try {
    return { raw: storage.getItem(key) };
  } catch {
    return undefined;
  }
}

function parseObject(raw: unknown): Record<string, unknown> | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function mergedView(storage: CaseStorage, spec: WorldCasebookSpec, key: string): CaseBook {
  const book: CaseBook = Object.create(null);
  for (const source of spec.legacyKey === undefined ? [key] : [key, spec.legacyKey]) {
    const obj = parseObject(safeGet(storage, source)?.raw);
    if (!obj) continue;
    for (const id of spec.caseIds) {
      if (!Object.hasOwn(obj, id)) continue;
      const date = obj[id];
      if (isCaseDate(date) && (book[id] === undefined || date < book[id])) book[id] = date;
    }
  }
  return book;
}

export function readWorldCasebook(storage: CaseStorage | null | undefined, spec: WorldCasebookSpec): CaseBook {
  const key = validate(spec);
  return storage ? mergedView(storage, spec, key) : Object.create(null);
}

export function recordWorldCases(
  storage: CaseStorage | null | undefined,
  spec: WorldCasebookSpec,
  ids: readonly string[],
  date: CaseDate,
): { saved: boolean; added: string[] } {
  const key = validate(spec);
  if (!storage) return { saved: false, added: [] };
  const view = mergedView(storage, spec, key);
  const allowed = new Set(spec.caseIds);
  const added = isCaseDate(date) ? [...new Set(ids)].filter(id => allowed.has(id) && view[id] === undefined) : [];
  if (!added.length) return { saved: true, added: [] };

  const got = safeGet(storage, key);
  if (!got) return { saved: false, added: [] };
  const next: CaseBook = Object.create(null);
  if (got.raw !== null) {
    const obj = parseObject(got.raw);
    // Corrupt data is never clobbered; the player may still recover it.
    if (!obj) return { saved: false, added: [] };
    for (const id of Object.keys(obj)) {
      const existing = obj[id];
      if (CASE_ID.test(id) && isCaseDate(existing)) next[id] = existing;
    }
  }
  for (const id of added) next[id] = date;
  try {
    storage.setItem(key, JSON.stringify(next));
  } catch {
    return { saved: false, added: [] };
  }
  return { saved: true, added };
}
