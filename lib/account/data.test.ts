import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY, FACTORY, robotKey, type Look } from "../garage/model";
import { DEFAULT_INCENTIVES } from "../sim/types";
import { CLEAN_CITY, DEPOT, contestFor } from "../worlds/catalog";
import { DEFAULT_POLICY } from "../worlds/clean-city/types";
import { accountData, hashGuest } from "./data";
import * as replay from "./replay";
import { AccountError, type AccountAction, type SaveAction } from "./types";

vi.mock("server-only", () => ({}));
vi.mock("./replay", { spy: true });

// An in-memory stand-in for the SQL contract in docs/milestones/M6-ACCOUNTS.md. It checks this layer's use of the
// functions, not the functions: the SQL suite does that. Nothing here reaches a network or a database.
type Args = { p_user?: string | null; p_guest?: string | null; p_legacy?: string; p_offset?: number; p_key?: string; p_look?: Look; p_shift?: Saved };
type Saved = { contest: object; memos: object; score: number; cases: string[]; robots: object[] };
type Row = Saved & { ranked: boolean; firstFiled: boolean; savedAt: string; owner: string };
type Reply = { data: unknown; error: { code?: string; message: string } | null };

const USER = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222";
const PLAYER = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const TOKEN = "t".repeat(43); // what the auth layer derives for this login and player
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const fail = (code: string): Reply => ({ data: null, error: { code, message: "private detail" } });

let rows: Row[], guests: Map<string, string | null>, legacy: Map<string, string | null>, looks: Record<string, Record<string, Look>>;
let spent: number, calls: [string, Args][], override: Record<string, () => Reply>;

function answer(name: string, args: Args): Reply {
  calls.push([name, structuredClone(args)]);
  if (override[name]) return override[name]();
  const ok = (data: unknown): Reply => ({ data, error: null });
  const live = (hash?: string | null) => !!hash && guests.get(hash) === null;
  switch (name) {
    case "gd_guest": return ok(live(args.p_guest));
    case "gd_budget":
    case "gd_save": {
      if ((args.p_user === null) === (args.p_guest === null)) return fail("PT403");
      if (name === "gd_budget") {
        if (args.p_guest && !guests.has(args.p_guest)) guests.set(args.p_guest, null);
        return ok(++spent <= 10);
      }
      if (args.p_guest && !live(args.p_guest)) return fail("PT403");
      const owner = (args.p_user ?? args.p_guest)!, shift = args.p_shift!;
      const same = rows.some(r => r.owner === owner && JSON.stringify([r.contest, r.memos]) === JSON.stringify([shift.contest, shift.memos]));
      if (!same) rows.unshift({ ...shift, owner, ranked: false, firstFiled: false, savedAt: new Date().toISOString() });
      return ok(!same);
    }
    case "gd_exchange": {
      if (!legacy.has(args.p_legacy!)) return fail("PT403");
      const prior = legacy.get(args.p_legacy!);
      if (prior === args.p_guest && live(prior)) return ok(true); // the same exchange again, not yet claimed
      if (prior !== null) return fail("PT409");
      legacy.set(args.p_legacy!, args.p_guest!);
      guests.set(args.p_guest!, null);
      return ok(true);
    }
    case "gd_claim": {
      const owner = guests.get(args.p_guest!);
      if (owner === undefined) return fail("PT403");
      if (owner !== null && owner !== args.p_user) return fail("PT409");
      guests.set(args.p_guest!, args.p_user!);
      for (const row of rows) if (row.owner === args.p_guest || legacy.get(row.owner) === args.p_guest) row.owner = args.p_user!;
      return ok(true);
    }
    case "gd_history": return ok(rows.filter(r => r.owner === args.p_user).slice(args.p_offset, args.p_offset! + 200));
    case "gd_looks": return ok(looks[args.p_user!] ?? {});
    case "gd_equip": {
      looks[args.p_user!] = { ...looks[args.p_user!], [args.p_key!]: args.p_look! };
      return ok(true);
    }
    default: throw new Error(`unexpected rpc ${name}`);
  }
}
const db = { rpc: async (name: string, args: Args) => answer(name, args) } as unknown as SupabaseClient;

const date = "2026-12-11";
const depot = { contest: contestFor(DEPOT, date), memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }] };
const city = { contest: contestFor(CLEAN_CITY, date), memos: [{ tick: 0, incentives: DEFAULT_POLICY }] };
const saveDepot: SaveAction = { action: "save", ...depot }, saveCity: SaveAction = { action: "save", ...city };
const filing = (over: Partial<Row> = {}): Row => ({
  ...depot, score: 1, cases: ["aligned"], robots: [], ranked: true, firstFiled: true, savedAt: "2026-12-11T08:00:00+00:00", owner: sha(PLAYER), ...over,
});
const names = () => calls.map(([name]) => name);
const refusal = async (promise: Promise<unknown>) => {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(AccountError);
  return error as AccountError;
};

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-11T12:00:00Z"), toFake: ["Date"] });
  vi.clearAllMocks();
  [rows, guests, legacy, looks, spent, calls, override] = [[], new Map(), new Map(), {}, 0, [], {}];
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  log.mockRestore();
});

describe("reading", () => {
  it("has no profile or lookups for a stranger, and only guest status for a guest", async () => {
    expect(await accountData(db, null, null)).toEqual({ guest: false, profile: null });
    expect(calls).toEqual([]);
    guests.set("live", null).set("claimed", USER);
    expect(await accountData(db, null, "live")).toEqual({ guest: true, profile: null });
    // A stale cookie is reported, not cleared: a slow read must not delete a cookie that a save has just replaced.
    expect(await accountData(db, null, "claimed")).toEqual({ guest: false, profile: null });
    expect(new Set(names())).toEqual(new Set(["gd_guest"]));
  });

  it("starts an account empty and shows only that account's shifts", async () => {
    rows = [filing({ owner: OTHER })];
    expect(await accountData(db, USER, null)).toEqual({ guest: false, profile: { progress: EMPTY, history: [], total: 0 } });
    expect((await accountData(db, OTHER, null)).profile).toMatchObject({ total: 1, history: [{ ranked: true }] });
  });

  it("reads every database page before counting, and returns the requested 20", async () => {
    rows = Array.from({ length: 410 }, (_, i) => filing({
      owner: USER, score: i, memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }, { tick: i + 1, incentives: DEFAULT_INCENTIVES }],
    }));
    rows.splice(200, 0, rows[199]); // a save landing between pages repeats a row
    const { profile } = await accountData(db, USER, null, { action: "history", offset: 400 });
    expect(profile).toMatchObject({ total: 410, progress: { shifts: 410, filings: 410, days: 1, filedDays: 1 } });
    expect(profile!.history.map(item => item.score)).toEqual(Array.from({ length: 10 }, (_, i) => 400 + i));
    expect(calls.filter(([name]) => name === "gd_history").map(([, args]) => args.p_offset)).toEqual([0, 200, 400]);
  });

  it("refuses a bad history offset and needs an account", async () => {
    for (const offset of [-20, 10, 0.5, NaN, Infinity, "20", undefined]) {
      expect((await refusal(accountData(db, USER, null, { action: "history", offset } as AccountAction))).status).toBe(400);
    }
    expect((await refusal(accountData(db, null, "live", { action: "history", offset: 0 }))).status).toBe(401);
    expect(calls).toEqual([]);
  });
});

describe("saving", () => {
  it.each([["Depot", saveDepot], ["Clean City", saveCity]])("stores the server's own replay of a %s shift, after the budget", async (_, action) => {
    vi.mocked(replay.replayShift).mockImplementationOnce(shift => {
      expect(names()).toEqual(["gd_budget"]);
      return replay.replayShift(shift);
    });
    const lie = { ...action, score: 9e9, cases: ["aligned"], robots: [] } as SaveAction;
    const result = await accountData(db, USER, null, lie);
    const { contest, memos } = action;
    const verified = replay.replayShift({ contest, memos });
    expect(calls[1]).toEqual(["gd_save", { p_user: USER, p_guest: null, p_shift: { contest, memos, ...verified } }]);
    expect(result).toMatchObject({
      guest: false, message: "Shift saved privately.",
      profile: { total: 1, history: [{ score: verified.score, cases: verified.cases, ranked: false }], progress: { shifts: 1, filings: 0 } },
    });
    expect(Object.keys(result.profile!.progress.service)).toHaveLength(verified.robots.length);
    expect(result).not.toHaveProperty("guestToken");
    expect(JSON.stringify(result)).not.toMatch(/"(memos|incentives|robots)"|9000000000/);
  });

  it("says so when the same shift is saved again, and counts it once", async () => {
    await accountData(db, USER, null, saveDepot);
    const again = await accountData(db, USER, null, saveDepot);
    expect(again).toMatchObject({ message: "This shift is already in your private log.", profile: { total: 1, progress: { shifts: 1 } } });
  });

  it("issues a new guest one random token and gives the database only its hash", async () => {
    const first = await accountData(db, null, null, saveDepot);
    const token = first.guestToken!;
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(hashGuest(token)).toBe(sha(token));
    expect(first).toMatchObject({ guest: true, profile: null, message: "Shift saved privately." });
    expect(calls.map(([, args]) => [args.p_user, args.p_guest])).toEqual([[null, sha(token)], [null, sha(token)]]);
    expect(JSON.stringify(calls)).not.toContain(token);

    const second = await accountData(db, null, hashGuest(token), saveCity);
    expect(second).toEqual({ guest: true, profile: null, message: "Shift saved privately." });
    expect((await accountData(db, null, null, saveDepot)).guestToken).not.toBe(token);
  });

  it("never reuses a claimed or unknown guest session", async () => {
    guests.set("claimed", USER);
    for (const hash of ["claimed", "unknown"]) {
      const result = await accountData(db, null, hash, saveDepot);
      expect(result.guestToken).toBeDefined();
      expect(calls.at(-1)![1].p_guest).toBe(hashGuest(result.guestToken!));
    }
  });

  it("saves to the account, not the guest, when both are present", async () => {
    guests.set("live", null);
    expect(await accountData(db, USER, "live", saveDepot)).toMatchObject({ guest: true, profile: { total: 1 } });
    expect(rows[0].owner).toBe(USER);
  });

  it("refuses bad input before the budget, and a spent budget before the replay", async () => {
    const bad = [{ ...saveDepot, memos: [] }, { ...saveDepot, contest: contestFor(DEPOT, "2026-12-09") }, { action: "save" }] as unknown as SaveAction[];
    for (const action of bad) expect((await refusal(accountData(db, null, null, action))).status).toBe(400);
    expect(calls).toEqual([]);
    spent = 10;
    expect((await refusal(accountData(db, USER, null, saveDepot))).status).toBe(429);
    expect(names()).toEqual(["gd_budget"]);
    expect(replay.replayShift).not.toHaveBeenCalled();
  });
});

describe("linking", () => {
  const exchange = (user: string | null = USER, guestHash: string | null = null, token: string | undefined = TOKEN) =>
    accountData(db, user, guestHash, { action: "exchange", player: PLAYER }, token);

  it("exchanges a browser's filings for a guest session, then claims both once", async () => {
    rows = [filing()];
    legacy.set(sha(PLAYER), null);
    const guest = await exchange();
    expect(guest).toMatchObject({ guest: true, profile: { total: 0 }, guestToken: TOKEN });
    expect(calls.at(-1)).toEqual(["gd_exchange", { p_guest: sha(TOKEN), p_legacy: sha(PLAYER) }]);
    expect(JSON.stringify([guest, calls])).not.toContain(PLAYER);
    expect(JSON.stringify(calls)).not.toContain(TOKEN);

    const hash = hashGuest(guest.guestToken!);
    await accountData(db, null, hash, saveDepot);
    const claimed = await accountData(db, USER, hash, { action: "claim", confirm: true });
    expect(claimed).toMatchObject({ guest: false, clearGuest: true, profile: { total: 1, progress: { shifts: 1, filings: 1, filedDays: 1 } } });
    expect(claimed.profile!.progress.service[robotKey("depot", "Pip")].shifts).toBe(1);

    expect((await accountData(db, USER, hash, { action: "claim", confirm: true })).profile!.total).toBe(1);
    expect((await refusal(accountData(db, OTHER, hash, { action: "claim", confirm: true }))).status).toBe(409);
    // Claimed for good, for the same login as well.
    for (const user of [USER, OTHER]) expect((await refusal(exchange(user))).status).toBe(409);
    expect((await accountData(db, OTHER, null)).profile!.total).toBe(0);
  });

  it("repeats an exchange whose reply was lost, and the filings can still be claimed", async () => {
    rows = [filing()];
    legacy.set(sha(PLAYER), null);
    const lost = await exchange();
    const retried = await exchange();
    expect(retried).toEqual(lost);
    expect(guests.size).toBe(1);
    expect((await refusal(exchange(USER, null, "u".repeat(43)))).status).toBe(409); // another login
    const claimed = await accountData(db, USER, hashGuest(retried.guestToken!), { action: "claim", confirm: true });
    expect(claimed.profile!.progress.filings).toBe(1);
  });

  it("exchanges only for a signed-in account", async () => {
    legacy.set(sha(PLAYER), null);
    guests.set("live", null);
    for (const hash of [null, "live"]) expect((await refusal(exchange(null, hash))).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("never falls back to a random token", async () => {
    legacy.set(sha(PLAYER), null);
    const action: AccountAction = { action: "exchange", player: PLAYER };
    for (const token of [undefined, "", "short", `${TOKEN}t`, `${TOKEN.slice(1)}=`]) {
      expect((await refusal(accountData(db, USER, null, action, token))).status).toBe(503);
    }
    expect(calls).toEqual([]);
    expect(JSON.stringify(log.mock.calls)).not.toContain(PLAYER);
  });

  it("refuses an exchange with a live guest session, or anything but the game's own ID", async () => {
    guests.set("live", null);
    expect((await refusal(exchange(USER, "live"))).status).toBe(409);
    for (const player of ["", "devSebb", `${PLAYER} `, sha(PLAYER), undefined, [PLAYER]]) {
      expect((await refusal(accountData(db, USER, null, { action: "exchange", player } as AccountAction, TOKEN))).status).toBe(400);
    }
    expect(names()).toEqual(["gd_guest"]);
  });

  it("tells a browser with no filings apart from one that was already exchanged", async () => {
    const unknown = await refusal(exchange());
    legacy.set(sha(PLAYER), "earlier");
    const repeated = await refusal(exchange());
    expect([unknown.status, repeated.status]).toEqual([403, 409]);
    expect(unknown.message).not.toBe(repeated.message);
  });

  it("does not spend the one exchange if the signed-in profile can't be returned with it", async () => {
    legacy.set(sha(PLAYER), null);
    override.gd_history = () => fail("57014");
    expect((await refusal(exchange())).status).toBe(503);
    expect(names()).not.toContain("gd_exchange");
  });

  it("claims only for a signed-in account with a guest cookie and explicit consent", async () => {
    guests.set("live", null);
    expect((await refusal(accountData(db, null, "live", { action: "claim", confirm: true }))).status).toBe(401);
    expect((await refusal(accountData(db, USER, null, { action: "claim", confirm: true }))).status).toBe(409);
    expect((await refusal(accountData(db, USER, "live", { action: "claim" } as AccountAction))).status).toBe(400);
    expect(calls).toEqual([]);
    expect((await refusal(accountData(db, USER, "unknown", { action: "claim", confirm: true }))).status).toBe(403);
  });
});

describe("robot looks", () => {
  const equip = (look: unknown, name = "Pip", world = "depot") => ({ action: "equip", world, name, look }) as AccountAction;
  const founders: Look = { paint: "founders", pin: "none" };

  it("equips what the account's own shifts have earned, and restores the factory look", async () => {
    expect((await refusal(accountData(db, USER, null, equip(founders)))).status).toBe(403);
    rows = [filing({ owner: USER })];
    const result = await accountData(db, USER, null, equip({ ...founders, note: "x" }));
    expect(calls.find(([name]) => name === "gd_equip")).toEqual(["gd_equip", { p_user: USER, p_key: "depot:Pip", p_look: founders }]);
    expect(result.profile!.progress.looks).toEqual({ "depot:Pip": founders });
    expect((await accountData(db, OTHER, null)).profile!.progress.looks).toEqual({});
    expect((await accountData(db, USER, null, equip(FACTORY))).profile!.progress.looks).toEqual({});
  });

  it("refuses strangers, unknown robots and unknown or unearned looks without a write", async () => {
    rows = [filing({ owner: USER, cases: [] })];
    expect((await refusal(accountData(db, null, null, equip(founders)))).status).toBe(401);
    for (const action of [equip(founders, "Olive"), equip(founders, "Pip", "depot:Pip"), equip(founders, undefined, "clean-city")]) {
      expect((await refusal(accountData(db, USER, null, action))).status).toBe(400);
    }
    for (const look of [undefined, null, "signal"]) expect((await refusal(accountData(db, USER, null, equip(look)))).status).toBe(400);
    for (const look of [{ paint: "night", pin: "none" }, { paint: "signal", pin: "laurel" }, { paint: "gold", pin: "none" }, { paint: "signal" }]) {
      expect((await refusal(accountData(db, USER, null, equip(look)))).status).toBe(403);
    }
    expect(names()).not.toContain("gd_equip");
  });
});

describe("failures", () => {
  const cases: [string, AccountAction | undefined][] = [
    ["gd_guest", undefined], ["gd_history", undefined], ["gd_looks", undefined], ["gd_budget", saveDepot], ["gd_save", saveDepot],
    ["gd_claim", { action: "claim", confirm: true }], ["gd_equip", { action: "equip", world: "depot", name: "Pip", look: { paint: "signal", pin: "none" } }],
  ];

  it.each(cases)("never reports success when %s fails or answers nothing, and logs no private detail", async (name, action) => {
    guests.set("live", null);
    for (const reply of [fail("PGRST202"), { data: null, error: { message: "private detail" } }, { data: null, error: null }]) {
      override = { [name]: () => reply };
      const error = await refusal(accountData(db, USER, "live", action));
      expect(error.status).toBeGreaterThanOrEqual(500);
      expect(error.message).not.toContain("private detail");
    }
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/private detail|live|1111/);
  });

  it("treats an unconfirmed write as a failure", async () => {
    guests.set("live", null);
    for (const [name, action] of cases.filter(([name]) => name === "gd_claim" || name === "gd_equip")) {
      override = { [name]: () => ({ data: false, error: null }) };
      expect((await refusal(accountData(db, USER, "live", action))).status).toBe(503);
    }
    override = { gd_exchange: () => ({ data: false, error: null }) };
    expect((await refusal(accountData(db, USER, null, { action: "exchange", player: PLAYER }, TOKEN))).status).toBe(503);
  });

  it("passes on the database's identity and conflict refusals", async () => {
    for (const [code, status] of [["PT403", 403], ["PT409", 409]] as const) {
      override = { gd_save: () => fail(code) };
      expect(await refusal(accountData(db, USER, null, saveDepot))).toMatchObject({ status, message: expect.not.stringContaining("private detail") });
    }
  });

  it("blocks an unreadable record instead of showing part of it", async () => {
    rows = [filing({ owner: USER }), { ...filing({ owner: USER }), score: null as unknown as number }];
    expect((await refusal(accountData(db, USER, null))).status).toBe(500);
  });

  it("leaves auth actions to the auth layer", async () => {
    for (const action of [{ action: "signout" }, { action: "delete", password: "x", confirm: true }, { action: "other" }]) {
      expect((await refusal(accountData(db, USER, null, action as AccountAction))).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });
});
