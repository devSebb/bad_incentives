import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountError, type AccountAction, type AccountState, type SaveAction } from "../../lib/account/types";
import { EMPTY } from "../../lib/garage/model";
import { DEFAULT_INCENTIVES } from "../../lib/sim/types";
import { DEPOT, contestFor } from "../../lib/worlds/catalog";
import { createSession } from "./session";
import { createSync } from "./sync/store";
import { inTurn } from "./turns";

const settled = () => new Promise<void>(resolve => setTimeout(resolve));

/** Web Locks as every tab sees them: one queue by name. Asking again from inside a turn would wait forever. */
function lockManager() {
  const queues = new Map<string, Promise<unknown>>();
  return {
    request: vi.fn((name: string, run: () => unknown) => {
      const turn = (queues.get(name) ?? Promise.resolve()).then(run);
      queues.set(name, turn.catch(() => undefined));
      return turn;
    }),
  };
}
const denied = { request: vi.fn(async () => { throw new DOMException("denied", "SecurityError"); }) };

let locks: ReturnType<typeof lockManager>;
function stubPage(navigator: object) {
  vi.stubGlobal("window", Object.assign(new EventTarget(), { location: { origin: "http://localhost:3199" }, navigator }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
}
beforeEach(() => {
  locks = lockManager();
  stubPage({ locks });
});
afterEach(() => vi.unstubAllGlobals());

describe("inTurn", () => {
  it("runs one at a time under one lock, and says the turn covers every tab", async () => {
    const order: string[] = [];
    const job = (name: string) => inTurn(async everyTab => {
      order.push(`${name} starts`);
      await settled();
      order.push(`${name} ends`);
      return [name, everyTab];
    });
    expect(await Promise.all([job("a"), job("b")])).toEqual([["a", true], ["b", true]]);
    expect(order).toEqual(["a starts", "a ends", "b starts", "b ends"]);
    expect(locks.request.mock.calls.map(([name]) => name)).toEqual(["gd.account.save", "gd.account.save"]);
  });

  it.each([["missing", {}], ["denied", { locks: denied }]])("takes turns within this tab only when Web Locks are %s", async (_, navigator) => {
    stubPage(navigator);
    const order: number[] = [];
    const job = (n: number) => inTurn(async everyTab => {
      await settled();
      order.push(n);
      return everyTab;
    });
    expect(await Promise.all([job(1), job(2), job(3)])).toEqual([false, false, false]);
    expect(order).toEqual([1, 2, 3]);
  });

  it.each([["with", true], ["without", false]])("passes on a failure once and lets the next in, %s locks", async (_, supported) => {
    if (!supported) stubPage({});
    const run = vi.fn().mockRejectedValueOnce(new Error("failed")).mockResolvedValueOnce("next");
    const results = await Promise.allSettled([inTurn(run), inTurn(run)]);
    expect(results).toMatchObject([{ status: "rejected", reason: { message: "failed" } }, { status: "fulfilled", value: "next" }]);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe("tabs sharing one browser's cookies", () => {
  const ME = "crew@example.com", OTHER = "rival@example.com";
  const save: SaveAction = { action: "save", contest: contestFor(DEPOT, "2026-12-11"), memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }] };
  const exchange: AccountAction = { action: "exchange", player: "3f2504e0-4f89-41d3-9a0c-0305e82c3301" };

  /** The route's rules for cookies and context, with a pause on each side so that requests overlap. */
  function browser(start: { email: string | null; guest: string | null }) {
    const cookies = { ...start };
    const done: [string, string | null, string | null][] = []; // what was done, for which account, with which guest session
    let issued = 0;
    /** Runs as a POST sets off, once: another tab getting in after this one's check. */
    const race: { swap?: () => void } = {};
    const contextOf = (held: typeof cookies) => `context of ${held.email} and ${held.guest}`;
    const state = (held: typeof cookies): AccountState => ({
      available: true, email: held.email, guest: held.guest !== null, context: contextOf(held),
      profile: held.email === null ? null : { progress: EMPTY, history: [], total: 0 },
    });
    async function request(action?: AccountAction, context?: string) {
      if (action && race.swap) {
        race.swap();
        delete race.swap;
      }
      const held = { ...cookies };
      await settled();
      if (!action) return state(held);
      if (context !== contextOf(held)) throw new AccountError("The account or guest session has changed, so nothing was done.", 409);
      if (action.action === "exchange" && held.guest !== null) throw new AccountError("Link the guest session first.", 409);
      const changes: Partial<typeof cookies> = {};
      if (action.action === "exchange" || (action.action === "save" && held.email === null && held.guest === null)) changes.guest = `guest-${++issued}`;
      done.push([action.action, held.email, changes.guest ?? held.guest]);
      if (action.action === "claim") changes.guest = null;
      await settled();
      Object.assign(cookies, changes); // Set-Cookie touches only the cookies it names
      return state({ ...held, ...changes });
    }
    return { cookies, done, race, request };
  }

  async function results(request: ReturnType<typeof browser>["request"]) {
    const sync = createSync(request, () => () => {});
    sync.subscribe(() => {});
    await vi.waitFor(() => expect(sync.getView().available).toBe(true));
    return sync;
  }
  async function accountPage(request: ReturnType<typeof browser>["request"]) {
    const session = createSession(request, () => () => {});
    session.attach();
    await vi.waitFor(() => expect(session.getView().account).not.toBeNull());
    return session;
  }

  it("gives two tabs' first guest saves one guest log", async () => {
    const { request, done, cookies } = browser({ email: null, guest: null });
    const tabs = [await results(request), await results(request)];
    const outcomes = await Promise.all(tabs.map(tab => tab.send(save, tab.getView().identity)));
    expect(outcomes.map(outcome => outcome.ok)).toEqual([true, true]);
    expect(done).toEqual([["save", null, "guest-1"], ["save", null, "guest-1"]]);
    expect(cookies.guest).toBe("guest-1");
  });

  it.each([["missing", {}], ["denied", { locks: denied }]])("creates no guest session from two tabs at once when Web Locks are %s", async (_, navigator) => {
    stubPage(navigator);
    const { request, done, cookies } = browser({ email: null, guest: null });
    const tabs = [await results(request), await results(request)];
    const outcomes = await Promise.all(tabs.map(tab => tab.send(save, tab.getView().identity)));
    for (const outcome of outcomes) {
      expect(outcome).toMatchObject({ ok: false, retry: false, text: expect.stringMatching(/nothing was saved.*Sign in to save/) });
    }
    expect(done).toEqual([]);

    cookies.email = ME;
    const page = await accountPage(request);
    await page.send(exchange);
    expect(page.getView()).toMatchObject({
      account: { email: ME, guest: false }, busy: null, notice: null, error: { action: "exchange", text: expect.stringContaining("nothing was sent") },
    });
    expect(done).toEqual([]);
    expect(cookies.guest).toBeNull();
  });

  it("without Web Locks, leaves an existing guest log alone but still saves for an account and links the log", async () => {
    stubPage({});
    const { request, done, cookies } = browser({ email: null, guest: "guest-0" });
    const guest = await results(request);
    expect(await guest.send(save, guest.getView().identity)).toMatchObject({ ok: false, text: expect.stringContaining("nothing was saved") });
    cookies.email = ME;
    const player = await results(request), page = await accountPage(request);
    expect((await player.send(save, player.getView().identity)).ok).toBe(true);
    await page.send({ action: "claim", confirm: true });
    expect(done).toEqual([["save", ME, "guest-0"], ["claim", ME, "guest-0"]]);
    expect(cookies.guest).toBeNull();
  });

  it("makes an exchange wait for a first guest save, then refuses it because the guest session is new", async () => {
    const { request, done, cookies } = browser({ email: null, guest: null });
    const guest = await results(request);
    cookies.email = ME;
    const page = await accountPage(request);
    cookies.email = null;
    const saving = guest.send(save, guest.getView().identity);
    await settled();
    const exchanging = page.send(exchange);
    expect(page.getView().busy).toBe("exchange");
    expect((await saving).ok).toBe(true);
    cookies.email = ME; // the same login is back by the time the exchange has its turn
    await exchanging;
    expect(done).toEqual([["save", null, "guest-1"]]);
    expect(cookies.guest).toBe("guest-1");
    expect(page.getView()).toMatchObject({ account: { email: ME, guest: true }, notice: expect.stringContaining("nothing was done"), error: null });
  });

  it.each<[string, AccountAction, Partial<{ email: string | null; guest: string | null }>]>([
    ["links to nobody else", { action: "claim", confirm: true }, { email: OTHER }],
    ["links no other guest session", { action: "claim", confirm: true }, { guest: "guest-9" }],
    ["deletes nobody else", { action: "delete", password: "the same password", confirm: true }, { email: OTHER }],
    ["shows nobody else's log", { action: "history", offset: 20 }, { email: OTHER }],
    ["moves no filings for someone else", exchange, { email: OTHER }],
  ])("%s when the cookies change between the check and the request", async (_, action, swap) => {
    const { request, done, race, cookies } = browser({ email: ME, guest: action.action === "exchange" ? null : "guest-0" });
    const page = await accountPage(request);
    const seen: (string | null | undefined)[] = [];
    page.subscribe(() => seen.push(page.getView().account?.email));
    race.swap = () => Object.assign(cookies, swap);
    await page.send(action);
    expect(done).toEqual([]);
    expect(page.getView()).toMatchObject({ account: { email: cookies.email }, busy: null, notice: expect.stringContaining("nothing was done") });
    expect(seen, "the old view goes before the new one comes").toContain(undefined);
  });

  it.each([["another account", OTHER], ["nobody", null]])("saves to nobody else when it is %s between the check and the request", async (_, email) => {
    const { request, done, race, cookies } = browser({ email: ME, guest: null });
    const sync = await results(request);
    const { identity } = sync.getView();
    for (const action of [save, { action: "equip", world: "depot", name: "Pip", look: { paint: "signal", pin: "none" } }] as const) {
      cookies.email = ME;
      sync.refresh();
      await vi.waitFor(() => expect(sync.getView().email).toBe(ME));
      race.swap = () => { cookies.email = email; };
      const outcome = await sync.send(action, sync.getView().identity);
      expect(outcome).toMatchObject({ ok: false, retry: true, text: expect.stringContaining("nothing was done"), identity: sync.getView().identity });
      expect(sync.getView()).toMatchObject({ email, progress: email ? EMPTY : null });
    }
    expect(sync.getView().identity).toBeGreaterThan(identity);
    expect(done).toEqual([]);
    expect(JSON.stringify(sync.getView())).not.toContain("context");
  });

  it("never asks for the lock from inside a turn", async () => {
    const { request, done } = browser({ email: ME, guest: "guest-0" });
    const page = await accountPage(request);
    await page.send({ action: "claim", confirm: true });
    expect(done).toHaveLength(1);
    expect(locks.request).toHaveBeenCalledOnce();
  });
});
