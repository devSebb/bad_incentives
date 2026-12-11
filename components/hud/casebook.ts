import { LOOPHOLES, type LoopholeId } from "../../lib/sim/types";

const KEY = "gd.casebook";
type Casebook = Partial<Record<LoopholeId, string>>;
export function readCasebook(): Casebook {
  if (typeof window === "undefined") return {};
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    if (!raw || typeof raw !== "object") return {};
    const book: Casebook = {};
    for (const { id } of LOOPHOLES) {
      const date = (raw as Record<string, unknown>)[id];
      if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) book[id] = date;
    }
    return book;
  } catch {
    // Corrupt data, private browsing or blocked storage: the current shift still plays.
    return {};
  }
}

export function recordCases(ids: LoopholeId[], date: string) {
  const book = readCasebook();
  const newIds = ids.filter(id => !book[id]);
  if (!newIds.length) return;
  for (const id of newIds) book[id] = date;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(book));
  } catch {
    // Some browsers permit reads but reject writes (e.g. a full storage quota).
    // The current shift's discoveries remain available from SimState.
  }
}
