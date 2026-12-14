import { describe, expect, it } from "vitest";
import {
  BIN_APPROACH, BIN_BODY, EAST, NORTH, SOUTH, WEST,
  facing, headingOf, laneOf, onCentreline, onRoad, route, turnBetween, wardOf, wrapAngle, type Route,
} from "./map";

const SPEED = 2, RATE = Math.PI / 0.8; // a quarter turn in 0.4 s
const QUARTER = (Math.PI / 2) / RATE;
const moves = (r: Route) => r.steps.filter(s => s.kind === "move").map(s => s.kind === "move" && [s.to.x, s.to.z]);
const turns = (r: Route) => r.steps.filter(s => s.kind === "turn").length;

describe("headings", () => {
  it("0 faces +z and π/2 faces +x", () => {
    expect(facing(SOUTH)).toEqual({ x: 0, z: 1 });
    expect(facing(EAST)).toEqual({ x: 1, z: 0 });
    expect(facing(NORTH)).toEqual({ x: 0, z: -1 });
    expect(facing(WEST)).toEqual({ x: -1, z: 0 });
    expect(headingOf({ x: 0, z: 0 }, { x: 3, z: 0 })).toBeCloseTo(EAST, 12);
    expect(headingOf({ x: 0, z: 0 }, { x: 0, z: 3 })).toBeCloseTo(SOUTH, 12);
  });

  it("wraps into (−π, π] and turns the short way", () => {
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(-Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(turnBetween(WEST, NORTH)).toBeCloseTo(-Math.PI / 2, 12);
    expect(turnBetween(NORTH, WEST)).toBeCloseTo(Math.PI / 2, 12);
  });

  it("faces each bin body from its approach, outward from the lane", () => {
    expect(headingOf(BIN_APPROACH.Olive, BIN_BODY.Olive)).toBeCloseTo(WEST, 12);
    expect(headingOf(BIN_APPROACH.Basil, BIN_BODY.Basil)).toBeCloseTo(EAST, 12);
    expect(onCentreline(BIN_APPROACH.Olive) && onCentreline(BIN_APPROACH.Basil)).toBe(true);
    expect(onRoad(BIN_BODY.Olive) || onRoad(BIN_BODY.Basil)).toBe(false);
  });
});

describe("the street graph", () => {
  it("knows the roads, the lanes and the wards", () => {
    expect(onCentreline({ x: -3, z: 0 })).toBe(true);
    expect(onCentreline({ x: 7, z: -3.2 })).toBe(true);
    expect(onCentreline({ x: 3, z: 3 })).toBe(false);
    expect(onRoad({ x: 3, z: -0.8 })).toBe(true);
    expect(onRoad({ x: 3, z: 3 })).toBe(false);
    expect(laneOf({ x: -5.8, z: -0.8 })).toBe(0);
    expect(laneOf({ x: 3, z: 4.5 })).toBeNull();
    expect([wardOf({ x: -0.1, z: 0 }), wardOf({ x: 0.1, z: 0 }), wardOf({ x: 0, z: 0 })]).toEqual(["Olive", "Basil", null]);
  });

  it("prices a short and a long route from their length and their turns", () => {
    const short = route({ x: -3, z: 0 }, EAST, { x: -1, z: 0 }, null, SPEED, RATE)!;
    expect(short.length).toBeCloseTo(2, 12);
    expect(short.seconds).toBeCloseTo(2 / SPEED, 12);
    expect(turns(short)).toBe(0);
    const long = route({ x: -1, z: 0 }, WEST, { x: -7, z: 3 }, WEST, SPEED, RATE)!;
    expect(long.length).toBeCloseTo(9, 12);
    expect(moves(long)).toEqual([[-7, 0], [-7, 3]]);
    // Down x = −7 (a quarter turn left), then a quarter turn back to face the bin.
    expect(long.seconds).toBeCloseTo(9 / SPEED + 2 * QUARTER, 12);
    expect(long.seconds).toBeGreaterThan(short.seconds * 4);
  });

  it("counts the first turn out of the current heading", () => {
    const ahead = route({ x: -3, z: 0 }, EAST, { x: -1, z: 0 }, null, SPEED, RATE)!;
    const behind = route({ x: -3, z: 0 }, WEST, { x: -1, z: 0 }, null, SPEED, RATE)!;
    expect(behind.seconds - ahead.seconds).toBeCloseTo(2 * QUARTER, 12);
    expect(behind.steps[0]).toEqual({ kind: "turn", heading: EAST });
  });

  it("takes the quicker of two legal ways round, and merges straight runs through crossroads", () => {
    const r = route({ x: 7, z: -3.2 }, SOUTH, { x: -7, z: 3 }, null, SPEED, RATE)!;
    expect(moves(r)).toEqual([[7, 0], [-7, 0], [-7, 3]]);
    expect(r.length).toBeCloseTo(3.2 + 14 + 3, 12);
  });

  it("goes round a cup lying on the centreline instead of over it", () => {
    const open = route({ x: -3, z: 0 }, EAST, { x: 3, z: 0 }, null, SPEED, RATE)!;
    const blocked = route({ x: -3, z: 0 }, EAST, { x: 3, z: 0 }, null, SPEED, RATE, [{ x: 1.2, z: 0 }])!;
    expect(moves(open)).toEqual([[3, 0]]);
    expect(blocked.length).toBeGreaterThan(open.length + 10);
    for (const step of blocked.steps) if (step.kind === "move") expect(step.to).not.toEqual({ x: 1.2, z: 0 });
  });

  it("refuses points off the roads", () => {
    expect(route({ x: 3, z: 3 }, EAST, { x: 0, z: 0 }, null, SPEED, RATE)).toBeNull();
    expect(route({ x: 0, z: 0 }, EAST, { x: 3, z: -0.8 }, null, SPEED, RATE)).toBeNull();
  });

  it("turns in place when it is already there", () => {
    const r = route({ x: -7, z: 3 }, SOUTH, { x: -7, z: 3 }, WEST, SPEED, RATE)!;
    expect(r.steps).toEqual([{ kind: "turn", heading: WEST }]);
    expect(r.seconds).toBeCloseTo(QUARTER, 12);
  });
});
