import { renderToStaticMarkup } from "react-dom/server";
import Link from "next/link";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordCompletion, robotKey } from "../../../lib/garage";
import { createSim, dailySeed, issueMemo, runShift, step } from "../../../lib/sim";
import { SHIFT_TICKS } from "../../../lib/sim/types";
import { CLEAN_CITY, DEPOT, contestFor } from "../../../lib/worlds/catalog";
import { citySeed, replayCity } from "../../../lib/worlds/clean-city/sim";
import { createCitySession } from "../../worlds/clean-city/shift/session";
import { submitFiling } from "../../worlds/depot/filing";
import { switchWorld } from "../../worlds/WorldSelector";
import { accountSync, CHECKING } from "../../account/sync/store";
import * as accountHooks from "../../account/sync/useAccount";
import GarageLink from "../GarageLink";
import ShiftReceipt from "../ShiftReceipt";
import { cityCompletion, depotCompletion, saveShift, type ShiftReward } from "./shift";

const date = "2026-12-11";
const contest = contestFor(DEPOT, date);
const current = () => true;

function depot() {
  const state = createSim(dailySeed(date), "running");
  step(state);
  issueMemo(state, { ...state.incentives, speedBonus: 4 });
  issueMemo(state, { ...state.incentives, damageFine: 1 });
  while (state.tick < SHIFT_TICKS - 1) step(state);
  const before = state.phase;
  step(state);
  const input = depotCompletion(contest, before, state)!;
  const receipt = {
    ...contest, rank: 1, totalRuns: 1, percentile: 0, firstAttempt: true,
    profit: state.ledger.profit, robotCredits: state.stats.robotCredits, loopholes: state.loopholes,
  };
  return { state, input, receipt };
}

function storage() {
  const data = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { data.set(key, value); }),
  };
}

function holdWrites() {
  const local = Promise.withResolvers<void>(), filing = Promise.withResolvers<void>();
  const startedFiling = Promise.withResolvers<void>();
  let first = true;
  const request = vi.fn(async (_key: string, write: () => unknown) => {
    if (first) {
      first = false;
      await local.promise;
    } else {
      startedFiling.resolve();
      await filing.promise;
    }
    return write();
  });
  const location = { href: "https://example.test/", assign: vi.fn() };
  vi.stubGlobal("window", { localStorage: storage(), navigator: { locks: { request } }, location });
  return { local, filing, startedFiling, request, location };
}

beforeEach(() => {
  const request = async (_key: string, write: () => unknown) => write();
  vi.stubGlobal("window", { localStorage: storage(), navigator: { locks: { request } } });
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("unexpected request"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("live shift to Garage", () => {
  it.each(["depot", "clean-city"] as const)("uses client navigation after a quick exit to the %s landing", world => {
    const link = GarageLink({ world });
    expect(link.type).toBe(Link);
    expect(link.props).toMatchObject({ href: `/garage?world=${world}`, prefetch: false });
  });

  it("ignores demos, unfinished shifts, missing contests and later frames of the closed shift", () => {
    const demo = createSim(1, "attract");
    for (let i = 0; i <= SHIFT_TICKS; i++) step(demo);
    expect(depotCompletion(contest, "attract", demo)).toBeNull();
    expect(depotCompletion(contest, "running", createSim(1, "running"))).toBeNull();
    const { state } = depot();
    expect(depotCompletion(null, "running", state)).toBeNull();
    expect(depotCompletion(contest, "attract", state)).toBeNull();
    step(state);
    expect(depotCompletion(contest, "ended", state)).toBeNull();
    expect(window.localStorage.setItem).not.toHaveBeenCalled();
  });

  it("keeps the frozen day, complete same-tick timeline and eight credits apart from the original replay and request", async () => {
    const { state, input, receipt } = depot();
    const original = structuredClone(state);
    expect(input.contest).toBe(contest);
    expect(input.memos.map(m => m.tick)).toEqual([0, 1, 1]);
    expect(input.memos[1].incentives).not.toBe(state.memos[1].incentives);
    expect(input.cases).not.toBe(state.loopholes);
    expect(input.robots).toHaveLength(8);
    expect(input.robots).toEqual(state.robots.map(({ name, credits }) => ({ name, credits })));
    const firstUpdate = Promise.withResolvers<ShiftReward>();
    const show = vi.fn((reward: ShiftReward) => firstUpdate.resolve(reward));
    const credit = saveShift(input, current, show);
    await firstUpdate.promise;
    const send = vi.fn<typeof fetch>(async () => Response.json(receipt));
    const result = await submitFiling(contest, "Crew", state.memos, "player", current, send);
    expect(result).toEqual(receipt);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toEqual({ ...contest, nickname: "Crew", player: "player", memos: original.memos });
    await credit(result);
    const [local, saving, ranked] = show.mock.calls.map(([reward]) => reward);
    expect(local.local.progress).toMatchObject({ shifts: 1, filings: 0, days: 1, filedDays: 0 });
    expect(renderToStaticMarkup(<ShiftReceipt world="depot" reward={local} />)).toContain('href="/garage?world=depot"');
    expect(renderToStaticMarkup(<ShiftReceipt world="depot" reward={local} submitting />)).not.toContain("href=");
    expect(saving.savingFiling).toBe(true);
    expect(renderToStaticMarkup(<ShiftReceipt world="depot" reward={saving} />)).not.toContain("href=");
    expect(ranked.ranked?.progress).toMatchObject({ shifts: 1, filings: 1, days: 1, filedDays: 1 });
    const html = renderToStaticMarkup(<ShiftReceipt world="depot" reward={ranked} />);
    for (const text of ["Founders Edition", "Ranked filing counted", "On the record", "Next:", "After hours", 'href="/garage?world=depot"']) {
      expect(html).toContain(text);
    }
    expect(state).toEqual(original);
    expect(runShift(state.seed, state.memos)).toEqual({ seed: state.seed, ledger: state.ledger, stats: state.stats, loopholes: state.loopholes });

    await saveShift(input, current, show)(result);
    const repeat = show.mock.calls.at(-1)![0];
    expect(repeat.ranked?.progress).toEqual(ranked.ranked?.progress);
    const duplicate = renderToStaticMarkup(<ShiftReceipt world="depot" reward={repeat} />);
    expect(duplicate).toContain("Repeat shift");
    expect(duplicate).toContain("Ranked filing already counted");
    expect(duplicate).not.toContain("Unlocked:");
    expect(window.localStorage.setItem).toHaveBeenCalledTimes(2);
  });

  it("records six City service records, not a filing, with unchanged score, cases and street", async () => {
    const session = createCitySession(citySeed(date));
    session.open();
    session.advance(35);
    session.setLever("disposal", 4);
    session.advance(480);
    const input = cityCompletion(contestFor(CLEAN_CITY, date), session);
    const { local, request } = holdWrites();
    const show = Promise.withResolvers<ShiftReward>();
    const credit = saveShift(input, current, show.resolve);
    expect(request).toHaveBeenCalledTimes(1);
    const saving = renderToStaticMarkup(<ShiftReceipt world="clean-city" />);
    expect(saving).toContain("Saving local shift…");
    expect(saving).not.toContain("href=");
    local.resolve();
    const reward = await show.promise;
    await credit(depot().receipt);
    expect(request).toHaveBeenCalledTimes(1);
    expect(renderToStaticMarkup(<ShiftReceipt world="clean-city" reward={reward} />)).toContain('href="/garage?world=clean-city"');
    expect(input.memos.map(m => m.tick)).toEqual([0, 35]);
    expect(input.cases).toEqual(session.state.cases);
    expect(input.robots).toHaveLength(6);
    expect(reward.local.progress).toMatchObject({ shifts: 1, days: 1, filings: 0 });
    for (const { name, credits, handoffs, disposed } of session.state.sweepers) {
      expect(reward.local.progress.service[robotKey("clean-city", name)]).toEqual({ date, shifts: 1, credits, handoffs, binned: disposed });
    }
    expect(window.localStorage.setItem).toHaveBeenCalledTimes(1);
    const replay = replayCity(session.seed, [...session.memos]);
    expect(session.state).toMatchObject({ score: replay.score, cases: replay.cases, street: replay.street });
  });

  it("does not grant credit for refused, mismatched or malformed receipts", async () => {
    const { input, receipt } = depot();
    const show = vi.fn<(reward: ShiftReward) => void>();
    const credit = saveShift(input, current, show);
    const refused = await submitFiling(contest, "Crew", input.memos, undefined, current, async () => Response.json(receipt, { status: 403 }));
    await credit(refused);
    await credit({ ...receipt, ...contestFor(DEPOT, "2026-12-12") });
    for (const invalid of [{ rank: 0 }, { profit: receipt.profit + 1 }, { robotCredits: -999 }, { loopholes: ["wrong"] }]) {
      await credit({ ...receipt, ...invalid });
      expect(show.mock.calls.at(-1)![0].ranked?.status).toBe("invalid");
    }
    expect(window.localStorage.setItem).toHaveBeenCalledTimes(1);
  });

  it("rejects a receipt that arrives after restart, even with a matching contest", async () => {
    const { input, receipt } = depot();
    const { local, filing, request } = holdWrites();
    let active = true;
    const show = vi.fn();
    const credit = saveShift(input, () => active, show);
    active = false;
    local.resolve();
    filing.resolve();
    await credit(receipt);
    const check = await recordCompletion(input);
    expect(check.status).toBe("duplicate");
    expect(check.progress).toMatchObject({ shifts: 1, filings: 0 });
    expect(request).toHaveBeenCalledTimes(2); // completion and duplicate check, no filing
    expect(show).not.toHaveBeenCalled();
  });

  it("persists an accepted filing after restart during a held completion, without stale UI", async () => {
    const { input, receipt } = depot();
    const { local, filing, request } = holdWrites();
    let active = true;
    const show = vi.fn();
    const credit = saveShift(input, () => active, show);
    const pending = credit(receipt);
    expect(request).toHaveBeenCalledTimes(1);
    active = false;
    local.resolve();
    filing.resolve();
    await pending;
    expect(request).toHaveBeenCalledTimes(2);
    expect(window.localStorage.setItem).toHaveBeenCalledTimes(2);
    const check = await recordCompletion(input);
    expect(check.status).toBe("duplicate");
    expect(check.progress).toMatchObject({ shifts: 1, filings: 1, filedDays: 1 });
    expect(show).not.toHaveBeenCalled();
  });

  it.each(["clean-city", "depot"] as const)("waits on exit → switch worlds for the captured %s writes exactly once", async world => {
    const { local, filing, startedFiling, request, location } = holdWrites();
    const session = createCitySession(citySeed(date));
    session.open();
    session.advance(480);
    const { input: depotInput, receipt } = depot();
    const input = world === "depot" ? depotInput : cityCompletion(contestFor(CLEAN_CITY, date), session);
    const pathname = world === "depot" ? "/clean-city" : "/";
    const href = `https://example.test${pathname}`;
    if (world === "clean-city") location.href += "clean-city";
    let active = true;
    const show = vi.fn();
    const accept = saveShift(input, () => active, show);
    const accepted = world === "depot" ? accept(receipt) : undefined;
    active = false; // Exit to story, with the first storage lock still held.
    const click = {
      currentTarget: { pathname, href, isConnected: true, hasAttribute: () => false },
      preventDefault: vi.fn(), button: 0,
    };
    const leaving = switchWorld(click as unknown as Parameters<typeof switchWorld>[0], { current: 0 }, vi.fn());
    expect(click.preventDefault).toHaveBeenCalledOnce();
    expect(location.assign).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
    local.resolve();
    if (world === "depot") {
      await startedFiling.promise;
      expect(window.localStorage.setItem).toHaveBeenCalledTimes(1);
      expect(location.assign).not.toHaveBeenCalled();
    }
    filing.resolve();
    await leaving;
    const writes = world === "depot" ? 2 : 1;
    expect(request).toHaveBeenCalledTimes(writes);
    expect(window.localStorage.setItem).toHaveBeenCalledTimes(writes);
    expect(location.assign).toHaveBeenCalledExactlyOnceWith(href);
    expect(vi.mocked(window.localStorage.setItem).mock.invocationCallOrder.at(-1)).toBeLessThan(location.assign.mock.invocationCallOrder[0]);
    await accepted;
    const check = await recordCompletion(input);
    expect(check.status).toBe("duplicate");
    expect(check.progress).toMatchObject({ shifts: 1, filings: world === "depot" ? 1 : 0 });
    expect(show).not.toHaveBeenCalled();
  });

  it.each(["saved", "blocked", "damaged"])("keeps navigation closed across both locks until filing settles: %s", async status => {
    const { input, receipt } = depot();
    const { local, filing, startedFiling, request } = holdWrites();
    const show = vi.fn<(reward: ShiftReward) => void>();
    const pending = saveShift(input, current, show)(receipt);
    const render = () => renderToStaticMarkup(<ShiftReceipt world="depot" reward={show.mock.calls.at(-1)?.[0]} />);
    expect(request).toHaveBeenCalledTimes(1);
    expect(render()).toContain("Saving local shift…");
    expect(render()).not.toContain("href=");
    local.resolve();
    await startedFiling.promise;
    expect(request).toHaveBeenCalledTimes(2);
    expect(show).toHaveBeenCalledTimes(1);
    expect(render()).toContain("Saving ranked filing…");
    expect(render()).not.toContain("href=");
    if (status === "blocked") vi.mocked(window.localStorage.setItem).mockImplementation(() => { throw Error("blocked"); });
    if (status === "damaged") vi.mocked(window.localStorage.getItem).mockReturnValue("corrupt");
    filing.resolve();
    await pending;
    expect(show).toHaveBeenCalledTimes(2);
    expect(show.mock.calls[1][0].ranked?.status).toBe(status);
    expect(render()).toContain('href="/garage?world=depot"');
    expect(render()).not.toContain("Saving");
  });

  it.each(["blocked", "damaged"])("restores navigation if a queued filing cannot proceed: %s completion", async status => {
    const { input, receipt } = depot();
    const { local, request } = holdWrites();
    const show = vi.fn<(reward: ShiftReward) => void>();
    const pending = saveShift(input, current, show)(receipt);
    if (status === "blocked") vi.mocked(window.localStorage.setItem).mockImplementation(() => { throw Error("blocked"); });
    else vi.mocked(window.localStorage.getItem).mockReturnValue("corrupt");
    local.resolve();
    await pending;
    expect(request).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledTimes(1);
    const reward = show.mock.calls[0][0];
    expect(reward.local.status).toBe(status);
    expect(renderToStaticMarkup(<ShiftReceipt world="depot" reward={reward} />)).toContain('href="/garage?world=depot"');
  });

  it("keeps the board response intact when even opening storage throws", async () => {
    vi.stubGlobal("window", { get localStorage() { throw new Error("blocked"); } });
    const { input, receipt } = depot();
    const show = vi.fn();
    const credit = saveShift(input, current, show);
    const result = await submitFiling(contest, "Crew", input.memos, undefined, current, async () => Response.json(receipt));
    await credit(result);
    expect(result).toEqual(receipt);
    expect(show).toHaveBeenCalledTimes(1);
    const html = renderToStaticMarkup(<ShiftReceipt world="depot" reward={show.mock.calls[0][0]} />);
    expect(html).toContain("Storage unavailable");
    expect(html).toContain('href="/garage?world=depot"');
    expect(html).not.toMatch(/Unlocked|Ranked filing counted|Next:/);
  });

  describe("offering the same shift for a private save", () => {
    const guest = { ...CHECKING, status: "browser" as const, available: true };
    const send = vi.spyOn(accountSync, "send");
    beforeEach(() => { vi.spyOn(accountHooks, "useAccount").mockReturnValue(guest); });
    afterEach(() => {
      // Showing the offer never takes it up.
      expect(send).not.toHaveBeenCalled();
      vi.mocked(accountHooks.useAccount).mockRestore();
    });

    it("carries a frozen copy of the contest and memos, and nothing that could claim a result", async () => {
      const { state, input, receipt } = depot();
      const show = vi.fn<(reward: ShiftReward) => void>();
      const credit = saveShift(input, current, show);
      const original = structuredClone(state.memos);
      state.memos[0].incentives.perDelivery = 5;
      (input.memos[0].incentives as Record<string, number>).perDelivery = 5;
      await credit(receipt);
      const shifts = show.mock.calls.map(([reward]) => reward.shift!);
      expect(shifts.length).toBeGreaterThan(1);
      for (const shift of shifts) expect(shift).toBe(shifts[0]); // one shift, so a save outlives the filing updates
      expect(shifts[0]).toEqual({ contest, memos: original });
      expect(Object.keys(shifts[0])).toEqual(["contest", "memos"]);
      for (const part of [shifts[0], shifts[0].contest, shifts[0].memos, shifts[0].memos[0], shifts[0].memos[0].incentives]) {
        expect(Object.isFrozen(part)).toBe(true);
      }
    });

    it.each(["saved", "blocked", "damaged"])("is there for either world when the browser's own record is %s", async status => {
      if (status === "blocked") vi.mocked(window.localStorage.setItem).mockImplementation(() => { throw Error("blocked"); });
      if (status === "damaged") vi.mocked(window.localStorage.getItem).mockReturnValue("corrupt");
      const session = createCitySession(citySeed(date));
      session.open();
      session.advance(480);
      const cityInput = cityCompletion(contestFor(CLEAN_CITY, date), session);
      for (const [world, input] of [["depot", depot().input], ["clean-city", cityInput]] as const) {
        const show = Promise.withResolvers<ShiftReward>();
        saveShift(input, current, show.resolve);
        const reward = await show.promise;
        expect(reward.local.status).toBe(status);
        expect(reward.shift).toEqual({ contest: input.contest, memos: input.memos });
        const html = renderToStaticMarkup(<ShiftReceipt world={world} reward={reward} />);
        expect(html).toContain(">Save privately</button>");
        expect(html).toContain("It isn’t a ranked filing.");
        expect(html).toMatch(/aria-label="Garage progress" aria-live="polite">.*<\/aside><section[^>]*aria-label="Private log"/);
      }
    });

    it("waits for the local write, and offers nothing where accounts are off", async () => {
      expect(renderToStaticMarkup(<ShiftReceipt world="depot" />)).not.toContain("Save privately");
      const show = Promise.withResolvers<ShiftReward>();
      saveShift(depot().input, current, show.resolve);
      const reward = await show.promise;
      vi.mocked(accountHooks.useAccount).mockReturnValue({ ...guest, available: false });
      const html = renderToStaticMarkup(<ShiftReceipt world="depot" reward={reward} />);
      expect(html).not.toContain("Private log");
      expect(html).toContain("Shift saved in this browser");
    });

    it("keeps every way off the page closed while a filing is sent or recorded", async () => {
      const show = Promise.withResolvers<ShiftReward>();
      saveShift(depot().input, current, show.resolve);
      const reward = await show.promise;
      const slip = renderToStaticMarkup;
      expect(slip(<ShiftReceipt world="depot" reward={reward} />).match(/href="[^"]+"/g)).toEqual(['href="/garage?world=depot"', 'href="/account"']);
      expect(slip(<ShiftReceipt world="depot" reward={reward} submitting />)).not.toContain("href=");
      expect(slip(<ShiftReceipt world="depot" reward={{ ...reward, savingFiling: true }} />)).not.toContain("href=");
    });
  });
});
