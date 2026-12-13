import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountError, type AccountResponse, type EquipAction, type SaveAction } from "../../../lib/account/types";
import { EMPTY, type Progress } from "../../../lib/garage/model";
import { DEFAULT_INCENTIVES } from "../../../lib/sim/types";
import { DEPOT, contestFor } from "../../../lib/worlds/catalog";
import type { accountRequest } from "../client";
import { createSync } from "./store";

const ME = "crew@example.com", OTHER = "rival@example.com";
const progressWith = (shifts: number): Progress => ({ ...EMPTY, shifts });
const OUT: AccountResponse = { available: true, email: null, guest: false, profile: null };
const GUEST: AccountResponse = { ...OUT, guest: true };
const UNAVAILABLE: AccountResponse = { ...OUT, available: false };
const as = (email: string, shifts = 1): AccountResponse => ({
  available: true, email, guest: false, profile: { progress: progressWith(shifts), history: [], total: shifts },
});
const save: SaveAction = {
  action: "save", contest: contestFor(DEPOT, "2026-12-11"), memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }],
};
const equip: EquipAction = { action: "equip", world: "depot", name: "Pip", look: { paint: "signal", pin: "none" } };

const request = vi.fn<typeof accountRequest>();
const unwatch = vi.fn();
const settled = () => new Promise<void>(resolve => setTimeout(resolve));
const sent = () => request.mock.calls.flatMap(([action]) => action ?? []);

/** Web Locks as two tabs see them: one queue by name. */
function lockManager() {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    request: vi.fn((_name: string, run: () => unknown) => {
      const turn = queue.then(run);
      queue = turn.catch(() => undefined);
      return turn;
    }),
  };
}

function stubPage(origin = "http://localhost:3199", navigator: object = { locks: lockManager() }) {
  vi.stubGlobal("window", Object.assign(new EventTarget(), { location: { origin }, navigator }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
}

function tab() {
  let change!: (elsewhere: boolean) => void;
  const sync = createSync(request, notify => {
    change = notify;
    return unwatch;
  });
  return { sync, view: sync.getView, change: (elsewhere: boolean) => change(elsewhere) };
}

async function opened(state: AccountResponse) {
  request.mockResolvedValueOnce(state);
  const page = tab();
  const notify = vi.fn();
  const stop = page.sync.subscribe(notify);
  await settled();
  request.mockClear();
  notify.mockClear();
  return { ...page, notify, stop };
}

beforeEach(() => {
  request.mockReset().mockRejectedValue(new Error("unexpected request"));
  unwatch.mockClear();
  stubPage();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("one shared record", () => {
  it("asks once for a whole fleet, then lets go of everything private with the last listener", async () => {
    request.mockResolvedValue(as(ME, 3));
    const { sync, view } = tab();
    expect(view().status).toBe("checking");
    const stops = Array.from({ length: 14 }, () => sync.subscribe(vi.fn()));
    await settled();
    expect(request.mock.calls).toEqual([[]]);
    expect(view()).toMatchObject({ status: "account", email: ME, available: true, progress: { shifts: 3 }, change: null });
    expect(view()).not.toHaveProperty("history");
    const { identity } = view();
    stops.slice(1).forEach(stop => stop());
    expect(view().email).toBe(ME);
    expect(unwatch).not.toHaveBeenCalled();
    stops[0]();
    expect(unwatch).toHaveBeenCalledOnce();
    expect(view()).toMatchObject({ status: "checking", email: null, progress: null });
    expect(view().identity).toBeGreaterThan(identity);
    expect(JSON.stringify(view())).not.toContain(ME);
    sync.subscribe(vi.fn());
    await settled();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([
    "https://goaldiggers.example", "https://localhost:3199", "http://localhost", "http://localhost.evil.test:3199",
    "http://192.168.1.4:3199",
  ])("never asks, and never sends, from %s", async origin => {
    stubPage(origin);
    const { sync, view } = tab();
    const stop = sync.subscribe(vi.fn());
    sync.refresh();
    window.dispatchEvent(new Event("focus"));
    await settled();
    expect(view()).toMatchObject({ status: "browser", available: false, change: null });
    const { identity } = view();
    expect(await sync.send(save, identity)).toMatchObject({ ok: false, retry: false });
    sync.forget();
    stop();
    expect(view()).toMatchObject({ status: "browser", identity });
    expect(request).not.toHaveBeenCalled();
  });

  it("uses the browser's Garage when nobody is signed in, or accounts are off", async () => {
    expect((await opened(GUEST)).view()).toMatchObject({ status: "browser", available: true, guest: true, progress: null, change: null });
    expect((await opened(UNAVAILABLE)).view()).toMatchObject({ status: "browser", available: false, guest: false, change: null });
  });

  it("says when the first check fails, and recovers when the connection does", async () => {
    const { sync, view } = tab();
    sync.subscribe(vi.fn());
    await settled();
    expect(view()).toMatchObject({ status: "browser", available: false, change: "offline" });
    request.mockResolvedValueOnce(OUT);
    window.dispatchEvent(new Event("online"));
    await settled();
    expect(view()).toMatchObject({ status: "browser", available: true, change: null });
  });
});

describe("keeping it current", () => {
  it.each([["a tab shown again", () => document.dispatchEvent(new Event("visibilitychange"))],
    ["a window focused again", () => window.dispatchEvent(new Event("focus"))]])("checks an ended session on %s", async (_, comeBack) => {
    const { view } = await opened(as(ME));
    const { identity } = view();
    request.mockResolvedValueOnce(OUT);
    comeBack();
    comeBack(); // one request, however the browser announces it
    expect(view().email).toBe(ME); // nothing flickers while a still-valid session is checked
    await settled();
    expect(request).toHaveBeenCalledOnce();
    expect(view()).toMatchObject({ status: "browser", email: null, progress: null, change: "signed-out", identity: identity + 1 });
  });

  it("keeps the same objects for the same answer, so the fleet isn't repainted", async () => {
    const { view, notify } = await opened(as(ME));
    const before = view();
    request.mockResolvedValueOnce(structuredClone(as(ME)));
    window.dispatchEvent(new Event("focus"));
    await settled();
    expect(view()).toBe(before);
    expect(notify).not.toHaveBeenCalled();
  });

  it("checks a page that stays open for expiry, but not while it is hidden", async () => {
    vi.useFakeTimers();
    request.mockResolvedValueOnce(as(ME));
    const { sync, view } = tab();
    const stop = sync.subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    request.mockClear();
    Object.assign(document, { visibilityState: "hidden" });
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect(request).not.toHaveBeenCalled();
    Object.assign(document, { visibilityState: "visible" });
    request.mockResolvedValueOnce(as(ME));
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    request.mockResolvedValueOnce(OUT);
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect(request).toHaveBeenCalledTimes(2);
    expect(view().change).toBe("signed-out");
    stop();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("drops the account at once when another tab changes it, and tells a switch from a return", async () => {
    const { view, change } = await opened(as(ME));
    const { identity } = view();
    request.mockResolvedValueOnce(as(ME, 2));
    change(true);
    expect(view()).toMatchObject({ status: "checking", email: null, progress: null });
    await settled();
    expect(view()).toMatchObject({ email: ME, identity, change: null, progress: { shifts: 2 } }); // the same player: drafts survive
    request.mockResolvedValueOnce(as(OTHER, 9));
    change(true);
    await settled();
    expect(view()).toMatchObject({ email: OTHER, identity: identity + 1, change: "switched", progress: { shifts: 9 } });
  });

  it("lets only the newest check answer", async () => {
    const { view, change } = await opened(as(ME));
    const slow = Promise.withResolvers<AccountResponse>();
    request.mockReturnValueOnce(slow.promise);
    window.dispatchEvent(new Event("focus"));
    request.mockResolvedValueOnce(OUT);
    change(true);
    await settled();
    slow.resolve(as(ME));
    await settled();
    expect(view()).toMatchObject({ status: "browser", email: null, change: "signed-out" });
  });

  it.each(["throws", "answers unavailable"])("falls back to the browser's Garage when a check %s", async how => {
    const { view } = await opened(as(ME));
    if (how === "answers unavailable") request.mockResolvedValueOnce(UNAVAILABLE);
    window.dispatchEvent(new Event("focus"));
    await settled();
    expect(view()).toMatchObject({ status: "browser", email: null, progress: null, change: "offline", available: false });
  });

  it("keeps nothing private in a page the browser caches, and ignores an answer that arrives there", async () => {
    const { view } = await opened(as(ME));
    const late = Promise.withResolvers<AccountResponse>();
    request.mockReturnValueOnce(late.promise);
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("pagehide"));
    expect(view()).toMatchObject({ status: "checking", email: null, progress: null });
    late.resolve(as(ME));
    await settled();
    expect(view().status).toBe("checking");
    request.mockResolvedValueOnce(OUT);
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await settled();
    expect(view()).toMatchObject({ status: "browser", available: true, change: null });
  });
});

describe("saving to the record on screen", () => {
  it("checks who is signed in, sends exactly one action and shows its answer", async () => {
    const { sync, view } = await opened(as(ME));
    const { identity } = view();
    request.mockResolvedValueOnce({ ...as(ME), context: "just checked" })
      .mockResolvedValueOnce({ ...as(ME, 2), message: "Shift saved privately.", context: "after" });
    expect(await sync.send(save, identity)).toEqual({ ok: true, text: "Shift saved privately.", retry: false, identity });
    expect(request.mock.calls).toEqual([[], [save, "just checked"]]);
    expect(view().progress?.shifts).toBe(2);
    expect(view(), "the context isn't kept").not.toHaveProperty("context");
    request.mockResolvedValueOnce(as(ME)).mockResolvedValueOnce(as(ME, 3));
    expect((await sync.send(equip, identity)).ok).toBe(true);
    expect(sent()).toEqual([save, equip]);
  });

  it.each([["signed out", OUT], ["switched", as(OTHER)], ["signed in", as(ME)]])("sends nothing once someone has %s unseen", async (how, now) => {
    const { sync, view } = await opened(how === "signed in" ? OUT : as(ME));
    const { identity } = view();
    request.mockResolvedValue(now);
    for (const action of [save, equip]) {
      const result = await sync.send(action, identity);
      expect(result).toMatchObject({ ok: false, text: expect.stringContaining("nothing was saved") });
      expect(result.identity).toBe(view().identity); // so the message outlives the switch it reports
    }
    expect(view()).toMatchObject({ email: now.email, identity: identity + 1 });
    expect(sent()).toEqual([]);
  });

  it("sends nothing for an earlier player, or before anyone is known", async () => {
    const { sync, view, change } = await opened(as(ME));
    expect((await sync.send(save, view().identity - 1)).ok).toBe(false);
    request.mockReturnValueOnce(new Promise(() => {}));
    change(true);
    expect(view().status).toBe("checking");
    expect((await sync.send(save, view().identity)).ok).toBe(false);
    expect(sent()).toEqual([]);
  });

  it("reports an ended session and shows that it ended", async () => {
    const { sync, view } = await opened(as(ME));
    request.mockResolvedValueOnce(as(ME)).mockRejectedValueOnce(new AccountError("Your session has ended. Sign in again.", 401))
      .mockResolvedValueOnce(OUT);
    const result = await sync.send(equip, view().identity);
    expect(result).toEqual({ ok: false, text: "Your session has ended. Sign in again.", retry: true, identity: view().identity });
    expect(view()).toMatchObject({ status: "browser", change: "signed-out" });
  });

  it("never calls an unheard answer a failure or a success", async () => {
    const { sync, view } = await opened(GUEST);
    request.mockResolvedValueOnce(GUEST).mockRejectedValueOnce(new AccountError("Can’t reach the account service.", 0)).mockResolvedValueOnce(GUEST);
    const result = await sync.send(save, view().identity);
    expect(result).toMatchObject({ ok: false, retry: true, text: expect.stringContaining("Couldn’t confirm") });
    request.mockRejectedValueOnce(new AccountError("Can’t reach the account service.", 0)).mockResolvedValueOnce(GUEST);
    expect((await sync.send(save, view().identity)).text).toBe("Can’t reach the account service."); // nothing had been sent
  });

  it.each([[400, "That shift is closed", false], [429, "Too many saves.", true]])("passes on a %i without asking again", async (status, text, retry) => {
    const { sync, view } = await opened(as(ME));
    request.mockResolvedValueOnce(as(ME)).mockRejectedValueOnce(new AccountError(text, status));
    expect(await sync.send(save, view().identity)).toMatchObject({ ok: false, text, retry });
    expect(request).toHaveBeenCalledTimes(2);
    expect(view().email).toBe(ME);
  });

  it("owns up when the account changed under a request that was already sent", async () => {
    const { sync, view } = await opened(as(ME));
    request.mockResolvedValueOnce(as(ME)).mockResolvedValueOnce(as(OTHER));
    expect(await sync.send(equip, view().identity)).toMatchObject({ ok: false, text: expect.stringContaining("changed as this was sent") });
    expect(view().email).toBe(OTHER);
    request.mockResolvedValueOnce(as(OTHER)).mockResolvedValueOnce({ ...GUEST, message: "Shift saved privately." });
    expect(await sync.send(save, view().identity)).toMatchObject({ ok: true, text: expect.stringContaining("changed as this was sent") });
  });

  it("ignores its own announcement, but not a sign-out that overtakes the answer", async () => {
    const { sync, view, change } = await opened(as(ME));
    const answer = Promise.withResolvers<AccountResponse>();
    request.mockResolvedValueOnce(as(ME)).mockReturnValueOnce(answer.promise);
    const saving = sync.send(save, view().identity);
    await settled();
    change(false);
    expect(view().email).toBe(ME);
    expect(request).toHaveBeenCalledTimes(2);
    request.mockResolvedValue(OUT);
    change(true);
    await settled();
    answer.resolve(as(ME, 2));
    await saving;
    await settled();
    expect(view()).toMatchObject({ status: "browser", email: null, progress: null });
  });

  it("drops the account when the server says it has changed, before it knows who is there now", async () => {
    const { sync, view } = await opened(as(ME));
    const check = Promise.withResolvers<AccountResponse>();
    request.mockResolvedValueOnce(as(ME)).mockRejectedValueOnce(new AccountError("It has changed, so nothing was done.", 409))
      .mockReturnValueOnce(check.promise);
    const sending = sync.send(equip, view().identity);
    await settled();
    expect(view()).toMatchObject({ status: "checking", email: null, progress: null });
    check.resolve(as(OTHER, 9));
    expect(await sending).toEqual({ ok: false, text: "It has changed, so nothing was done.", retry: true, identity: view().identity });
    expect(view()).toMatchObject({ email: OTHER, change: "switched" });
  });

  describe("when someone else signs in before it settles", () => {
    /** One player's request is out. Another tab signs someone else in, and this page finds out. */
    async function overtaken(action: SaveAction | EquipAction) {
      const page = await opened(as(ME));
      const asker = page.view().identity, late = Promise.withResolvers<AccountResponse>();
      request.mockResolvedValueOnce(as(ME)).mockReturnValueOnce(late.promise);
      const sending = page.sync.send(action, asker);
      await settled();
      request.mockResolvedValueOnce(as(OTHER, 9));
      page.change(true);
      await settled();
      expect(page.view()).toMatchObject({ email: OTHER, identity: asker + 1 });
      return { ...page, asker, late, sending };
    }

    it("keeps the receipt with the player who saved", async () => {
      const { view, asker, late, sending } = await overtaken(save);
      request.mockResolvedValueOnce(as(OTHER, 9));
      late.resolve({ ...as(ME, 2), message: "Shift saved privately." });
      expect(await sending).toEqual({ ok: true, text: "Shift saved privately.", retry: false, identity: asker });
      await settled();
      expect(view()).toMatchObject({ email: OTHER, progress: { shifts: 9 } });
    });

    it.each([[0, "Can’t reach it."], [400, "That shift is closed"], [429, "Too many saves."], [401, "Your session has ended."], [503, "Unavailable."]])(
      "keeps a %i with them too", async (status, text) => {
        const { view, asker, late, sending } = await overtaken(save);
        request.mockResolvedValue(as(OTHER, 9));
        late.reject(new AccountError(text, status));
        expect(await sending).toMatchObject({ ok: false, identity: asker });
        expect(view()).toMatchObject({ email: OTHER, identity: asker + 1 });
      });

    it("lets the new player save while the first request is still out", async () => {
      const { sync, view, asker, late, sending } = await overtaken(save);
      request.mockResolvedValueOnce(as(OTHER, 9)).mockResolvedValueOnce({ ...as(OTHER, 10), message: "Shift saved privately." });
      expect(await sync.send(save, view().identity)).toEqual({ ok: true, text: "Shift saved privately.", retry: false, identity: asker + 1 });
      expect(view()).toMatchObject({ email: OTHER, progress: { shifts: 10 } });
      request.mockResolvedValueOnce(as(OTHER, 10));
      late.resolve(as(ME, 2));
      expect((await sending).identity).toBe(asker);
      await settled();
      expect(view()).toMatchObject({ email: OTHER, progress: { shifts: 10 } });
    });
  });

  describe("when a focus check finds someone else, and no other tab said so", () => {
    const red: Progress = { ...progressWith(9), looks: { "depot:Pip": { paint: "service", pin: "none" } } };
    const theirs: AccountResponse = { ...as(OTHER), profile: { progress: red, history: [], total: 9 } };

    it.each([["before", save], ["before", equip], ["after", save], ["after", equip]] as const)(
      "keeps them, their totals and their looks when the check answers %s the first player's request", async (order, action) => {
        const { sync, view, notify } = await opened(as(ME));
        const { identity } = view();
        const late = Promise.withResolvers<AccountResponse>(), check = Promise.withResolvers<AccountResponse>();
        request.mockResolvedValueOnce(as(ME)).mockReturnValueOnce(late.promise).mockReturnValueOnce(check.promise).mockResolvedValue(theirs);
        const sending = sync.send(action, identity);
        await settled();
        window.dispatchEvent(new Event("focus"));
        const answers = [() => check.resolve(theirs), () => late.resolve({ ...as(ME, 2), message: "Saved." })];
        for (const answer of order === "before" ? answers : answers.toReversed()) {
          answer();
          await settled();
        }
        expect(await sending).toMatchObject({ ok: true, identity }); // the first player's receipt stays theirs
        expect(view()).toMatchObject({ email: OTHER, identity: identity + 1, progress: red, change: "switched" });
        // Nothing from the late answer was ever on screen.
        expect(notify).toHaveBeenCalledOnce();
      });

    it("asks again when it was the same player all along, so their totals include the save", async () => {
      const { sync, view } = await opened(as(ME, 1));
      const { identity } = view();
      const late = Promise.withResolvers<AccountResponse>();
      // The check is answered before the save is counted.
      request.mockResolvedValueOnce(as(ME, 1)).mockReturnValueOnce(late.promise).mockResolvedValueOnce(as(ME, 1)).mockResolvedValueOnce(as(ME, 2));
      const sending = sync.send(save, identity);
      await settled();
      window.dispatchEvent(new Event("focus"));
      await settled();
      late.resolve(as(ME, 2));
      expect(await sending).toMatchObject({ ok: true, identity });
      await settled();
      expect(view()).toMatchObject({ email: ME, identity, progress: { shifts: 2 }, change: null });
    });

    it("keeps them when that check was already out before the save began", async () => {
      const { sync, view, notify } = await opened(as(ME));
      const late = Promise.withResolvers<AccountResponse>(), check = Promise.withResolvers<AccountResponse>();
      request.mockReturnValueOnce(check.promise).mockResolvedValueOnce(as(ME)).mockReturnValueOnce(late.promise).mockResolvedValue(theirs);
      window.dispatchEvent(new Event("focus"));
      const sending = sync.send(save, view().identity);
      await settled();
      check.resolve(theirs);
      await settled();
      late.resolve({ ...as(ME, 2), message: "Saved." });
      await sending;
      await settled();
      expect(view()).toMatchObject({ email: OTHER, progress: red });
      expect(notify).toHaveBeenCalledOnce();
    });
  });

  it("still tells the player who asked when the service goes away", async () => {
    const { sync, view } = await opened(as(ME));
    request.mockResolvedValueOnce(as(ME)).mockRejectedValueOnce(new AccountError("Can’t reach the account service.", 0)).mockResolvedValueOnce(UNAVAILABLE);
    const result = await sync.send(save, view().identity);
    expect(view()).toMatchObject({ status: "browser", change: "offline" });
    expect(result).toMatchObject({ ok: false, text: expect.stringContaining("Couldn’t confirm"), identity: view().identity });
  });

  it("finishes a save after its page is left, without bringing the account back", async () => {
    const { sync, view, stop } = await opened(as(ME));
    const answer = Promise.withResolvers<AccountResponse>();
    request.mockResolvedValueOnce(as(ME)).mockReturnValueOnce(answer.promise);
    const saving = sync.send(save, view().identity);
    await settled();
    stop();
    answer.resolve({ ...as(ME, 2), message: "Shift saved privately." });
    expect(await saving).toMatchObject({ ok: true, text: "Shift saved privately." });
    expect(view()).toMatchObject({ status: "checking", email: null, progress: null });
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe("the first guest save", () => {
  /** A server that gives every save without a cookie its own guest session, and a browser that keeps the last one. */
  function server({ keepsCookies = true, cookie = null as string | null, endsAsSent = false } = {}) {
    let issued = 0;
    const logs = new Map<string, number>();
    request.mockImplementation(async action => {
      if (action && endsAsSent) { // expired or claimed after the check said it was there
        cookie = null;
        endsAsSent = false;
      }
      const held = cookie; // what the request left with
      await settled();
      if (!action) return { ...OUT, guest: held !== null };
      const log = held ?? `guest-${++issued}`;
      logs.set(log, (logs.get(log) ?? 0) + 1);
      await settled();
      if (keepsCookies) cookie = log;
      return { ...GUEST, message: "Shift saved privately." };
    });
    return logs;
  }

  async function tabs(count: number) {
    const open = Array.from({ length: count }, tab);
    open.forEach(({ sync }) => sync.subscribe(vi.fn()));
    await vi.waitFor(() => open.forEach(({ view }) => expect(view().available).toBe(true)));
    return open;
  }

  it("takes turns across tabs, so both shifts reach one guest log", async () => {
    const logs = server();
    const open = await tabs(2);
    const results = await Promise.all(open.map(({ sync, view }) => sync.send(save, view().identity)));
    expect(results.map(result => result.ok)).toEqual([true, true]);
    expect([...logs]).toEqual([["guest-1", 2]]);
    expect(window.navigator.locks.request).toHaveBeenCalledTimes(2);
    expect(open[1].view().guest).toBe(true);
  });

  describe.each([["missing", {}], ["denied", { locks: { request: async () => { throw new Error("denied"); } } }]])(
    "when Web Locks are %s", (_, navigator) => {
      beforeEach(() => stubPage(undefined, navigator));

      it("starts no guest log from either of two tabs, and says what to do instead", async () => {
        const logs = server();
        const open = await tabs(2);
        const results = await Promise.all(open.map(({ sync, view }) => sync.send(save, view().identity)));
        for (const result of results) {
          expect(result).toMatchObject({ ok: false, retry: false, text: expect.stringMatching(/nothing was saved\. Sign in to save, or use an up-to-date browser/) });
        }
        expect(logs.size).toBe(0);
        expect(sent()).toEqual([]);
      });

      it("doesn't add to a guest log that exists either, as it could end first and be replaced", async () => {
        const logs = server({ cookie: "guest-0" });
        const [{ sync, view }] = await tabs(1);
        expect(view().guest).toBe(true);
        expect(await sync.send(save, view().identity)).toMatchObject({ ok: false, retry: false, text: expect.stringContaining("nothing was saved") });
        expect(logs.size).toBe(0);
        expect(sent()).toEqual([]);
      });

      it("still saves for an account", async () => {
        const { sync, view } = await opened(as(ME));
        request.mockResolvedValueOnce(as(ME)).mockResolvedValueOnce(as(ME, 2));
        expect((await sync.send(save, view().identity)).ok).toBe(true);
        expect(view().progress?.shifts).toBe(2);
      });
    });

  it("takes turns when the guest session ends under two saves, so both reach its one replacement", async () => {
    const logs = server({ cookie: "guest-0", endsAsSent: true });
    const open = await tabs(2);
    const results = await Promise.all(open.map(({ sync, view }) => sync.send(save, view().identity)));
    expect(results.map(result => result.ok)).toEqual([true, true]);
    expect([...logs]).toEqual([["guest-1", 2]]);
  });

  it("never makes an account wait behind a guest's turn", async () => {
    Object.assign(window.navigator, { locks: { request: vi.fn(() => new Promise(() => {})) } }); // another tab holds it
    const { sync, view } = await opened(as(ME));
    request.mockResolvedValueOnce(as(ME)).mockResolvedValueOnce(as(ME, 2));
    expect((await sync.send(save, view().identity)).ok).toBe(true);
    expect(window.navigator.locks.request).not.toHaveBeenCalled();
  });

  it("doesn't claim a save the browser can never reach again", async () => {
    server({ keepsCookies: false });
    const [{ sync, view }] = await tabs(1);
    expect(await sync.send(save, view().identity)).toMatchObject({ ok: false, retry: true, text: expect.stringContaining("Allow cookies") });
    expect(view().guest).toBe(false);
  });
});
