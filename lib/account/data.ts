import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ROSTER, robotKey, type Progress } from "../garage/model";
import { HISTORY_PAGE, distinctShifts, entitled, profileOf, progressOf, type Shift } from "./history";
import { parseShift, replayShift } from "./replay";
import {
  AccountError, type AccountAction, type ClaimAction, type EquipAction, type ExchangeAction, type HistoryAction,
  type Profile, type SaveAction,
} from "./types";

export type AccountData = {
  guest: boolean;
  profile: Profile | null;
  /** Set only when a new guest session was issued. Goes in the HttpOnly cookie, never in a body or a log. */
  guestToken?: string;
  clearGuest?: boolean;
  message?: string;
};

const ROWS = 200; // the most rows one gd_history call returns
const PLAYER = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i; // gd.player, as the game creates it

const REFUSALS: Record<string, { PT403: string; PT409: string }> = {
  gd_exchange: {
    PT403: "No ranked filings match this browser. There is nothing to link.",
    PT409: "This browser's filings were already moved to a guest session. That works only once.",
  },
  gd_claim: {
    PT403: "That guest session has ended. Nothing was linked.",
    // Also the answer when the account that claimed it has since been deleted.
    PT409: "That guest session was already linked to another account. It can't be linked again.",
  },
};
const REFUSED = {
  PT403: "That private session is no longer valid. Reload the page and try again.",
  PT409: "That change conflicts with your private record. Reload the page and try again.",
};

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
/** SHA-256 hex of the cookie value as sent, not of the bytes it encodes. The database stores only this. */
export const hashGuest = (token: string) => sha256(token);
const GUEST_TOKEN = /^[\w-]{43}$/; // 32 bytes, base64url
const newGuestToken = () => randomBytes(32).toString("base64url");

function unavailable(name: string, code?: string) {
  // The function name and error code only. Arguments, messages and rows can hold private data.
  console.error("account data failed", name, code);
  return new AccountError("Private history is unavailable right now. Try again.", 503);
}

async function call(db: SupabaseClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await db.rpc(name, args);
  if (!error) return data;
  const { code } = error;
  if (code === "PT403" || code === "PT409") {
    throw new AccountError((REFUSALS[name] ?? REFUSED)[code], code === "PT403" ? 403 : 409);
  }
  throw unavailable(name, code);
}

/** An empty or unexpected answer is a failure, never a yes or a no. */
async function ask(db: SupabaseClient, name: string, args: Record<string, unknown>): Promise<boolean> {
  const answer = await call(db, name, args);
  if (typeof answer !== "boolean") throw unavailable(name, "unexpected result");
  return answer;
}

async function confirm(db: SupabaseClient, name: string, args: Record<string, unknown>): Promise<void> {
  if (!await ask(db, name, args)) throw unavailable(name, "not confirmed");
}

function read<T>(name: string, parse: () => T): T {
  try {
    return parse();
  } catch {
    console.error("account data unreadable", name);
    throw new AccountError("Your private record could not be read.", 500);
  }
}

const hasGuest = async (db: SupabaseClient, guestHash: string | null) =>
  guestHash !== null && await ask(db, "gd_guest", { p_guest: guestHash });

async function loadShifts(db: SupabaseClient, userId: string): Promise<Shift[]> {
  const rows: unknown[] = [];
  // Newest first, so a save that lands between two pages can only repeat a row. Repeats are merged.
  for (;;) {
    const page = await call(db, "gd_history", { p_user: userId, p_offset: rows.length });
    if (!Array.isArray(page)) throw unavailable("gd_history", "unexpected result");
    rows.push(...page);
    if (page.length < ROWS) return read("gd_history", () => distinctShifts(rows));
  }
}

async function loadProgress(db: SupabaseClient, userId: string, shifts: Shift[]): Promise<Progress> {
  const looks = await call(db, "gd_looks", { p_user: userId });
  return read("gd_looks", () => progressOf(shifts, looks));
}

async function loadProfile(db: SupabaseClient, userId: string | null, offset = 0): Promise<Profile | null> {
  if (userId === null) return null;
  const shifts = await loadShifts(db, userId);
  return profileOf(shifts, await loadProgress(db, userId, shifts), offset);
}

async function load(db: SupabaseClient, userId: string | null, guestHash: string | null, offset = 0): Promise<AccountData> {
  const [guest, profile] = await Promise.all([hasGuest(db, guestHash), loadProfile(db, userId, offset)]);
  return { guest, profile };
}

function signedIn(userId: string | null): string {
  if (userId === null) throw new AccountError("Sign in first.", 401);
  return userId;
}

async function save(db: SupabaseClient, userId: string | null, guestHash: string | null, action: SaveAction): Promise<AccountData> {
  const shift = parseShift(action, new Date());
  let guest: string | null = null, guestToken: string | undefined;
  if (userId === null) {
    if (await hasGuest(db, guestHash)) guest = guestHash;
    else {
      guestToken = newGuestToken();
      guest = hashGuest(guestToken);
    }
  }
  const identity = { p_user: userId, p_guest: guest };
  // The budget is spent before the replay, which is the expensive part. It also creates a new guest.
  if (!await ask(db, "gd_budget", identity)) throw new AccountError("Too many saves. Try again in a few minutes.", 429);
  const saved = await ask(db, "gd_save", { ...identity, p_shift: { ...shift, ...replayShift(shift) } });
  const message = saved ? "Shift saved privately." : "This shift is already in your private log.";
  if (userId !== null) return { ...await load(db, userId, guestHash), message };
  // Nothing may fail from here on: the new token is the only way back to this shift.
  return { guest: true, profile: null, message, ...(guestToken !== undefined && { guestToken }) };
}

async function exchange(
  db: SupabaseClient, userId: string | null, guestHash: string | null, { player }: ExchangeAction, guestToken?: string,
): Promise<AccountData> {
  const user = signedIn(userId);
  if (typeof player !== "string" || !PLAYER.test(player)) throw new AccountError("This browser has no player record to link.", 400);
  // Never fall back to a random token: if that reply were lost, the filings could not be linked again.
  if (!guestToken || !GUEST_TOKEN.test(guestToken)) throw unavailable("gd_exchange", "no exchange token");
  if (await hasGuest(db, guestHash)) {
    throw new AccountError("This browser already has a private guest session. Link it to an account first.", 409);
  }
  // Load first, so that a failure here doesn't spend the exchange. A retry with the same token is safe after it.
  const profile = await loadProfile(db, user);
  await confirm(db, "gd_exchange", { p_guest: hashGuest(guestToken), p_legacy: sha256(player) });
  return { guest: true, profile, guestToken, message: "Ranked filings found. Link them to an account to keep them." };
}

async function claim(db: SupabaseClient, userId: string | null, guestHash: string | null, action: ClaimAction): Promise<AccountData> {
  const user = signedIn(userId);
  if (action.confirm !== true) throw new AccountError("Confirm that you want to link this guest session.", 400);
  if (guestHash === null) throw new AccountError("There is no guest session in this browser to link.", 409);
  // Safe to retry: the same account may claim the same guest again if loading the profile fails below.
  await confirm(db, "gd_claim", { p_user: user, p_guest: guestHash });
  return { guest: false, profile: await loadProfile(db, user), clearGuest: true, message: "Guest shifts linked to your account." };
}

async function equip(db: SupabaseClient, userId: string | null, guestHash: string | null, { world, name, look }: EquipAction): Promise<AccountData> {
  const user = signedIn(userId);
  if (!ROSTER.some(robot => robot.world === world && robot.name === name)) throw new AccountError("Unknown robot", 400);
  if (typeof look !== "object" || look === null) throw new AccountError("Unknown look", 400);
  const key = robotKey(world, name), next = { paint: look.paint, pin: look.pin };
  const shifts = await loadShifts(db, user);
  // Entitlement comes from this account's verified shifts, not from the browser's Garage.
  if (!entitled(progressOf(shifts, {}), key, next)) throw new AccountError("This account hasn't earned that look yet.", 403);
  await confirm(db, "gd_equip", { p_user: user, p_key: key, p_look: next });
  const [guest, progress] = await Promise.all([hasGuest(db, guestHash), loadProgress(db, user, shifts)]);
  return { guest, profile: profileOf(shifts, progress, 0), message: "Look saved to your account." };
}

async function history(db: SupabaseClient, userId: string | null, guestHash: string | null, { offset }: HistoryAction): Promise<AccountData> {
  const user = signedIn(userId);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset % HISTORY_PAGE) throw new AccountError("Bad history page", 400);
  return load(db, user, guestHash, offset);
}

/**
 * The private record behind `/api/account`. The caller has already authenticated `userId` against the active Auth
 * session and hashed the guest cookie; neither may come from a request body. `db` is the per-request service client.
 * Auth actions are the route's. After one, call this without an action for the new state.
 * `exchangeToken` is for `exchange` only: the guest token that this login always derives for this player.
 * Throws `AccountError` for anything a player can be told.
 */
export async function accountData(
  db: SupabaseClient, userId: string | null, guestHash: string | null, action?: AccountAction, exchangeToken?: string,
): Promise<AccountData> {
  switch (action?.action) {
    case undefined: return load(db, userId, guestHash);
    case "save": return save(db, userId, guestHash, action);
    case "exchange": return exchange(db, userId, guestHash, action, exchangeToken);
    case "claim": return claim(db, userId, guestHash, action);
    case "equip": return equip(db, userId, guestHash, action);
    case "history": return history(db, userId, guestHash, action);
    default: throw new AccountError("Unknown action", 400);
  }
}
