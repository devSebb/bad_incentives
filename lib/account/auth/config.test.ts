import { expect, it, vi } from "vitest";
import { accountConfig } from "./config";

vi.mock("server-only", () => ({}));

const env = {
  NODE_ENV: "test", GD_ACCOUNT_ORIGIN: "http://localhost:3199", GD_ACCOUNT_URL: "http://127.0.0.1:56421",
  GD_ACCOUNT_ANON_KEY: "anon", GD_ACCOUNT_SERVICE_KEY: "service",
} as const;

it("accepts the isolated stack on an exact loopback origin", () => {
  expect(accountConfig(env)).toEqual({
    origin: "http://localhost:3199", host: "localhost:3199", url: "http://127.0.0.1:56421", anonKey: "anon", serviceKey: "service",
  });
  expect(accountConfig({ ...env, GD_ACCOUNT_ORIGIN: "http://127.0.0.1:3199" })?.host).toBe("127.0.0.1:3199");
});

it.each([
  "https://localhost:3199", "http://localhost", "http://localhost:3199/", "http://localhost:3199/account", " http://localhost:3199",
  "http://LOCALHOST:3199", "http://localhost.example:3199", "http://user@localhost:3199", "http://localhost:3199@evil.example",
  "http://192.168.1.4:3199", "http://0.0.0.0:3199", "https://goaldiggers.example", "*", "",
])("refuses the origin %j", origin => {
  expect(accountConfig({ ...env, GD_ACCOUNT_ORIGIN: origin })).toBeNull();
});

it.each([
  "http://127.0.0.1:54321", "http://localhost:56421", "http://127.0.0.1:56421/", "https://127.0.0.1:56421",
  "http://127.0.0.1:56421@evil.example", "https://project.supabase.co", "",
])("refuses the service URL %j", url => {
  expect(accountConfig({ ...env, GD_ACCOUNT_URL: url })).toBeNull();
});

it("refuses a service key in the anon slot", () => {
  expect(accountConfig({ ...env, GD_ACCOUNT_ANON_KEY: "service" })).toBeNull();
});
