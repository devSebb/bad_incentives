import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY } from "../../lib/garage/model";
import { AccountError, type AccountAction } from "../../lib/account/types";
import { ACCOUNT_CHANGE, accountRequest, onAccountChange } from "./client";

const SIGNED_OUT = { available: true, email: null, guest: false, profile: null };
const PROFILE = { progress: EMPTY, history: [], total: 0 };
const SIGN_IN: AccountAction = { action: "signin", email: "crew@example.com", password: "correct horse battery" };
const PLAYER = "3f0c8a52-6a0e-4c1e-9b57-0d8d2f7a1c11";

/** Same-name channels hear each other but never themselves, as in a browser. */
class Channel {
  static open = new Set<Channel>();
  static sent: unknown[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) { Channel.open.add(this); }
  postMessage(data: unknown) {
    Channel.sent.push(data);
    for (const other of Channel.open) if (other !== this && other.name === this.name) other.onmessage?.({ data });
  }
  close() { Channel.open.delete(this); }
}

const send = vi.fn<typeof fetch>();
const logs = ["log", "info", "warn", "error", "debug"] as const;
let announced: Event[] = [];

beforeEach(() => {
  announced = [];
  Channel.open.clear();
  Channel.sent = [];
  const view = new EventTarget();
  view.addEventListener(ACCOUNT_CHANGE, event => announced.push(event));
  vi.stubGlobal("window", view);
  vi.stubGlobal("BroadcastChannel", Channel);
  vi.stubGlobal("fetch", send);
  send.mockReset().mockImplementation(async () => Response.json(SIGNED_OUT));
  for (const level of logs) vi.spyOn(console, level);
});

afterEach(() => {
  for (const level of logs) expect(console[level]).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function rejected(action?: AccountAction) {
  const error = await accountRequest(action).then(() => null, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(AccountError);
  return error as AccountError;
}

describe("accountRequest", () => {
  it("reads with an uncached same-origin GET and announces nothing", async () => {
    expect(await accountRequest()).toEqual(SIGNED_OUT);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe("/api/account");
    expect(init).toMatchObject({ method: "GET", cache: "no-store", credentials: "same-origin", redirect: "error" });
    expect(init?.headers).toEqual({ Accept: "application/json", "X-GD-Account": "1" });
    expect(init?.body).toBeUndefined();
    expect(announced).toEqual([]);
    expect(Channel.sent).toEqual([]);
  });

  it("posts exactly the action as JSON, with secrets in the body only", async () => {
    send.mockResolvedValueOnce(Response.json({ ...SIGNED_OUT, email: SIGN_IN.email, profile: PROFILE, message: "You're signed in." }));
    expect(await accountRequest(SIGN_IN)).toEqual({ ...SIGNED_OUT, email: SIGN_IN.email, profile: PROFILE, message: "You're signed in." });
    const [url, { body, ...init } = {}] = send.mock.calls[0];
    expect(init).toMatchObject({ method: "POST", cache: "no-store", credentials: "same-origin" });
    expect(init.headers).toEqual({ Accept: "application/json", "Content-Type": "application/json", "X-GD-Account": "1" });
    expect(JSON.parse(String(body))).toEqual(SIGN_IN);
    expect(JSON.stringify([url, init])).not.toContain(SIGN_IN.password);
  });

  it("announces a successful change once in this tab and once to others, without saying what it was", async () => {
    await accountRequest({ action: "exchange", player: PLAYER });
    expect(announced).toHaveLength(1);
    expect(announced[0]).not.toHaveProperty("detail");
    expect(Channel.sent).toEqual(["changed"]);
    expect(Channel.open.size, "no channel left open").toBe(0);
  });

  it("announces nothing for an older page of history or a refused action", async () => {
    await accountRequest({ action: "history", offset: 20 });
    send.mockResolvedValueOnce(Response.json({ error: "Wrong email or password." }, { status: 401 }));
    expect(await rejected(SIGN_IN)).toMatchObject({ message: "Wrong email or password.", status: 401 });
    expect(announced).toEqual([]);
    expect(Channel.sent).toEqual([]);
  });

  it.each(["missing", "denied", "closed"])("still succeeds when broadcasting is %s", async reason => {
    vi.stubGlobal("BroadcastChannel", reason === "missing" ? undefined : class {
      constructor() { if (reason === "denied") throw new DOMException("denied", "SecurityError"); }
      postMessage() { throw new DOMException("closed", "InvalidStateError"); }
      close() {}
    });
    expect(await accountRequest({ action: "signout" })).toEqual(SIGNED_OUT);
    expect(announced).toHaveLength(1);
  });

  it("never passes on a network error's own words, which can quote the request", async () => {
    send.mockRejectedValueOnce(new TypeError(`Failed to fetch ${SIGN_IN.password}`));
    const error = await rejected(SIGN_IN);
    expect(error.status).toBe(0);
    expect(error.message).toContain("Can’t reach the account service");
    expect(`${error.message}${error.stack}${String(error.cause)}`).not.toContain(SIGN_IN.password);
  });

  it.each([
    ["a crash page", new Response("<h1>stack trace at db.ts</h1>", { status: 500 })],
    ["an unexpected body", Response.json({ message: "stack trace at db.ts" }, { status: 500 })],
    ["an oversized message", Response.json({ error: "stack trace ".repeat(50) }, { status: 500 })],
  ])("replaces %s with plain words", async (_, response) => {
    send.mockResolvedValueOnce(response);
    const error = await rejected();
    expect(error.status).toBe(500);
    expect(error.message).not.toContain("stack trace");
  });

  it.each([
    ["not JSON", new Response("<html>", { status: 200 })],
    ["missing fields", Response.json({ available: true })],
    ["a profile with no account", Response.json({ ...SIGNED_OUT, profile: PROFILE })],
    ["a broken profile", Response.json({ ...SIGNED_OUT, email: "crew@example.com", profile: { total: 3 } })],
  ])("refuses a successful answer that is %s", async (_, response) => {
    send.mockResolvedValueOnce(response);
    expect(await rejected()).toMatchObject({ status: 0 });
  });

  it("drops anything outside the agreed fields", async () => {
    send.mockResolvedValueOnce(Response.json({ ...SIGNED_OUT, token: "secret", userId: "private" }));
    expect(await accountRequest()).toEqual(SIGNED_OUT);
  });

  it("takes the context from the header only, and leaves it out when there is none", async () => {
    send.mockResolvedValueOnce(Response.json({ ...SIGNED_OUT, context: "from the body" }, { headers: { "X-GD-Context": "opaque-1" } }));
    expect(await accountRequest()).toEqual({ ...SIGNED_OUT, context: "opaque-1" });
    send.mockResolvedValueOnce(Response.json({ ...SIGNED_OUT, context: "from the body" }));
    expect(await accountRequest()).not.toHaveProperty("context");
  });

  it("sends back only the context it is given, as a header, and remembers none", async () => {
    const claim: AccountAction = { action: "claim", confirm: true };
    send.mockImplementation(async () => Response.json(SIGNED_OUT, { headers: { "X-GD-Context": "opaque-2" } }));
    expect((await accountRequest(claim, "opaque-1")).context).toBe("opaque-2");
    await accountRequest(claim);
    await accountRequest(undefined, "opaque-1"); // a read never needs one
    const [given, none, read] = send.mock.calls.map(([, init]) => init!);
    expect(given.headers).toMatchObject({ "X-GD-Context": "opaque-1" });
    expect(given.body).toBe(JSON.stringify(claim));
    for (const init of [none, read]) expect(init.headers).not.toHaveProperty("X-GD-Context");
  });

  it("refuses to run outside a browser", async () => {
    vi.stubGlobal("window", undefined);
    await rejected();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("onAccountChange", () => {
  it("hears this tab's change once, not again through the channel", async () => {
    const heard = vi.fn();
    const stop = onAccountChange(heard);
    await accountRequest({ action: "signout" });
    expect(heard.mock.calls).toEqual([[false]]);
    stop();
  });

  it("hears another tab, and stops listening when asked", () => {
    const heard = vi.fn(), other = vi.fn();
    const stop = onAccountChange(heard), stopOther = onAccountChange(other);
    const tab = new Channel(ACCOUNT_CHANGE);
    tab.postMessage("changed");
    expect(heard.mock.calls).toEqual([[true]]);
    stop();
    stop();
    tab.postMessage("changed");
    window.dispatchEvent(new Event(ACCOUNT_CHANGE));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(other.mock.calls).toEqual([[true], [true], [false]]);
    stopOther();
    expect([...Channel.open]).toEqual([tab]);
  });
});
