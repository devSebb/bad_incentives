import {
  readWorldCasebook, recordWorldCases, worldCasebookKey,
  type CaseBook, type CaseStorage, type WorldCasebookSpec,
} from "../../../lib/worlds/casebook";
import { CLEAN_CITY } from "../../../lib/worlds/catalog";
import { CASES, SIM_VERSION } from "../../../lib/worlds/clean-city/types";

// The plaza used bare game IDs. The street reuses the IDs, not the unlock rules.
const prefix = `v${SIM_VERSION}-`;
const storageId = (id: string) => prefix + id;
const ids = CASES.map(card => card.id);
export const CASEBOOK_KEY = worldCasebookKey(CLEAN_CITY.id);
export const CASEBOOK_SPEC: WorldCasebookSpec = { worldId: CLEAN_CITY.id, caseIds: ids.map(storageId) };
const withPlaza = { ...CASEBOOK_SPEC, caseIds: [...CASEBOOK_SPEC.caseIds, ...ids] };

/** Read both sets of dates together. Only active dates count toward the current cases. */
export function readCityCasebook(storage: CaseStorage | null | undefined) {
  const stored = readWorldCasebook(storage, withPlaza);
  const active: CaseBook = Object.create(null);
  const plaza: CaseBook = Object.create(null);
  for (const id of ids) {
    const current = stored[storageId(id)];
    if (current) active[id] = current;
    if (stored[id]) plaza[id] = stored[id];
  }
  return { active, plaza };
}

export function recordCityCases(storage: CaseStorage, cases: readonly string[], date: string) {
  const { saved, added } = recordWorldCases(storage, CASEBOOK_SPEC, cases.map(storageId), date);
  return { saved, added: added.map(id => id.slice(prefix.length)) };
}
