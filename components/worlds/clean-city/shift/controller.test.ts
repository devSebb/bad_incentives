import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaseStorage } from "../../../../lib/worlds/casebook";
import { citySeed, replayCity } from "../../../../lib/worlds/clean-city/sim";
import { DEFAULT_POLICY, MAX_MEMOS, SHIFT_TICKS } from "../../../../lib/worlds/clean-city/types";
import { CASEBOOK_KEY, createShiftController, saveShiftCases, type ShiftEnv } from "./controller";

const DATE = "2026-12-11";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, String(value)); }),
  };
  return { storage, values };
}

function fakeEnv(storage: () => CaseStorage | null = () => memoryStorage().storage) {
  const frames = new Map<number, (now: number) => void>();
  const visibility = new Set<() => void>();
  let next = 1;
  const state = { hidden: false };
  const env: ShiftEnv = {
    requestFrame: vi.fn(callback => {
      const id = next++;
      frames.set(id, callback);
      return id;
    }),
    cancelFrame: vi.fn(id => { frames.delete(id); }),
    hidden: () => state.hidden,
    subscribeVisibility: vi.fn(listener => {
      visibility.add(listener);
      return () => { visibility.delete(listener); };
    }),
    storage: vi.fn(storage),
  };
  const runFrame = (now: number) => {
    for (const [id, callback] of [...frames]) {
      if (frames.delete(id)) callback(now);
    }
  };
  const setHidden = (hidden: boolean) => {
    state.hidden = hidden;
    for (const listener of [...visibility]) listener();
  };
  return { env, frames, visibility, runFrame, setHidden };
}

/** At 2× the clock runs 8 ticks a second, so a 125 ms frame is exactly one tick. */
function runToEnd(runFrame: (now: number) => void, from = 0) {
  runFrame(from);
  for (let n = 1; n <= SHIFT_TICKS + 1; n++) runFrame(from + n * 125);
}

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("opening", () => {
  it("waits at 09:00 with no frame loop until the explicit open", () => {
    const { env, frames, runFrame } = fakeEnv();
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    controller.attach();

    expect(controller.getSnapshot()).toMatchObject({ phase: "ready", tick: 0, speed: 2, memoCount: 0 });
    expect(frames.size).toBe(0);
    runFrame(0);
    runFrame(5_000);
    expect(controller.session.state.tick).toBe(0);
    expect(controller.session.memos).toEqual([]);
  });

  it("keeps lever edits pending, then records them as the tick-0 memo on opening", () => {
    const { env, frames } = fakeEnv();
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    controller.attach();

    controller.setLever("clearance", 1);
    controller.setLever("disposal", 1);
    controller.setLever("handoffFine", 2);
    expect(controller.getSnapshot()).toMatchObject({ phase: "ready", memoCount: 0, policy: { clearance: 1, disposal: 1, handoffFine: 2, energyFine: 1 } });
    expect(controller.session.state.policy).toEqual(DEFAULT_POLICY);

    controller.open();
    expect(controller.getSnapshot()).toMatchObject({ phase: "running", memoCount: 1, announcement: "Shift open" });
    expect(controller.session.memos).toEqual([{ tick: 0, incentives: { clearance: 1, disposal: 1, handoffFine: 2, energyFine: 1 } }]);
    expect(frames.size).toBe(1);

    controller.open();
    expect(controller.session.memos).toHaveLength(1);
    expect(frames.size).toBe(1);
  });

  it("opens paused when the tab is already hidden", () => {
    const { env, frames, setHidden } = fakeEnv();
    setHidden(true);
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    controller.attach();
    controller.open();
    expect(controller.getSnapshot().phase).toBe("paused");
    expect(frames.size).toBe(0);
  });

  it("keeps the same snapshot object until something changes", () => {
    const { env } = fakeEnv();
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    const first = controller.getSnapshot();
    expect(controller.getSnapshot()).toBe(first);
    controller.setSpeed(2);
    expect(controller.getSnapshot()).toBe(first);
    controller.setSpeed(3);
    expect(controller.getSnapshot()).not.toBe(first);
  });
});

describe("running", () => {
  it("steps on the frame clock at 4 ticks per second per speed step", () => {
    const { env, runFrame } = fakeEnv();
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    const listener = vi.fn();
    controller.subscribe(listener);
    controller.attach();
    controller.open();

    runFrame(0);
    expect(controller.getSnapshot().tick).toBe(0);
    runFrame(125);
    expect(controller.getSnapshot().tick).toBe(1);
    controller.setSpeed(1);
    runFrame(375); // 0.25 s at 4 ticks/s
    expect(controller.getSnapshot().tick).toBe(2);
    controller.setSpeed(3);
    runFrame(625); // 0.25 s at 12 ticks/s
    expect(controller.getSnapshot().tick).toBe(5);
    expect(listener).toHaveBeenCalled();
  });

  it("ignores speeds outside 1×–3×", () => {
    const { env } = fakeEnv();
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    for (const speed of [0, 4, 2.5, Number.NaN]) controller.setSpeed(speed);
    expect(controller.getSnapshot().speed).toBe(2);
  });

  it("pauses without stepping, and resumes without catching up the paused time", () => {
    const { env, frames, runFrame } = fakeEnv();
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    controller.attach();
    controller.open();
    runFrame(0);
    runFrame(125);
    expect(controller.getSnapshot().tick).toBe(1);

    controller.togglePause();
    expect(controller.getSnapshot()).toMatchObject({ phase: "paused", announcement: "Paused" });
    expect(frames.size).toBe(0);
    runFrame(60_000);
    expect(controller.session.state.tick).toBe(1);

    controller.togglePause();
    expect(controller.getSnapshot()).toMatchObject({ phase: "running", announcement: "Resumed" });
    runFrame(60_000); // seeds the fresh clock
    runFrame(60_125);
    expect(controller.getSnapshot().tick).toBe(2);
  });

  it("pauses itself when the tab is hidden", () => {
    const { env, frames, setHidden } = fakeEnv();
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    controller.attach();
    controller.open();
    setHidden(true);
    expect(controller.getSnapshot().phase).toBe("paused");
    expect(controller.getSnapshot().announcement).toMatch(/Paused/);
    expect(frames.size).toBe(0);
  });

  it("refuses a new memo at the limit with a notice, but still replaces this minute's memo", () => {
    const { env, runFrame } = fakeEnv();
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    controller.attach();
    controller.open();
    let now = 0;
    runFrame(now);
    for (let n = 1; n < MAX_MEMOS; n++) {
      runFrame(now += 125);
      controller.setLever("clearance", n % 6);
    }
    expect(controller.getSnapshot().memoCount).toBe(MAX_MEMOS);
    controller.setLever("clearance", (MAX_MEMOS + 1) % 6);
    expect(controller.getSnapshot().notice).toBe("");

    runFrame(now += 125);
    const before = controller.session.memos;
    controller.setLever("disposal", 3);
    expect(controller.getSnapshot().notice).toBe("Memo limit reached (80). Your current policy stays in effect.");
    expect(controller.getSnapshot().announcement).toBe(controller.getSnapshot().notice);
    expect(controller.session.memos).toBe(before);
  });

  it("matches the replay of its own memo log", () => {
    const seed = citySeed("2026-12-03");
    const { env, runFrame } = fakeEnv();
    const controller = createShiftController({ seed, date: "2026-12-03", env });
    controller.attach();
    controller.setLever("handoffFine", 2);
    controller.open();
    let now = 0;
    runFrame(now);
    for (let frame = 1; controller.getSnapshot().phase !== "ended"; frame++) {
      if (frame === 40) controller.setLever("disposal", 3);
      if (frame === 90) controller.setSpeed(3);
      if (frame === 120) controller.setLever("energyFine", 0);
      runFrame(now += 100 + (frame % 7) * 20);
    }
    const replayed = replayCity(seed, [...controller.session.memos]);
    expect(controller.session.memos.length).toBeGreaterThan(1);
    expect(controller.session.state.score).toBe(replayed.score);
    expect(controller.session.state.stats).toEqual(replayed.stats);
    expect(controller.session.state.cases).toEqual(replayed.cases);
  });
});

describe("completion", () => {
  it("ends once, stops the loop and saves the shift's cases once, through Strict Mode attach replay", () => {
    const { storage, values } = memoryStorage();
    const { env, frames, runFrame } = fakeEnv(() => storage);
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    const detachFirst = controller.attach();
    detachFirst();
    controller.attach();
    controller.open();
    const detachAgain = controller.attach();
    detachAgain();
    expect(frames.size).toBe(1);

    runToEnd(runFrame);
    const snapshot = controller.getSnapshot();
    expect(snapshot.phase).toBe("ended");
    expect(snapshot.tick).toBe(SHIFT_TICKS);
    expect(frames.size).toBe(0);

    const cases = controller.session.state.cases;
    const expected = Object.fromEntries(cases.map(id => [`v3-${id}`, DATE]));
    if (cases.length) {
      expect(snapshot.casebook).toEqual({ status: "saved", added: cases });
      expect(storage.setItem).toHaveBeenCalledTimes(1);
      expect(JSON.parse(values.get(CASEBOOK_KEY) ?? "{}")).toEqual(expected);
    } else {
      expect(snapshot.casebook).toEqual({ status: "unchanged" });
    }

    controller.attach();
    runFrame(1_000_000);
    controller.togglePause();
    controller.setLever("clearance", 5);
    controller.setSpeed(1);
    expect(controller.getSnapshot()).toBe(snapshot);
    expect(storage.setItem.mock.calls.length).toBeLessThanOrEqual(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("earns Verified Bin Run under v3 even when the plaza case was already open", () => {
    const plaza = { verifiedBinRun: "2026-12-01", curbPingPong: "2026-12-02" };
    const { storage, values } = memoryStorage({ [CASEBOOK_KEY]: JSON.stringify(plaza) });
    const { env, runFrame } = fakeEnv(() => storage);
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    controller.attach();
    controller.setLever("clearance", 1);
    controller.setLever("disposal", 1);
    controller.setLever("handoffFine", 2);
    controller.open();
    runToEnd(runFrame);

    expect(controller.session.state.cases).toEqual(["verifiedBinRun"]);
    expect(controller.getSnapshot().casebook).toEqual({ status: "saved", added: ["verifiedBinRun"] });
    expect(JSON.parse(values.get(CASEBOOK_KEY)!)).toEqual({ ...plaza, "v3-verifiedBinRun": DATE });
  });

  it("still completes and reports failure when reading localStorage throws", () => {
    const { env, runFrame } = fakeEnv(() => { throw new Error("SecurityError"); });
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    controller.attach();
    controller.open();
    runToEnd(runFrame);
    expect(controller.getSnapshot()).toMatchObject({ phase: "ended", casebook: { status: "failed" } });
  });

  it("closes a shift told not to persist without opening storage, and reports it as skipped", () => {
    const { storage } = memoryStorage();
    const { env, frames, runFrame } = fakeEnv(() => storage);
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env, persist: false });
    controller.attach();
    controller.setLever("clearance", 1);
    controller.setLever("disposal", 1);
    controller.setLever("handoffFine", 2);
    controller.open();
    runToEnd(runFrame);

    expect(controller.session.state.cases).toEqual(["verifiedBinRun"]);
    expect(controller.getSnapshot()).toMatchObject({ phase: "ended", tick: SHIFT_TICKS, casebook: { status: "skipped" } });
    expect(frames.size).toBe(0);
    expect(env.storage).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("persists by default, and when asked to", () => {
    for (const options of [{}, { persist: true }]) {
      const { storage } = memoryStorage();
      const { env, runFrame } = fakeEnv(() => storage);
      const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env, ...options });
      controller.attach();
      controller.setLever("clearance", 1);
      controller.setLever("disposal", 1);
      controller.setLever("handoffFine", 2);
      controller.open();
      runToEnd(runFrame);
      expect(controller.getSnapshot().casebook).toEqual({ status: "saved", added: ["verifiedBinRun"] });
      expect(env.storage).toHaveBeenCalledTimes(1);
      expect(storage.setItem).toHaveBeenCalledTimes(1);
    }
  });

  it("detaching stops the loop", () => {
    const { env, frames } = fakeEnv();
    const controller = createShiftController({ seed: citySeed(DATE), date: DATE, env });
    const detach = controller.attach();
    controller.open();
    expect(frames.size).toBe(1);
    detach();
    expect(frames.size).toBe(0);
    expect(env.cancelFrame).toHaveBeenCalled();
  });
});

describe("saveShiftCases", () => {
  const IDS = ["curbPingPong"];

  it("saves new cases and confirms them by reading back", () => {
    const { storage, values } = memoryStorage();
    expect(saveShiftCases(() => storage, IDS, DATE)).toEqual({ status: "saved", added: IDS });
    expect(JSON.parse(values.get(CASEBOOK_KEY)!)).toEqual({ "v3-curbPingPong": DATE });
  });

  it("keeps a case's first date and reports nothing new without writing", () => {
    const { storage, values } = memoryStorage({ [CASEBOOK_KEY]: JSON.stringify({ "v3-curbPingPong": "2026-12-01" }) });
    expect(saveShiftCases(() => storage, IDS, DATE)).toEqual({ status: "unchanged" });
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(JSON.parse(values.get(CASEBOOK_KEY)!)).toEqual({ "v3-curbPingPong": "2026-12-01" });
  });

  it("reports failure, never success, for every blocked or broken storage", () => {
    const throwingRead = { getItem: vi.fn(() => { throw new Error("blocked"); }), setItem: vi.fn() };
    const throwingWrite = { getItem: vi.fn(() => null), setItem: vi.fn(() => { throw new Error("quota"); }) };
    const silentWrite = { getItem: vi.fn(() => null), setItem: vi.fn() };
    const cases: [string, () => CaseStorage | null, readonly string[]][] = [
      ["storage getter throws", () => { throw new Error("SecurityError"); }, IDS],
      ["no storage", () => null, IDS],
      ["getItem throws, cases to save", () => throwingRead, IDS],
      ["getItem throws, nothing to save", () => throwingRead, []],
      ["setItem throws", () => throwingWrite, IDS],
      ["setItem silently drops the write", () => silentWrite, IDS],
    ];
    for (const [label, storage, ids] of cases) {
      expect(saveShiftCases(storage, ids, DATE), label).toEqual({ status: "failed" });
    }
    expect(throwingRead.setItem).not.toHaveBeenCalled();
  });

  it("does not overwrite a corrupt casebook", () => {
    const { storage, values } = memoryStorage({ [CASEBOOK_KEY]: "{not json" });
    expect(saveShiftCases(() => storage, IDS, DATE)).toEqual({ status: "failed" });
    expect(values.get(CASEBOOK_KEY)).toBe("{not json");
  });
});
