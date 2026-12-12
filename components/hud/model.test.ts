import { describe, expect, it } from "vitest";
import { createSim } from "../../lib/sim";
import { canIssuePolicy, cash, policyKey, snapshot } from "./model";

describe("HUD snapshots", () => {
  it("never charges a stale opening edit and stops after 79 paid memos", () => {
    const sim = createSim(7, "running");
    expect(canIssuePolicy(sim, true)).toBe(true);
    expect(canIssuePolicy(sim, false)).toBe(false);
    sim.tick++;
    expect(canIssuePolicy(sim, true)).toBe(false);
    sim.memos = Array(79).fill(sim.memos[0]);
    expect(canIssuePolicy(sim, false)).toBe(true);
    sim.memos.push(sim.memos[0]);
    expect(canIssuePolicy(sim, false)).toBe(false);
  });
  it("rounds both signs consistently without a negative zero", () => {
    expect(cash(-0.5)).toBe("−$1");
    expect(cash(-0.01)).toBe("$0");
    expect(cash(9821.5)).toBe("$9,822");
  });
  it("isolates mutable readouts and preserves discovery pins after the event buffer rolls", () => {
    const sim = createSim(42, "running");
    sim.tick = 50;
    sim.events.push({ id: 1, tick: 50, kind: "loophole", loophole: "shortcut", text: "Found" });
    const first = snapshot(sim);
    sim.stats.robotCredits = 17;
    sim.events.length = 0;
    sim.tick++;
    const next = snapshot(sim, first);
    expect(first.stats.robotCredits).toBe(0);
    expect(next.stats.robotCredits).toBe(17);
    expect(first.events).toHaveLength(1);
    expect(next.pins.shortcut).toBe(50);
    expect(snapshot(createSim(42, "running"), next).pins).toEqual({});
  });

  it("shares the shift's conditions by reference across polls", () => {
    const sim = createSim(7, "running");
    const first = snapshot(sim);
    sim.tick++;
    expect(first.conditions).toBeDefined();
    expect(first.conditions).toBe(sim.conditions);
    expect(snapshot(sim, first).conditions).toBe(sim.conditions);
  });

  it("retains a draft while time advances but resets it when the opening memo changes", () => {
    const sim = createSim(7, "running");
    const key = policyKey(snapshot(sim));
    sim.tick++;
    expect(policyKey(snapshot(sim))).toBe(key);
    sim.incentives.lostFine = 2;
    expect(policyKey(snapshot(sim))).not.toBe(key);
  });
});
