import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import * as route from "./route";

const { connection } = vi.hoisted(() => ({ connection: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", async original => ({ ...await original<object>(), connection }));

it("waits for a real request before answering, so a build can't freeze the reply", async () => {
  vi.stubEnv("GD_ACCOUNT_ORIGIN", undefined);
  const order: string[] = [];
  connection.mockImplementation(async () => { order.push("connection"); });
  const request = new NextRequest("http://localhost:3199/api/account");
  const headers = vi.spyOn(request, "headers", "get").mockImplementation(() => { order.push("headers"); return new Headers(); });
  const response = await route.GET(request);
  expect(order[0]).toBe("connection");
  expect(await response.json()).toEqual({ available: false, email: null, guest: false, profile: null });
  headers.mockRestore();
  vi.unstubAllEnvs();
});

it("exports only a read and a mutation", () => {
  expect(Object.keys(route).sort()).toEqual(["GET", "POST"]);
});
