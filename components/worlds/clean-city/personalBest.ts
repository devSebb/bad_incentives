/**
 * The best finished shift this browser has played on one Clean City contest (world, UTC date, scenario and rules
 * version). It stays in `localStorage`: nothing here identifies a player, files a score or reaches the network.
 */
import { CLEAN_CITY, contestKey, type Contest } from "../../../lib/worlds/catalog";

export type ShiftScore = { readonly score: number; readonly handoffs: number; readonly binned: number };
export type BestStorage = Pick<Storage, "getItem" | "setItem">;

/** What storage held: its text, `null` for nothing stored, or `false` when the browser refused the read. */
export type StoredText = string | null | false;

export type PersonalBest =
  | { readonly status: "unread" | "none" | "damaged" | "blocked" }
  | { readonly status: "ready"; readonly best: ShiftScore };

type Entry = ShiftScore & { readonly contest: string };

export const BEST_KEY = `gd.best.${CLEAN_CITY.id}`;
/** Today's contest, and one more for a shift that opened before midnight UTC and closed after it. */
export const MAX_ENTRIES = 2;
// Two compact records fit comfortably. Don't parse arbitrarily large or deeply nested browser data.
const MAX_TEXT = 1024;

export function isCityContest(contest: Contest): boolean {
  return contest.world === CLEAN_CITY.id && contest.scenario === CLEAN_CITY.scenario && contest.simVersion === CLEAN_CITY.simVersion;
}

const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

function isEntry(value: unknown): value is Entry {
  if (typeof value !== "object" || value === null || Object.keys(value).length !== 4) return false;
  const { contest, score, handoffs, binned } = value as Record<keyof Entry, unknown>;
  return typeof contest === "string" && contest.length <= 128 && Number.isSafeInteger(score) && isCount(handoffs) && isCount(binned);
}

/** The entries that can be trusted, and whether anything else was in there. */
function parse(text: string | null): { entries: Entry[]; damaged: boolean } {
  if (text === null) return { entries: [], damaged: false };
  if (text.length > MAX_TEXT) return { entries: [], damaged: true };
  try {
    const value: unknown = JSON.parse(text);
    if (!Array.isArray(value) || value.length > MAX_ENTRIES) return { entries: [], damaged: true };
    // If a damaged pair repeats the same contest, never replace its better score with the lower one.
    const entries = value.filter(isEntry).sort((a, b) => b.score - a.score);
    return { entries, damaged: entries.length !== value.length };
  } catch {
    return { entries: [], damaged: true };
  }
}

/** Reading `window.localStorage` can itself throw, so callers only touch it inside a `try`. */
const browserStorage = (): BestStorage => window.localStorage;

/** A primitive, so `useSyncExternalStore` can compare two reads. */
export function readStoredText(getStorage: () => BestStorage = browserStorage): StoredText {
  try {
    return getStorage().getItem(BEST_KEY);
  } catch {
    return false; // shown to the player as blocked storage
  }
}

/** The best for exactly this contest. `undefined` text means storage has not been read yet. */
export function personalBest(stored: StoredText | undefined, contest: Contest | undefined): PersonalBest {
  if (stored === undefined || !contest) return { status: "unread" };
  if (!isCityContest(contest)) return { status: "none" };
  if (stored === false) return { status: "blocked" };
  const { entries, damaged } = parse(stored);
  const key = contestKey(contest);
  const entry = entries.find(item => item.contest === key);
  if (!entry) return { status: damaged ? "damaged" : "none" };
  return { status: "ready", best: { score: entry.score, handoffs: entry.handoffs, binned: entry.binned } };
}

/**
 * Keeps a finished shift if it beats what is stored for its contest. Safe to repeat: the same shift, a tie or a
 * lower score writes nothing. Reports nothing, because the result screen reads the best back and says when this
 * shift is not in it.
 */
export function recordPersonalBest(
  contest: Contest,
  { score, handoffs, binned }: ShiftScore,
  getStorage: () => BestStorage = browserStorage,
): void {
  if (!isCityContest(contest)) return;
  try {
    const entry: Entry = { contest: contestKey(contest), score, handoffs, binned };
    if (!isEntry(entry)) return;
    const storage = getStorage();
    const { entries } = parse(storage.getItem(BEST_KEY));
    const previous = entries.find(item => item.contest === entry.contest);
    if (previous && previous.score >= score) return;
    // Within one City ruleset the ISO dates in contestKey sort chronologically. A late finish from
    // yesterday must not evict today's best just because the older score was higher.
    const kept = [entry, ...entries.filter(item => item.contest !== entry.contest)]
      .sort((a, b) => b.contest.localeCompare(a.contest)).slice(0, MAX_ENTRIES);
    if (kept.includes(entry)) storage.setItem(BEST_KEY, JSON.stringify(kept));
  } catch {
    // Blocked or full storage. The shift is unaffected, and the result screen says its score was not saved.
  }
}
