import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { writesEnabled } from "./writeGuard";

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient }));

const client = { dummy: true };
const refusal = "Leaderboard writes are refused outside Vercel production";
const outsideProduction = [
  { VERCEL: undefined, VERCEL_ENV: undefined },
  { VERCEL: undefined, VERCEL_ENV: "production" },
  { VERCEL: undefined, VERCEL_ENV: "development" },
  { VERCEL: "1", VERCEL_ENV: "development" },
  { VERCEL: "1", VERCEL_ENV: "preview" },
  { VERCEL: "1", VERCEL_ENV: "staging" },
  { VERCEL: "1", VERCEL_ENV: "Production" },
  { VERCEL: "1", VERCEL_ENV: undefined },
  { VERCEL: "true", VERCEL_ENV: "production" },
];
function stubDeployment(env: { VERCEL: string | undefined; VERCEL_ENV: string | undefined }) {
  vi.stubEnv("VERCEL", env.VERCEL);
  vi.stubEnv("VERCEL_ENV", env.VERCEL_ENV);
}

beforeEach(() => {
  vi.resetModules();
  createClient.mockReset().mockReturnValue(client);
  vi.stubEnv("SUPABASE_URL", "https://example.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-only-key");
  stubDeployment({ VERCEL: "1", VERCEL_ENV: "production" });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it.each(outsideProduction)("dbWrite refuses outside Vercel production (VERCEL=$VERCEL, VERCEL_ENV=$VERCEL_ENV)", async env => {
  stubDeployment(env);
  const { dbWrite } = await import("./db");
  expect(() => dbWrite()).toThrow(refusal);
  expect(createClient).not.toHaveBeenCalled();
});

it("dbWrite returns the dbRead client in Vercel production", async () => {
  const { dbRead, dbWrite } = await import("./db");
  expect(dbWrite()).toBe(client);
  expect(dbWrite()).toBe(dbRead());
  expect(createClient).toHaveBeenCalledExactlyOnceWith("https://example.test", "test-only-key", { auth: { persistSession: false } });
});

it.each(outsideProduction)("dbRead still works outside Vercel production (VERCEL=$VERCEL, VERCEL_ENV=$VERCEL_ENV)", async env => {
  stubDeployment(env);
  const { dbRead, dbWrite } = await import("./db");
  expect(dbRead()).toBe(client);
  expect(dbRead()).toBe(client);
  expect(createClient).toHaveBeenCalledExactlyOnceWith("https://example.test", "test-only-key", { auth: { persistSession: false } });
  expect(() => dbWrite()).toThrow(refusal);
  expect(createClient).toHaveBeenCalledTimes(1);
});

it.each([undefined, ""])("dbRead still reports a missing SUPABASE_URL (%j)", async value => {
  vi.stubEnv("SUPABASE_URL", value);
  const { dbRead, dbWrite } = await import("./db");
  expect(() => dbRead()).toThrow("Missing env var SUPABASE_URL");
  expect(() => dbWrite()).toThrow("Missing env var SUPABASE_URL");
  expect(createClient).not.toHaveBeenCalled();
});

it("writesEnabled is true only for Vercel production", () => {
  expect(writesEnabled({ NODE_ENV: "test", VERCEL: "1", VERCEL_ENV: "production" })).toBe(true);
  for (const env of outsideProduction) {
    expect(writesEnabled({ NODE_ENV: "production", ...env })).toBe(false);
  }
});
