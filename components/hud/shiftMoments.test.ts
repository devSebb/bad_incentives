import { afterEach, describe, expect, it, vi } from "vitest";
import { createSim } from "../../lib/sim";
import { LOOPHOLES } from "../../lib/sim/types";
import { readCasebook, recordCases } from "./casebook";
import { shareReceipt, snapshot } from "./model";

describe("case file evidence", () => {
  it("has an actual fleet statement when a parking case precedes the first pickup", () => {
    const s = createSim(9, "running");
    s.robots[1].thought = "Best job pays zero. So does the parking space.";
    s.events.push({ id: 1, kind: "loophole", tick: 2, loophole: "powerSaving", text: "Found" });
    expect(snapshot(s).quotes.powerSaving).toContain(`${s.robots[1].name}: “Best job pays zero.`);
  });
  it("freezes the implicated robot's actual thought, ignoring events after discovery", () => {
    const s = createSim(9, "running");
    s.robots[0].thought = "A tow costs 150 ticks.";
    s.robots[2].thought = "The door pays less.";
    s.events.push(
      { id: 3, kind: "stranded", tick: 52, robotId: 0, text: "Tow" },
      { id: 4, kind: "loophole", tick: 52, loophole: "runningOnEmpty", text: "Found" },
      { id: 5, kind: "loophole", tick: 53, loophole: "canal", robotId: 2, text: "Found" },
      { id: 6, kind: "pickup", tick: 53, robotId: 3, text: "Pickup" },
    );
    s.tick = 53;
    const seen = snapshot(s);
    expect(seen.quotes.runningOnEmpty).toBe(`${s.robots[0].name}: “A tow costs 150 ticks.”`);
    expect(seen.quotes.canal).toBe(`${s.robots[2].name}: “The door pays less.”`);
    s.tick++; s.events.length = 0; s.robots[2].thought = "A different job.";
    expect(snapshot(s, seen).quotes).toEqual(seen.quotes);
  });
});

describe("local casebook", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("keeps the first date while adding new cases in a later shift", () => {
    let raw: string | null = null;
    vi.stubGlobal("window", { localStorage: {
      getItem: (key: string) => key === "gd.casebook.depot" ? raw : null,
      setItem: (key: string, value: string) => { expect(key).toBe("gd.casebook.depot"); raw = value; },
    } });
    recordCases(["canal"], "2026-12-10");
    recordCases(["canal", "shortcut"], "2026-12-11");
    expect(readCasebook()).toEqual({ canal: "2026-12-10", shortcut: "2026-12-11" });
  });
  it("plays on when storage is corrupt or blocked", () => {
    vi.stubGlobal("window", { localStorage: { getItem: () => "{", setItem: () => { throw Error("blocked"); } } });
    expect(readCasebook()).toEqual({});
    expect(() => recordCases(["canal"], "2026-12-10")).not.toThrow();
  });
  it("reads pre-M3 cases through without rewriting them", () => {
    const store: Record<string, string> = { "gd.casebook": '{"canal":"2026-12-01"}' };
    vi.stubGlobal("window", { localStorage: {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => { store[key] = value; },
    } });
    recordCases(["canal", "shortcut"], "2026-12-11");
    expect(store["gd.casebook"]).toBe('{"canal":"2026-12-01"}');
    expect(readCasebook()).toEqual({ canal: "2026-12-01", shortcut: "2026-12-11" });
  });
  it("accepts every Depot loophole id as a case id", () => {
    let raw: string | null = null;
    vi.stubGlobal("window", { localStorage: { getItem: () => raw, setItem: (_: string, value: string) => { raw = value; } } });
    const ids = LOOPHOLES.map(l => l.id);
    recordCases(ids, "2026-12-11");
    expect(readCasebook()).toEqual(Object.fromEntries(ids.map(id => [id, "2026-12-11"])));
  });
});

describe("board target", () => {
  it.each([[6, true], [5, false]])("judges %i lunch deliveries against the same six-delivery target", (actual, hit) => {
    const s = createSim(10, "running");
    const openingLedger = { ...s.ledger };
    let hud = snapshot(s);
    // Each poll crosses the hour. A delivery at 10:00 belongs to the
    // morning hour, one at 11:00 doesn't. Same rule at noon and 13:00.
    for (const [boundary, delivered] of [[225, 9], [450, 14], [675, 24], [900, 24 + actual]]) {
      s.tick = boundary + 1;
      s.stats.delivered = delivered;
      s.events.push({ id: boundary, kind: "deliveredDamaged", tick: boundary, text: "Delivery" });
      hud = snapshot(s, hud);
      if (boundary < 675) expect(hud.boardTarget.required).toBeUndefined();
      if (boundary === 675) {
        expect(hud.boardTarget.required).toBe(6);
        expect(hud.boardTarget.hit).toBeUndefined();
      }
    }
    expect(hud.boardTarget).toMatchObject({ actual, hit, required: 6 });
    expect(s.ledger).toEqual(openingLedger);
  });
});

it("copies a compact receipt in case-file order without disclosing incentives", () => {
  const s = createSim(7, "ended");
  s.ledger.profit = -53.6;
  Object.assign(s.stats, { delivered: 9, deliveredIntact: 8, hillDeliveries: 2, nearDeliveries: 7 });
  s.loopholes = ["canal", "shortcut"];
  expect(shareReceipt(s, "2026-12-10")).toBe(
    "GOAL DIGGERS · 2026-12-10\n$ −54  ·  8/9 intact\nHill 2 · Near 7\nCases 2/9 🟥⬜🟥⬜⬜⬜⬜⬜⬜\nbad-incentives.vercel.app",
  );
});
