import { afterEach, describe, expect, it, vi } from "vitest";
import config from "../vitest.config.mjs";
import { scrubServiceEnv } from "./serviceEnv";

const blocked = "Network access is blocked in tests: stub fetch explicitly.";
const url = "https://example.invalid/?key=synthetic-key";
const serviceNames = [
  "GD_ACCOUNT_ANON_KEY", "GD_ACCOUNT_ORIGIN", "GD_ACCOUNT_SERVICE_KEY", "GD_ACCOUNT_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_URL",
  "RATE_LIMIT_SECRET",
  "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_URL",
  "VERCEL", "VERCEL_ENV", "VERCEL_URL",
];
const unrelatedNames = [
  "NODE_ENV", "PATH", "NEXT_PUBLIC_SITE_URL", "SUPABASE", "SUPABASEURL", "MY_SUPABASE_URL",
  "MY_VERCEL_NOTE", "GD_ACCOUNT", "RATE_LIMIT_SECRET_HINT", "FILING_WORLDS", "CITY_STREET_PREVIEW",
];
const synthetic = (names: string[]) => Object.fromEntries(names.map(name => [name, "synthetic"]));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("loads the isolation setup before the tests", () => {
  expect(config.test?.setupFiles).toContain("./tests/vitest.setup.ts");
});

describe("scrubServiceEnv", () => {
  it("removes every service name and returns the removed names sorted", () => {
    const env = synthetic(serviceNames);
    expect(scrubServiceEnv(env)).toEqual(serviceNames);
    expect(Object.keys(env)).toEqual([]);
  });

  it("leaves unrelated names alone", () => {
    const env: Record<string, string | undefined> = synthetic([...unrelatedNames, ...serviceNames]);
    expect(scrubServiceEnv(env)).toEqual(serviceNames);
    expect(Object.keys(env).sort()).toEqual([...unrelatedNames].sort());
    expect(scrubServiceEnv(synthetic(unrelatedNames))).toEqual([]);
  });

  it("left no service name in the real environment", () => {
    expect(scrubServiceEnv(synthetic(Object.keys(process.env)))).toEqual([]);
    for (const name of serviceNames) expect(Object.hasOwn(process.env, name)).toBe(false);
  });
});

describe("fetch guard", () => {
  it("rejects unstubbed fetch with a fixed message that leaks nothing from the request", async () => {
    await expect(fetch(url)).rejects.toThrow(blocked);
    const error = await fetch(url, {
      method: "POST", headers: { authorization: "Bearer synthetic-key" }, body: "synthetic-body",
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    const { message } = error as Error;
    expect(message).toBe(blocked);
    for (const leak of [url, "example.invalid", "synthetic-key", "synthetic-body"]) expect(message).not.toContain(leak);
  });

  it("yields to an explicit stub", async () => {
    const response = new Response("synthetic");
    const stub = vi.fn<typeof fetch>(async () => response);
    vi.stubGlobal("fetch", stub);
    await expect(fetch(url)).resolves.toBe(response);
    expect(stub).toHaveBeenCalledExactlyOnceWith(url);
  });

  it("is restored, not the real fetch, by vi.unstubAllGlobals", async () => {
    const stub = vi.fn<typeof fetch>(async () => new Response("synthetic"));
    vi.stubGlobal("fetch", stub);
    await fetch(url);
    expect(stub).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    await expect(fetch(url)).rejects.toThrow(blocked);
    expect(stub).toHaveBeenCalledTimes(1);
  });
});

describe("explicit env stubs", () => {
  it("stay visible until vi.unstubAllEnvs", () => {
    vi.stubEnv("SUPABASE_URL", "synthetic");
    expect(process.env.SUPABASE_URL).toBe("synthetic");
    vi.unstubAllEnvs();
    expect(Object.hasOwn(process.env, "SUPABASE_URL")).toBe(false);
  });
});
