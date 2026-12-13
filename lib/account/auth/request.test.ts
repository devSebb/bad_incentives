import { expect, it, vi } from "vitest";
import { readAction } from "./request";

vi.mock("server-only", () => ({}));

const origin = "http://localhost:3199";
const config = { origin, host: "localhost:3199", url: "http://127.0.0.1:56421", anonKey: "anon", serviceKey: "service" };
const send = (body: unknown) => readAction(new Request(`${origin}/api/account`, {
  method: "POST", body: JSON.stringify(body),
  headers: { origin, "x-gd-account": "1", "content-type": "application/json; charset=utf-8" },
}), config);

const email = "ana@example.com", password = "long-enough-1", code = "123456";
const contest = { world: "clean-city", date: "2026-12-13", scenario: "daily", simVersion: 3 };
const look = { paint: "night", pin: "laurel" };
const player = "3f2b8c1e-9d4a-4b7c-8e21-5a6f7b8c9d0e";

const valid = [
  { action: "signup", email }, { action: "signin", email, password: "x" }, { action: "verify", email, code, password },
  { action: "forgot", email }, { action: "reset", email, code, password }, { action: "signout" },
  { action: "delete", password: "x", confirm: true },
  { action: "save", contest, memos: Array.from({ length: 80 }, (_, tick) => ({ tick, incentives: {} })) },
  { action: "exchange", player }, { action: "claim", confirm: true },
  { action: "equip", world: "depot", name: "Pip", look }, { action: "history", offset: 40 },
];

it.each(valid)("reads $action unchanged", async action => {
  expect(await send(action)).toEqual(action);
});

it.each(valid.filter(({ action }) => action !== "exchange"))("refuses a player ID in $action", async action => {
  await expect(send({ ...action, player })).rejects.toMatchObject({ status: 400 });
});

it("tidies an address but never a password", async () => {
  expect(await send({ action: "verify", email: " Ana@Example.COM ", code, password: "  Spaces stay  " }))
    .toEqual({ action: "verify", email, code, password: "  Spaces stay  " });
});

it.each([
  [{ action: "signup", email: "ana" }, "Enter a valid email address."],
  [{ action: "signup", email: `${"a".repeat(250)}@example.com` }, "Enter a valid email address."],
  [{ action: "signup", email: [email] }, "Enter a valid email address."],
  [{ action: "verify", email, code, password: "nine-char" }, "Use a password of 10 to 72 characters."],
  [{ action: "verify", email, code, password: "x".repeat(73) }, "Use a password of 10 to 72 characters."],
  [{ action: "verify", email, code }, "Use a password of 10 to 72 characters."],
  [{ action: "reset", email, code, password: "é".repeat(37) }, "Use a password of 10 to 72 characters."],
  [{ action: "signin", email, password: "" }, "Enter your password."],
  [{ action: "verify", email, code: "12345", password }, "Enter the six-digit code from the email."],
  [{ action: "verify", email, code: 123456, password }, "Enter the six-digit code from the email."],
  [{ action: "delete", password, confirm: "true" }, "Confirm this step to continue."],
  [{ action: "claim" }, "Confirm this step to continue."],
])("explains what to fix in %j", async (action, message) => {
  await expect(send(action)).rejects.toMatchObject({ status: 400, message });
});

it.each([
  null, [], "signin", {}, { action: "admin" }, { action: "signout", scope: "global" },
  { action: "signup", email, password }, // a password chosen before the address is proven
  { action: "signin", email, password, "<b>secret</b>": 1 },
  { action: "save", contest, memos: [] }, { action: "save", contest, memos: Array(81).fill({}) },
  { action: "save", contest: { ...contest, score: 9 }, memos: [{}] }, { action: "save", contest, memos: [{}], score: 9 },
  { action: "exchange", player: "manager_test-1234" }, { action: "equip", world: "mars", name: "Pip", look },
  { action: "equip", world: "depot", name: "Pip", look: { ...look, paint: "gold" } },
  { action: "history", offset: 10 }, { action: "history", offset: -20 }, { action: "history", offset: "20" },
])("refuses %j without quoting it", async action => {
  await expect(send(action)).rejects.toMatchObject({ status: 400, message: "That account request is not valid." });
});
