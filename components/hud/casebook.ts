import { LOOPHOLES, type LoopholeId } from "../../lib/sim/types";
import { DEPOT } from "../../lib/worlds/catalog";
import { readWorldCasebook, recordWorldCases, type CaseStorage, type WorldCasebookSpec } from "../../lib/worlds/casebook";

type Casebook = Partial<Record<LoopholeId, string>>;
// Depot case ids are camelCase loophole ids, so the case-id format accepts uppercase after the first letter.
// New discoveries go to gd.casebook.depot; pre-M3 data in gd.casebook is read through and never written.
const DEPOT_SPEC: WorldCasebookSpec = { worldId: DEPOT.id, caseIds: LOOPHOLES.map(l => l.id), legacyKey: "gd.casebook" };

function depotStorage(): CaseStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    // Corrupt data, private browsing or blocked storage: the current shift still plays.
    return null;
  }
}

export function readCasebook(): Casebook {
  const stored = readWorldCasebook(depotStorage(), DEPOT_SPEC);
  const book: Casebook = {};
  for (const { id } of LOOPHOLES) if (stored[id] !== undefined) book[id] = stored[id];
  return book;
}

export function recordCases(ids: LoopholeId[], date: string) {
  // Some browsers permit reads but reject writes (e.g. a full storage quota).
  // The current shift's discoveries remain available from SimState.
  recordWorldCases(depotStorage(), DEPOT_SPEC, ids, date);
}
