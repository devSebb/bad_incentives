import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isValidElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../lib/worlds/clean-city/street", () => ({
  createStreetRun: (bonus: number) => ({ duration: 18, bonus, opening: [] }),
  sampleStreet: (_run: unknown, time: number) => ({ time, robots: [], cups: [], events: [], handoffs: 0, binned: 0 }),
}));

const { default: Page, metadata } = await import("../../../../app/dev/clean-city/page");
const { default: StreetDemo } = await import("./StreetDemo");

function outcome() {
  try {
    const element = Page();
    return isValidElement(element) && element.type === StreetDemo ? "street" : "other";
  } catch (error) {
    return (error as { digest?: string }).digest ?? "error";
  }
}

describe("/dev/clean-city", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const local = (flag: string | undefined) => {
    vi.stubEnv("CITY_STREET_PREVIEW", flag);
    vi.stubEnv("VERCEL", undefined);
    vi.stubEnv("VERCEL_ENV", undefined);
  };

  it("is a 404 on a default build", () => {
    local(undefined);
    expect(outcome()).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    local("0");
    expect(outcome()).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
  });

  it("serves the street test on a local opt-in build", () => {
    local("1");
    expect(outcome()).toBe("street");
  });

  it("is a 404 on Vercel even with the flag", () => {
    local("1");
    vi.stubEnv("VERCEL", "1");
    expect(outcome()).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    local("1");
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(outcome()).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
  });

  it("asks not to be indexed", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("never files, submits, stores or calls the network", () => {
    const dir = import.meta.dirname;
    const sources = readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter(f => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .map(f => join(dir, f))
      .concat(join(dir, "../../../../app/dev/clean-city/page.tsx"));
    expect(sources.length).toBeGreaterThanOrEqual(8);
    for (const file of sources) {
      const source = readFileSync(file, "utf8");
      for (const banned of [/\bfetch\(/, /\/api\//, /localStorage|sessionStorage|indexedDB/, /sendBeacon|XMLHttpRequest|WebSocket|EventSource/, /casebook/i, /type="submit"|<form/]) {
        expect(source, `${file} ${banned}`).not.toMatch(banned);
      }
    }
  });
});
