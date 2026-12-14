import { describe, expect, it } from "vitest";
import { isPlayPauseKey, notchFocus, type ShortcutEvent } from "./keys";

const press = (overrides: Partial<ShortcutEvent> = {}): ShortcutEvent => ({
  key: " ", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false, target: null, ...overrides,
});
/** An element that is, or sits inside, the first matching tag. */
const inside = (tag: string) => ({ closest: (selector: string) => (selector.split(", ").includes(tag) ? {} : null) }) as unknown as EventTarget;

describe("isPlayPauseKey", () => {
  it("takes a plain Space from the page or the map", () => {
    expect(isPlayPauseKey(press())).toBe(true);
    expect(isPlayPauseKey(press({ target: inside("div") }))).toBe(true);
    expect(isPlayPauseKey(press({ target: inside("canvas") }))).toBe(true);
  });

  it("leaves Space to every control that uses it", () => {
    for (const tag of ["button", "summary", "input", "select", "textarea", "a[href]"]) {
      expect(isPlayPauseKey(press({ target: inside(tag) })), tag).toBe(false);
    }
  });

  it("ignores other keys, modified keys and a Space something else has handled", () => {
    expect(isPlayPauseKey(press({ key: "p" }))).toBe(false);
    expect(isPlayPauseKey(press({ key: "Enter" }))).toBe(false);
    for (const modifier of ["altKey", "ctrlKey", "metaKey", "shiftKey"] as const) expect(isPlayPauseKey(press({ [modifier]: true })), modifier).toBe(false);
    expect(isPlayPauseKey(press({ defaultPrevented: true }))).toBe(false);
  });
});

describe("notchFocus", () => {
  it("moves one notch with the arrows and stops at both ends", () => {
    expect([notchFocus("ArrowRight", 2, 6), notchFocus("ArrowUp", 2, 6)]).toEqual([3, 3]);
    expect([notchFocus("ArrowLeft", 2, 6), notchFocus("ArrowDown", 2, 6)]).toEqual([1, 1]);
    expect([notchFocus("ArrowRight", 5, 6), notchFocus("ArrowLeft", 0, 6)]).toEqual([5, 0]);
  });

  it("jumps with Home and End, and leaves every other key alone", () => {
    expect([notchFocus("Home", 4, 6), notchFocus("End", 1, 6)]).toEqual([0, 5]);
    for (const key of ["Tab", "Enter", " ", "3"]) expect(notchFocus(key, 2, 6)).toBeNull();
    expect(notchFocus("ArrowRight", -1, 6)).toBeNull();
  });
});
