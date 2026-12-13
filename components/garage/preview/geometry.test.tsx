import { renderToStaticMarkup } from "react-dom/server";
import * as T from "three";
import { describe, expect, it } from "vitest";
import { ROSTER, type Paint } from "../../../lib/garage/model";
import { palette } from "../../../lib/design";
import { courierShell } from "../../world/Courier";
import { finishes, pinGeometry } from "../../world/Livery";
import { LOOKS } from "../../worlds/clean-city/street/actors/looks";
import { sweeperParts, sweeperShell } from "../../worlds/clean-city/street/actors/models";
import RobotPreview from "./RobotPreview";

function hasColor(g: T.BufferGeometry, hex: string) {
  const target = new T.Color(hex).toArray().map(Math.fround);
  const rgb = g.getAttribute("color").array;
  for (let i = 0; i < rgb.length; i += 3) {
    if (rgb[i] === target[0] && rgb[i + 1] === target[1] && rgb[i + 2] === target[2]) return true;
  }
  return false;
}

describe("Garage shells", () => {
  const builds: [string, (paint: Paint) => T.BufferGeometry, number, string][] = [
    ["sprinter", p => courierShell("sprinter", p), 26316, palette.sprinter],
    ["clerk", p => courierShell("clerk", p), 30204, palette.clerk],
    ["gambler", p => courierShell("gambler", p), 19008, palette.gambler],
    ["Olive", p => sweeperShell("Olive", p), 31656, "#9ee5c5"],
    ["Basil", p => sweeperShell("Basil", p), 31248, "#9ee5c5"],
    ["Mint", p => sweeperShell("Mint", p), 31176, "#9ee5c5"],
    ["Sage", p => sweeperShell("Sage", p), 35748, "#9ee5c5"],
    ["Fennel", p => sweeperShell("Fennel", p), 33180, "#9ee5c5"],
    ["Thyme", p => sweeperShell("Thyme", p), 30372, "#9ee5c5"],
  ];

  it.each(builds)("keeps the original %s shell and isolates each fitting", (_, make, count, original) => {
    const stock = make("factory");
    const colors = stock.attributes.color.array.slice();
    expect(stock.attributes.position.count).toBe(count);
    expect(hasColor(stock, original)).toBe(true);
    for (const paint of ["signal", "founders", "night", "service"] as const) {
      const g = make(paint);
      expect(g).not.toBe(stock);
      expect(g.attributes.position.count).toBeGreaterThan(count);
      expect(g.attributes.position.count).toBe(g.attributes.color.count);
      expect(hasColor(g, finishes[paint].enamel)).toBe(true);
      expect(hasColor(g, finishes[paint].trim)).toBe(true);
      expect(hasColor(g, original)).toBe(false);
      g.dispose();
    }
    expect(make("factory")).toBe(stock);
    expect(stock.attributes.color.array.every((c, i) => c === colors[i])).toBe(true);
  });

  it("shares only factory meshes across identical robots and leaves moving parts alone", () => {
    const olive = sweeperParts("Olive");
    expect(sweeperShell("Olive", "factory")).toBe(olive.body);
    const left = courierShell("clerk", "signal"), right = courierShell("clerk", "signal");
    expect(left.attributes.color.array).not.toBe(right.attributes.color.array);
    left.dispose();
    expect(hasColor(right, finishes.signal.enamel)).toBe(true);
    right.dispose();
    expect(olive.hopper).toBe(sweeperParts("Basil").hopper);
    expect(hasColor(olive.hopper, "#ff6b45")).toBe(true);
  });

  it("makes separate raised inspector and laurel fittings without recolouring the shell", () => {
    const inspector = pinGeometry("inspector"), laurel = pinGeometry("laurel");
    expect(inspector).not.toBe(laurel);
    expect(hasColor(inspector, "#6addff")).toBe(true);
    expect(hasColor(laurel, "#0a5a47")).toBe(true);
    for (const g of [inspector, laurel]) {
      expect(g.boundingBox!.max.z).toBeGreaterThan(.25);
      expect(g.boundingBox!.min.z).toBeLessThan(0);
    }
  });

  it.each(["depot", "clean-city"])("labels the selected %s look before WebGL is available", world => {
    const robot = ROSTER.find(r => r.world === world)!;
    const markup = renderToStaticMarkup(<RobotPreview robot={robot} look={{ paint: "founders", pin: "inspector" }} />);
    expect(markup).toContain(`aria-label="${robot.name}, ${robot.model}. Founders Edition. Inspector pin.`);
    expect(markup).toContain("<svg");
    expect(markup).toContain(">FE<");
    expect(markup).not.toContain("<canvas");
    expect(markup).not.toContain("<button");
  });

  it("retains each City robot's roof accent and brush colour in the static preview", () => {
    for (const robot of ROSTER.filter(r => r.world === "clean-city")) {
      const spec = LOOKS[robot.name as keyof typeof LOOKS];
      const markup = renderToStaticMarkup(<RobotPreview robot={robot} look={{ paint: "signal", pin: "none" }} />);
      expect(markup).toContain(`fill="${spec.accent}"`);
      expect(markup).toContain(`fill="${spec.bristle}"`);
    }
  });
});
