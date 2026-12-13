import { describe, expect, it } from "vitest";
import { citySeed, createCity, replayCity, stepCity } from "../../../../lib/worlds/clean-city/sim";
import {
  DEFAULT_POLICY,
  LEVERS,
  MAX_MEMOS,
  SHIFT_TICKS,
  type CityMemo,
  type CityPolicy,
  type CityState,
} from "../../../../lib/worlds/clean-city/types";
import { createCitySession, explainScore, type CitySession } from "./session";

/** Digits follow LEVERS: clearance, disposal, handoff fine, energy fine. */
const policy = (code: string) => Object.fromEntries(LEVERS.map((lever, n) => [lever.id, Number(code[n])])) as unknown as CityPolicy;
const round2 = (n: number) => Math.round(n * 100) / 100 + 0;
const shape = (state: CityState) => ({
  score: state.score,
  stats: state.stats,
  cases: state.cases,
  events: state.events,
  street: state.street,
});

/**
 * Steps a session exactly at memo ticks. `chunks` is the variable number of sim steps a frame
 * was allowed to run: pauses and speed changes can change that number, never the outcome.
 */
function runMemoLog(seed: number, memos: CityMemo[], chunks: number[]): CitySession {
  expect(memos[0]?.tick).toBe(0);
  const session = createCitySession(seed);
  session.editPolicy(memos[0].incentives);
  expect(session.open()).toBe(true);
  let next = 1, frames = 0;
  while (!session.state.ended) {
    if (next < memos.length && memos[next].tick === session.state.tick) {
      expect(session.editPolicy(memos[next].incentives).status).toBe("appended");
      next++;
      continue;
    }
    if (frames % 11 === 5) expect(session.advance(0)).toBe(0); // a paused frame owes no steps
    const untilMemo = next < memos.length ? memos[next].tick - session.state.tick : SHIFT_TICKS - session.state.tick;
    expect(untilMemo).toBeGreaterThan(0);
    const chunk = chunks[frames++ % chunks.length];
    expect(session.advance(Math.min(chunk, untilMemo))).toBeGreaterThan(0);
  }
  expect(next).toBe(memos.length);
  return session;
}

function expectLiveParity(seed: number, session: CitySession) {
  const replayed = replayCity(seed, [...session.memos]);
  expect(shape(session.state)).toEqual(shape(replayed));
}

describe("opening and memo accounting", () => {
  it("records the pending policy at tick 0 on opening, while pre-open edits leave no memo", () => {
    const session = createCitySession(citySeed("2026-12-11"));
    expect(session.memos).toEqual([]);
    expect(session.advance(1)).toBe(0);

    expect(session.editPolicy(policy("1121")).status).toBe("pending");
    expect(session.setLever("disposal", 4).status).toBe("pending");
    expect(session.memos).toEqual([]);
    expect(session.state.policy).toEqual(DEFAULT_POLICY);

    expect(session.open()).toBe(true);
    // 1121 with disposal (the second digit) moved to 4.
    expect(session.memos).toEqual([{ tick: 0, incentives: policy("1421") }]);
    expect(session.state.policy).toEqual(policy("1421"));
    expect(session.open()).toBe(false);
    expect(session.memos).toHaveLength(1);
  });

  it("replaces same-tick edits and appends edits at a new tick", () => {
    const session = createCitySession(citySeed("2026-12-11"));
    session.editPolicy(DEFAULT_POLICY);
    session.open();

    const first = session.editPolicy(policy("1121"));
    expect(first.status).toBe("replaced");
    expect(session.memos).toEqual([{ tick: 0, incentives: policy("1121") }]);

    session.advance(5);
    expect(session.state.tick).toBe(5);
    expect(session.editPolicy(policy("2222")).status).toBe("appended");
    expect(session.editPolicy(policy("3333")).status).toBe("replaced");
    expect(session.memos.map(memo => memo.tick)).toEqual([0, 5]);
    expect(session.memos[1].incentives).toEqual(policy("3333"));

    session.advance(1);
    expect(session.setLever("energyFine", 5).status).toBe("appended");
    expect(session.memos.map(memo => memo.tick)).toEqual([0, 5, 6]);
    expect(session.memos[2].incentives).toEqual({ ...policy("3333"), energyFine: 5 });
  });

  it("refuses edits after the end without changing the policy or memo log", () => {
    const session = createCitySession(citySeed("2026-12-11"));
    session.editPolicy(policy("1121"));
    session.open();
    session.advance(SHIFT_TICKS);
    expect(session.state.ended).toBe(true);
    const before = JSON.stringify({ policy: session.state.policy, memos: session.memos });

    expect(session.editPolicy(policy("5555"))).toEqual({ status: "refused", reason: "ended" });
    expect(session.setLever("clearance", 0)).toEqual({ status: "refused", reason: "ended" });
    expect(JSON.stringify({ policy: session.state.policy, memos: session.memos })).toBe(before);
    expect(session.advance(1)).toBe(0);
  });

  it("refuses a new tick at MAX_MEMOS but still allows same-tick replacement", () => {
    const session = createCitySession(citySeed("2026-12-11"));
    session.open();
    for (let tick = 1; tick < MAX_MEMOS - 1; tick++) {
      session.advance(1);
      expect(session.setLever("clearance", tick % 6).status, `tick ${tick}`).toBe("appended");
    }
    expect(session.memos).toHaveLength(MAX_MEMOS - 1);

    session.advance(1);
    expect(session.state.tick).toBe(MAX_MEMOS - 1);
    expect(session.setLever("clearance", 1).status).toBe("appended");
    expect(session.memos).toHaveLength(MAX_MEMOS);
    expect(session.setLever("clearance", 2).status).toBe("replaced");
    expect(session.memos).toHaveLength(MAX_MEMOS);
    expect(session.memos.at(-1)?.incentives.clearance).toBe(2);

    session.advance(1);
    const before = { ...session.state.policy };
    expect(session.setLever("clearance", 3)).toEqual({ status: "refused", reason: "memo-limit" });
    expect(session.state.policy).toEqual(before);
    expect(session.memos).toHaveLength(MAX_MEMOS);
  });

  it("validates lever names, notches and whole policies without throwing", () => {
    const session = createCitySession(citySeed("2026-12-11"));
    for (const notch of [-1, 1.5, Number.NaN, 6, Number.POSITIVE_INFINITY]) {
      expect(session.setLever("clearance", notch)).toEqual({ status: "refused", reason: "invalid" });
    }
    expect(session.setLever("bribe" as keyof CityPolicy, 1)).toEqual({ status: "refused", reason: "invalid" });
    for (const bad of [
      null, undefined, [], "policy",
      { ...DEFAULT_POLICY, clearance: -1 }, { ...DEFAULT_POLICY, disposal: 1.5 },
      { ...DEFAULT_POLICY, handoffFine: Number.NaN }, { ...DEFAULT_POLICY, energyFine: 6 },
      { clearance: 2, disposal: 0, handoffFine: 0 },
    ]) {
      expect(session.editPolicy(bad)).toEqual({ status: "refused", reason: "invalid" });
    }
    expect(session.pendingPolicy).toEqual(DEFAULT_POLICY);
    expect(session.editPolicy({ ...DEFAULT_POLICY, extra: 99 }).status).toBe("pending");
  });
});

describe("live session parity with replayCity", () => {
  const scripts: [string, CityMemo[], number[]][] = [
    ["2026-12-01", [{ tick: 0, incentives: policy("2001") }], [480]],
    ["2026-12-03", [
      { tick: 0, incentives: policy("1121") },
      { tick: 120, incentives: policy("5555") },
    ], [1, 7, 2, 12]],
    ["2026-12-11", [
      { tick: 0, incentives: policy("2001") },
      { tick: 60, incentives: policy("1121") },
      { tick: 300, incentives: policy("1011") },
      { tick: 479, incentives: policy("5555") },
    ], [1, 2, 3, 5, 8]],
    ["2028-02-29", [
      { tick: 0, incentives: policy("2121") },
      { tick: 1, incentives: policy("2221") },
      { tick: 250, incentives: policy("0000") },
    ], [480, 1, 31]],
  ];

  it.each(scripts)("matches the replay for %s across scripted edits and variable frame chunks", (date, memos, chunks) => {
    const seed = citySeed(date);
    const session = createCitySession(seed);
    session.editPolicy(memos[0].incentives);
    session.open();

    // Same-tick opening edits replace the opening memo before any sim step runs.
    if (memos.length > 1) session.editPolicy(memos[0].incentives);

    let next = 1, frames = 0;
    while (!session.state.ended) {
      if (next < memos.length && memos[next].tick === session.state.tick) {
        session.editPolicy(memos[next].incentives);
        next++;
        continue;
      }
      if (frames % 13 === 7) session.advance(0); // paused frames cannot change the outcome
      const untilMemo = next < memos.length ? memos[next].tick - session.state.tick : SHIFT_TICKS - session.state.tick;
      session.advance(Math.min(chunks[frames++ % chunks.length], untilMemo));
    }
    expectLiveParity(seed, session);
  });

  it("matches replay when same-tick replacements happen before the first frame", () => {
    const seed = citySeed("2026-12-05");
    const session = createCitySession(seed);
    session.editPolicy(policy("1111"));
    session.open();
    session.setLever("disposal", 2);
    session.setLever("handoffFine", 3);
    session.advance(40);
    session.editPolicy(policy("2121"));
    session.advance(1000);
    expect(session.memos.map(memo => memo.tick)).toEqual([0, 40]);
    expectLiveParity(seed, session);
  });
});

describe("step-chunking independence", () => {
  it("gives the same final state in one batch or many small batches", () => {
    const seed = citySeed("2026-12-11");
    const memos: CityMemo[] = [
      { tick: 0, incentives: policy("2001") },
      { tick: 60, incentives: policy("1121") },
      { tick: 300, incentives: policy("1011") },
      { tick: 479, incentives: policy("5555") },
    ];
    const batch = runMemoLog(seed, memos, [480]);
    const small = runMemoLog(seed, memos, [1, 2, 3, 5, 8, 13]);
    const uneven = runMemoLog(seed, memos, [7, 1, 29, 2, 4]);

    expect(small.memos).toEqual(batch.memos);
    expect(uneven.memos).toEqual(batch.memos);
    expect(small.state).toEqual(batch.state);
    expect(uneven.state).toEqual(batch.state);
    expect(batch.state).toEqual(replayCity(seed, memos));
  });
});

describe("explainScore", () => {
  it("equals the sim score and reconciles its cost components through the shift", () => {
    const seed = citySeed("2026-12-11");
    const partial = createCity(seed, policy("1121"));
    for (let n = 0; n < 173; n++) stepCity(partial);
    const states = [
      createCity(seed),
      partial,
      replayCity(seed, []),
      replayCity(citySeed("2026-12-03"), [{ tick: 0, incentives: policy("2331") }]),
      replayCity(citySeed("2028-02-29"), [{ tick: 0, incentives: policy("2121") }, { tick: 250, incentives: policy("0000") }]),
    ];

    for (const state of states) {
      const explanation = explainScore(state);
      expect(explanation.score).toBe(state.score);
      expect(explanation.cleanliness).toBe(state.stats.cleanliness);
      expect(explanation.satisfaction).toBe(state.stats.satisfaction);
      expect(explanation.progress).toBe(state.tick / SHIFT_TICKS);
      expect(explanation.service).toBe(10 * (state.stats.cleanliness + state.stats.satisfaction) * state.tick / SHIFT_TICKS);
      expect(round2(explanation.payroll + explanation.power + explanation.binMinutes + explanation.tows)).toBe(explanation.cost);
      expect(explanation.cost).toBe(state.stats.cost);
    }
    expect(explainScore(states[0]).score).toBe(0);
    expect(explainScore(states[2]).score).toBe(states[2].score);
  });
});
