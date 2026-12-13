import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetLimits } from "../../../lib/account/auth/limits";
import { hashGuest } from "../../../lib/account/data";
import { AccountError, type AccountAction } from "../../../lib/account/types";
import { GUEST_COOKIE, SESSION_COOKIE, handleGet, handlePost } from "./handler";

// The real Supabase client runs against a small stand-in for local Auth. `fetch` is stubbed: nothing leaves the process.
const { accountData } = vi.hoisted(() => ({ accountData: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../../../lib/account/data", async original => ({ ...await original<object>(), accountData }));

const ORIGIN = "http://localhost:3199", STACK = "http://127.0.0.1:56421";
const ANON = "anon-key-for-tests", SERVICE = "service-key-for-tests";
const ana = { id: "11111111-1111-4111-8111-111111111111", email: "ana@example.com", password: "ana-password" };
const bo = { id: "22222222-2222-4222-8222-222222222222", email: "bo@example.com", password: "bo-password" };
const GUEST = "g".repeat(43), NEW_GUEST = "n".repeat(43);
const SIGNED_OUT = { available: true, email: null, guest: false, profile: null };
const UNAVAILABLE = { available: false, email: null, guest: false, profile: null };
const PROFILE = { progress: {}, history: [], total: 0 };

type User = { id: string; email: string; password: string; confirmed: boolean };
type Call = { path: string; apikey: string | null; bearer: string | null; body: Record<string, unknown>; init: RequestInit; url: string };
let users: User[], sessions: Map<string, string>, codes: { signup?: string; recovery?: string }, calls: Call[];
/** Answers for one path, in place of the stand-in's own. */
let faults: Record<string, () => Response>;

const json = (body: unknown, status = 200) => Response.json(body, { status });
const authError = (error_code: string, status: number) => json({ code: status, error_code, msg: `${error_code} for ana@example.com` }, status);
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const jwt = (claims: object, signature = "signed") => `${encode({ alg: "HS256" })}.${encode(claims)}.${signature}`;
const userJson = ({ id, email, confirmed }: User) => ({
  id, email, aud: "authenticated", user_metadata: { session_id: "spoofed" }, ...(confirmed && { email_confirmed_at: "2026-12-13T00:00:00Z" }),
});

function open(user: { id: string }) {
  const session_id = crypto.randomUUID();
  sessions.set(session_id, user.id);
  return jwt({ sub: user.id, session_id });
}
function session(user: User) {
  return json({ access_token: open(user), refresh_token: "refresh-secret", token_type: "bearer", expires_in: 3600, user: userJson(user) });
}
function claims(bearer: string | null) {
  return JSON.parse(Buffer.from(bearer?.split(".")[1] ?? "", "base64url").toString() || "{}") as { sub?: string; session_id?: string };
}

async function stack(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input)), headers = new Headers(init.headers), method = init.method ?? "GET";
  const path = `${method} ${url.pathname}${url.search}`;
  const body = init.body ? JSON.parse(String(init.body)) : {};
  const bearer = headers.get("authorization")?.replace("Bearer ", "") ?? null;
  calls.push({ path, apikey: headers.get("apikey"), bearer, body, init, url: url.href });
  if (faults[path]) return faults[path]();

  const byEmail = users.find(user => user.email === body.email);
  const { sub, session_id } = bearer?.endsWith(".signed") ? claims(bearer) : {};
  const caller = users.find(user => user.id === sub);
  switch (path.replace(/users\/.*/, "users/:id")) {
    case "GET /auth/v1/health": return json({});
    case "POST /auth/v1/signup": {
      // As Auth does it: a confirmed address gets a made-up user, and an unconfirmed one keeps its first password.
      const user = { id: crypto.randomUUID(), email: body.email, password: body.password, confirmed: false };
      if (!byEmail) users.push(user);
      return json(userJson(byEmail?.confirmed === false ? byEmail : user));
    }
    case "POST /auth/v1/recover": return json({});
    case "POST /auth/v1/token?grant_type=password":
      if (!byEmail || byEmail.password !== body.password) return authError("invalid_credentials", 400);
      return byEmail.confirmed ? session(byEmail) : authError("email_not_confirmed", 400);
    case "POST /auth/v1/verify": {
      // As Auth does it: "email" accepts either code, the other types only their own.
      const valid = body.type === "email" ? Object.values(codes) : [codes[body.type as "signup" | "recovery"]];
      if (!byEmail || !valid.includes(body.token)) return authError("otp_expired", 403);
      byEmail.confirmed = true;
      return session(byEmail);
    }
    case "GET /auth/v1/user":
      if (!bearer?.endsWith(".signed")) return authError("bad_jwt", 403);
      // Auth lets a token without a session_id through.
      if (session_id && !sessions.has(session_id)) return authError("session_not_found", 403);
      return caller ? json(userJson(caller)) : authError("user_not_found", 403);
    case "PUT /auth/v1/user":
      if (!caller) return authError("bad_jwt", 403);
      if (caller.password === body.password) return authError("same_password", 422);
      caller.password = body.password;
      return json(userJson(caller));
    case "POST /auth/v1/logout?scope=local":
    case "POST /auth/v1/logout?scope=others":
    case "POST /auth/v1/logout?scope=global":
      if (!session_id || !sessions.has(session_id)) return authError("session_not_found", 403);
      for (const [id, owner] of sessions) {
        const own = id === session_id;
        if (path.endsWith("others") ? owner === sub && !own : own || (path.endsWith("global") && owner === sub)) sessions.delete(id);
      }
      return new Response(null, { status: 204 });
    case "POST /rest/v1/rpc/gd_session": return json(sessions.get(body.p_session) === body.p_user);
    case "GET /auth/v1/admin/users/:id":
    case "DELETE /auth/v1/admin/users/:id": {
      const user = users.find(({ id }) => path.endsWith(id));
      if (!user) return authError("user_not_found", 404);
      if (method === "DELETE") users = users.filter(other => other !== user);
      return json(userJson(user));
    }
  }
  throw new Error(`Unexpected call: ${path}`);
}

type Options = { session?: string; guest?: string; headers?: Record<string, string | null>; body?: BodyInit };
/** Worked out here from the documented rule, not by the code under test. */
const contextFor = ({ session, guest }: Options = {}) => createHmac("sha256", SERVICE)
  .update(`gd-account-context-v1\0${JSON.stringify([session ?? null, guest ? hashGuest(guest) : null])}`).digest("base64url");
/** A page that is up to date: a POST carries the context of its own cookies unless a test says otherwise. */
function request(method: "GET" | "POST", action: unknown, { session, guest, headers = {}, body }: Options = {}) {
  const cookie = [session && `${SESSION_COOKIE}=${session}`, guest && `${GUEST_COOKIE}=${guest}`].filter(Boolean).join("; ");
  const all = new Headers({
    host: "localhost:3199", "x-forwarded-host": "localhost:3199", ...(cookie && { cookie }),
    ...(method === "POST" && {
      origin: ORIGIN, "x-gd-account": "1", "content-type": "application/json", "sec-fetch-site": "same-origin",
      "x-gd-context": contextFor({ session, guest }),
    }),
  });
  for (const [name, value] of Object.entries(headers)) {
    if (value === null) all.delete(name);
    else all.set(name, value);
  }
  return new NextRequest(`${ORIGIN}/api/account`, {
    method, headers: all, ...(method === "POST" && { body: body ?? JSON.stringify(action), duplex: "half" as const }),
  });
}
async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text), cookies: response.headers.getSetCookie(), headers: response.headers };
}
const get = async (options?: Options) => read(await handleGet(request("GET", null, options)));
const post = async (action: AccountAction | object, options?: Options) => read(await handlePost(request("POST", action, options)));
const contextIn = ({ headers }: { headers: Headers }) => headers.get("x-gd-context");
const sent = (path: string) => calls.filter(call => call.path.startsWith(path));
const paths = () => calls.map(call => call.path);
const cleared = (name: string) => expect.stringMatching(new RegExp(`^${name}=;.*Max-Age=0`));
const signIn = { action: "signin", email: ana.email, password: ana.password } as const;
const save = { action: "save", contest: { world: "depot", date: "2026-12-13", scenario: "daily", simVersion: 3 }, memos: [{ tick: 0 }] };
const log = vi.spyOn(console, "error");

beforeEach(() => {
  users = [{ ...ana, confirmed: true }, { ...bo, confirmed: true }];
  sessions = new Map();
  codes = { signup: "111111", recovery: "222222" };
  calls = [];
  faults = {};
  resetLimits();
  log.mockReset();
  accountData.mockReset().mockImplementation(async (_db, userId) => ({ guest: false, profile: userId && PROFILE }));
  vi.stubGlobal("fetch", vi.fn(stack));
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("GD_ACCOUNT_ORIGIN", ORIGIN);
  vi.stubEnv("GD_ACCOUNT_URL", STACK);
  vi.stubEnv("GD_ACCOUNT_ANON_KEY", ANON);
  vi.stubEnv("GD_ACCOUNT_SERVICE_KEY", SERVICE);
  // The shared database's own names, which accounts must never read.
  vi.stubEnv("SUPABASE_URL", "https://shared.example.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "shared-service-key");
});

afterEach(() => {
  // These hold for every request any test makes.
  for (const { url, path, apikey, init } of calls) {
    expect(url.startsWith(`${STACK}/`)).toBe(true);
    expect(apikey).toBe(/\/rest\/|\/admin\//.test(path) ? SERVICE : ANON);
    expect(init).toMatchObject({ cache: "no-store", redirect: "error", signal: expect.any(AbortSignal) });
  }
  const logged = JSON.stringify(log.mock.calls);
  for (const secret of [ana.email, ana.password, "refresh-secret", GUEST, NEW_GUEST, ".signed"]) expect(logged).not.toContain(secret);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("isolation", () => {
  it.each([
    { GD_ACCOUNT_ORIGIN: undefined }, { GD_ACCOUNT_URL: undefined }, { GD_ACCOUNT_ANON_KEY: undefined },
    { GD_ACCOUNT_SERVICE_KEY: undefined }, { GD_ACCOUNT_URL: "https://shared.example.test" }, { VERCEL: "1" },
    { VERCEL_ENV: "production" },
  ])("is off, and calls nothing, with %o", async env => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    expect(await get({ session: open(ana), guest: GUEST })).toMatchObject({ status: 200, body: UNAVAILABLE, cookies: [] });
    expect(await post(signIn)).toMatchObject({ status: 503, body: { error: "Accounts are not available here." }, cookies: [] });
    expect(calls).toEqual([]);
    expect(accountData).not.toHaveBeenCalled();
  });

  it.each<Record<string, string | null>>([
    { host: "goaldiggers.example" }, { host: "localhost:3000" }, { host: "127.0.0.1:3199" }, { host: null },
    { "x-forwarded-host": "goaldiggers.example" },
  ])("is off for a request addressed with %o", async headers => {
    expect((await get({ headers })).body).toEqual(UNAVAILABLE);
    expect((await post(signIn, { headers })).status).toBe(503);
    expect(calls).toEqual([]);
  });

  it("marks every reply private", async () => {
    const replies = [await get(), await post(signIn), await post({ action: "nope" }), await post(signIn, { headers: { origin: null } })];
    for (const { headers } of replies) {
      expect(headers.get("cache-control")).toBe("private, no-store");
      expect(headers.get("cross-origin-resource-policy")).toBe("same-origin");
      expect(headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  it("keeps simultaneous sign-ins apart", async () => {
    const [a, b] = await Promise.all([post(signIn), post({ ...signIn, email: bo.email, password: bo.password })]);
    expect([a.body.email, b.body.email]).toEqual([ana.email, bo.email]);
    expect(accountData.mock.calls.map(([, userId]) => userId).sort()).toEqual([ana.id, bo.id]);
    expect(a.cookies[0]).not.toBe(b.cookies[0]);
  });
});

describe("request checks", () => {
  it.each<Record<string, string | null>>([
    { origin: null }, { origin: "null" }, { origin: "http://localhost:3000" }, { origin: "https://localhost:3199" },
    { origin: "http://localhost:3199.evil.example" }, { "x-gd-account": null }, { "x-gd-account": "0" },
    { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "cross-site" },
  ])("refuses a mutation sent with %o", async headers => {
    const token = open(ana);
    for (const action of [signIn, save, { action: "signout" }, { action: "delete", password: ana.password, confirm: true }]) {
      expect(await post(action, { session: token, guest: GUEST, headers })).toMatchObject({ status: 403, cookies: [] });
    }
    expect(calls).toEqual([]);
    expect(accountData).not.toHaveBeenCalled();
  });

  it("refuses a form post and a body that isn't JSON", async () => {
    expect((await post(signIn, { headers: { "content-type": "text/plain" } })).status).toBe(415);
    expect((await post(signIn, { body: "{" })).status).toBe(400);
    expect((await post(signIn, { body: "null" })).status).toBe(400);
  });

  it("stops reading an oversized body, whatever length it declares", async () => {
    expect((await post(signIn, { headers: { "content-length": "40000" } })).status).toBe(413);
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(8192));
        if (++pulled === 20) controller.close(); // finite, so a missing limit fails here and doesn't hang
      },
    });
    expect((await post(signIn, { body, headers: { "content-length": "10" } })).status).toBe(413);
    expect(pulled).toBeLessThan(10);
    expect(calls).toEqual([]);
  });
});

describe("signup and forgot", () => {
  const signup = { action: "signup", email: " Ana@Example.com " };
  const forgot = { action: "forgot", email: ana.email };

  it.each([[signup, "POST /auth/v1/signup"], [forgot, "POST /auth/v1/recover"]])("gives one answer whatever Auth knows: $action", async (action, path) => {
    const usual = await post(action);
    expect(usual).toMatchObject({ status: 200, body: { ...SIGNED_OUT, message: expect.stringMatching(/^If that address/) }, cookies: [] });
    expect(sent(path)[0].body.email).toBe(ana.email);
    for (const fault of [authError("user_already_exists", 422), authError("over_email_send_rate_limit", 429), authError("unexpected_failure", 500)]) {
      faults[path] = () => fault.clone();
      resetLimits();
      const reply = await post(action);
      expect([reply.status, reply.text, reply.cookies]).toEqual([usual.status, usual.text, usual.cookies]);
    }
    expect(log).toHaveBeenCalledTimes(3);
  });

  it.each([[signup, "POST /auth/v1/signup"], [forgot, "POST /auth/v1/recover"]])("reports an outage: $action", async (action, path) => {
    faults[path] = () => { throw new TypeError("fetch failed"); };
    expect((await post(action)).status).toBe(503);
    faults[path] = () => new Response("Bad gateway", { status: 502 });
    expect((await post(action)).status).toBe(503);
    faults[path] = () => authError("over_request_rate_limit", 429);
    expect((await post(action)).status).toBe(429);
  });

  it("registers with a new random password each time, and discloses it to nobody", async () => {
    const replies = [await post(signup), await post({ ...signup, email: "new@example.com" })];
    const passwords = sent("POST /auth/v1/signup").map(call => String(call.body.password));
    for (const password of passwords) {
      expect(Buffer.from(password, "base64url")).toHaveLength(32);
      expect(JSON.stringify([replies.map(({ text, cookies }) => [text, cookies]), log.mock.calls])).not.toContain(password);
    }
    expect(new Set(passwords).size).toBe(2);
  });

  it("takes no password from the caller", async () => {
    expect((await post({ ...signup, password: "known-to-someone" })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("doesn't promise a code if Auth refuses the random password", async () => {
    faults["POST /auth/v1/signup"] = () => authError("weak_password", 422);
    expect((await post(signup)).status).toBe(503);
  });
});

describe("signing in", () => {
  it("sets a transient, script-proof cookie and returns no token", async () => {
    const { body, cookies, text } = await post(signIn);
    expect(body).toEqual({ available: true, email: ana.email, guest: false, profile: PROFILE, message: "You're signed in." });
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(new RegExp(`^${SESSION_COOKIE}=[\\w.-]+; Path=/; Secure; HttpOnly; SameSite=strict$`, "i"));
    expect(text + cookies).not.toContain("refresh-secret");
    expect(text).not.toContain(".signed");
    expect(text).not.toContain(ana.id);
  });

  it("answers the same for a wrong password and an unknown address", async () => {
    const wrong = await post({ ...signIn, password: "wrong" });
    const unknown = await post({ ...signIn, email: "nobody@example.com" });
    expect(wrong).toMatchObject({ status: 401, cookies: [] });
    expect([unknown.status, unknown.text]).toEqual([wrong.status, wrong.text]);
  });

  it("needs a confirmed email", async () => {
    users[0].confirmed = false;
    expect(await post(signIn)).toMatchObject({ status: 403, cookies: [], body: { error: expect.stringContaining("Confirm your email") } });
  });

  it("never links a guest session by itself", async () => {
    accountData.mockResolvedValue({ guest: true, profile: PROFILE });
    const { body, cookies } = await post(signIn, { guest: GUEST });
    expect(body.guest).toBe(true);
    expect(cookies.join()).not.toContain(GUEST_COOKIE);
    expect(accountData.mock.calls).toEqual([[expect.anything(), ana.id, hashGuest(GUEST)]]);
  });

  it("ends the session it replaces", async () => {
    const old = open(bo);
    const { body } = await post(signIn, { session: old });
    expect(body.email).toBe(ana.email);
    expect([...sessions.values()]).toEqual([ana.id]);
  });

  it.each(["GET /auth/v1/user", "POST /rest/v1/rpc/gd_session"])("leaves nobody signed in when the new session can't be confirmed: %s", async path => {
    faults[path] = () => json({ message: "down" }, 500);
    expect(await post(signIn)).toMatchObject({ status: 503, cookies: [] });
    expect(sessions.size).toBe(0);
    expect(accountData).not.toHaveBeenCalled();
  });
});

describe("a verified account whose record can't be loaded", () => {
  const BARE = { available: true, email: ana.email, guest: false, profile: null };
  beforeEach(() => {
    // The session is fine. Reading the private record isn't, and neither is anything that would change it.
    accountData.mockImplementation(async (_db, userId) => {
      if (userId) throw new AccountError("Private history is unavailable right now. Try again.", 503);
      return { guest: false, profile: null };
    });
  });

  it("is still signed in, without a record or any claim about a guest session", async () => {
    const entered = await post(signIn, { guest: GUEST });
    expect(entered).toMatchObject({ status: 200, body: BARE });
    const session = entered.cookies[0].split(/[=;]/)[1];
    expect(await get({ session, guest: GUEST })).toMatchObject({ status: 200, body: BARE, cookies: [] });
    expect(log).toHaveBeenCalledWith("account request failed", "read account", expect.objectContaining({ status: 503 }));
  });

  it.each([
    ["damaged", () => new AccountError("Your private record could not be read.", 500)], ["unexpected", () => new Error(`row for ${ana.email}`)],
  ])("can sign out and be deleted when the failure is %s", async (_, failure) => {
    accountData.mockImplementation(async (_db, userId) => {
      if (userId) throw failure();
      return { guest: false, profile: null };
    });
    expect(await post({ action: "signout" }, { session: open(ana) })).toMatchObject({ body: { ...SIGNED_OUT, message: "You're signed out." } });

    const session = open(ana), shown = await get({ session });
    expect(shown.body).toEqual(BARE);
    const remove = { action: "delete", password: ana.password, confirm: true };
    expect(await post(remove, { session, headers: { "x-gd-context": contextIn(shown) } })).toMatchObject({ status: 200, cookies: [cleared(SESSION_COOKIE)] });
    expect(users.map(user => user.id)).toEqual([bo.id]);
  });

  it("never turns a failed change or page into a success", async () => {
    const session = open(ana);
    for (const action of [save, { action: "claim", confirm: true }, { action: "history", offset: 20 },
      { action: "equip", world: "depot", name: "Pip", look: { paint: "signal", pin: "none" } },
      { action: "exchange", player: "3f2504e0-4f89-41d3-9a0c-0305e82c3301" }]) {
      expect(await post(action, { session, guest: GUEST })).toMatchObject({
        status: 503, body: { error: "Private history is unavailable right now. Try again." }, cookies: [],
      });
    }
  });
});

describe("context", () => {
  const bound = [
    save, { action: "claim", confirm: true }, { action: "history", offset: 20 }, { action: "delete", password: ana.password, confirm: true },
    { action: "equip", world: "depot", name: "Pip", look: { paint: "signal", pin: "none" } },
    { action: "exchange", player: "3f2504e0-4f89-41d3-9a0c-0305e82c3301" },
  ];

  it("names the exact pair of cookies, without giving either away", async () => {
    const session = open(ana);
    const pairs: Options[] = [{}, { guest: GUEST }, { guest: NEW_GUEST }, { session }, { session, guest: GUEST }, { session: open(ana) }, { session: open(bo) }];
    const contexts = await Promise.all(pairs.map(async pair => contextIn(await get(pair))));
    expect(contexts).toEqual(pairs.map(contextFor));
    expect(new Set(contexts).size).toBe(pairs.length);
    for (const context of contexts) expect(context).toMatch(/^[\w-]{43}$/);
    const reply = await get({ session, guest: GUEST });
    for (const secret of [session, GUEST, hashGuest(GUEST), contextIn(reply)!]) expect(reply.text).not.toContain(secret);
    expect(contextIn(reply)).not.toContain(hashGuest(GUEST));
  });

  it("comes only with an available answer", async () => {
    expect(contextIn(await post({ ...signIn, password: "wrong" }))).toBeNull();
    expect(contextIn(await post({ action: "nope" }))).toBeNull();
    faults["GET /auth/v1/health"] = () => { throw new TypeError("fetch failed"); };
    expect(contextIn(await get())).toBeNull();
    vi.stubEnv("GD_ACCOUNT_URL", undefined);
    expect(contextIn(await get())).toBeNull();
  });

  it.each(bound)("refuses $action when the cookies changed after the page was drawn, or it doesn't say", async action => {
    const session = open(ana), shown = { session, guest: GUEST };
    const context = contextIn(await get(shown));
    calls.length = 0;
    accountData.mockClear();
    const before = structuredClone(users);
    const swaps: [string, Options, string | null][] = [
      ["another account", { session: open(bo), guest: GUEST }, context], ["the same player's new login", { session: open(ana), guest: GUEST }, context],
      ["another guest session", { session, guest: NEW_GUEST }, context], ["no guest session", { session }, context],
      ["signed out", { guest: GUEST }, context], ["neither", {}, context],
      ["no header", shown, null], ["an empty one", shown, ""], ["a made-up one", shown, "x".repeat(43)],
    ];
    for (const [why, cookies, sentContext] of swaps) {
      expect(await post(action, { ...cookies, headers: { "x-gd-context": sentContext } }), why).toMatchObject({
        status: 409, body: { error: expect.stringContaining("nothing was done") }, cookies: [],
      });
    }
    expect(calls).toEqual([]);
    expect(accountData).not.toHaveBeenCalled();
    expect(users).toEqual(before);

    // The same request from a page that is up to date isn't refused for its context.
    expect((await post(action, { ...shown, headers: { "x-gd-context": context } })).status).toBe(200);
  });

  it("isn't asked of actions that don't depend on who is signed in", async () => {
    for (const action of [
      { action: "signup", email: "new@example.com" }, { action: "forgot", email: ana.email }, signIn, { action: "signout" },
      { action: "reset", email: ana.email, code: "222222", password: "a-new-password" },
    ]) {
      for (const context of [null, "stale"]) {
        sessions.clear();
        users[0].password = ana.password;
        expect((await post(action, { session: open(bo), headers: { "x-gd-context": context } })).status, action.action).toBe(200);
      }
    }
    users[0].confirmed = false;
    const verify = { action: "verify", email: ana.email, code: "111111", password: "chosen-by-ana" };
    expect((await post(verify, { headers: { "x-gd-context": null } })).status).toBe(200);
  });

  it("follows the cookies through every change, so the next request needs no read in between", async () => {
    const jar: { session?: string; guest?: string } = {};
    let context = contextIn(await get());
    async function step(action: object, data?: object) {
      if (data) accountData.mockResolvedValueOnce({ guest: false, profile: null, ...data });
      const reply = await post(action, { ...jar, headers: { "x-gd-context": context } });
      expect(reply.status, JSON.stringify(action)).toBe(200);
      for (const cookie of reply.cookies) {
        const [name, value] = cookie.split(/[=;]/);
        const key = name === SESSION_COOKIE ? "session" : "guest";
        if (value) jar[key] = value;
        else delete jar[key];
      }
      const previous = context;
      context = contextIn(reply);
      expect(context).toBe(contextFor(jar));
      expect(context).toBe(contextIn(await get({ ...jar })));
      return previous;
    }
    const first = await step(save, { guest: true, guestToken: NEW_GUEST });
    expect(jar).toEqual({ guest: NEW_GUEST });
    expect((await post(save, { ...jar, headers: { "x-gd-context": first } })).status).toBe(409);
    await step(save, { guest: true });
    await step(signIn);
    await step({ action: "claim", confirm: true }, { clearGuest: true });
    expect(jar.guest).toBeUndefined();
    await step({ action: "history", offset: 0 });
    await step({ action: "signout" });
    expect(jar).toEqual({});
    await step(signIn);
    await step({ action: "delete", password: ana.password, confirm: true });
    expect(jar).toEqual({});
  });
});

describe("verify", () => {
  const verify = { action: "verify", email: ana.email, code: "111111", password: "chosen-by-ana" };
  const UNFINISHED = { status: 409, body: { error: expect.stringContaining("Reset your password") }, cookies: [] };
  const tokenIn = (cookies: string[]) => cookies[0].split(/[=;]/)[1];
  beforeEach(() => { users[0].confirmed = false; });

  it("sets the chosen password and signs in", async () => {
    users.shift();
    await post({ action: "signup", email: ana.email });
    calls.length = 0;
    const { body, cookies, text } = await post(verify);
    expect(body).toMatchObject({ available: true, email: ana.email, message: "Email confirmed. You're signed in." });
    expect(cookies).toEqual([expect.stringContaining(`${SESSION_COOKIE}=`)]);
    expect(text).not.toContain(verify.password);
    expect(paths().slice(0, 3)).toEqual(["POST /auth/v1/verify", "PUT /auth/v1/user", "POST /auth/v1/logout?scope=others"]);
    expect((await get({ session: tokenIn(cookies) })).body.email).toBe(ana.email);
    expect((await post({ ...signIn, password: verify.password })).status).toBe(200);
  });

  it("shuts out whoever registered the address first with a password they know", async () => {
    // Auth keeps that first password through the owner's own signup, and a session could be open before this one finishes.
    await post({ action: "signup", email: ana.email });
    expect(users[0].password).toBe(ana.password);
    const theirs = open(ana);
    open(bo);
    const { cookies } = await post(verify);
    expect([...sessions.values()].sort()).toEqual([ana.id, bo.id]);
    expect((await get({ session: theirs })).body).toEqual(SIGNED_OUT);
    expect((await post(signIn)).status).toBe(401);
    expect((await get({ session: tokenIn(cookies) })).body.email).toBe(ana.email);
  });

  it("refuses a wrong code, an unknown address, and a reset code used to sign in", async () => {
    const replies = [
      await post({ ...verify, code: "999999" }), await post({ ...verify, email: "nobody@example.com" }),
      await post({ ...verify, code: "222222" }),
    ];
    for (const reply of replies) expect(reply).toMatchObject({ status: 400, cookies: [], text: replies[0].text });
    expect(sessions.size).toBe(0);
    expect(users[0]).toMatchObject({ password: ana.password, confirmed: false });
  });

  it("checks the password before it spends the code", async () => {
    expect((await post({ ...verify, password: "nine-char" })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it.each<[string, string, () => Response]>([
    ["PUT /auth/v1/user", "an error", () => authError("unexpected_failure", 500)],
    ["PUT /auth/v1/user", "a weak password", () => authError("weak_password", 422)],
    ["PUT /auth/v1/user", "a rate limit", () => authError("over_request_rate_limit", 429)],
    ["PUT /auth/v1/user", "a lost connection", () => { throw new TypeError("fetch failed"); }],
    ["POST /auth/v1/logout?scope=others", "an error", () => authError("unexpected_failure", 500)],
    ["POST /auth/v1/logout?scope=others", "its own session gone", () => authError("session_not_found", 403)],
  ])("signs nobody in and points to a reset when %s meets %s", async (path, _reason, fault) => {
    open(ana);
    faults[path] = fault;
    expect(await post(verify)).toMatchObject(UNFINISHED);
    expect(users[0].confirmed).toBe(true);
    expect(sessions.size).toBe(0);
    expect(accountData).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();

    // The advice works.
    faults = {};
    expect(await post({ action: "reset", email: ana.email, code: "222222", password: "chosen-again" }))
      .toMatchObject({ status: 200, body: SIGNED_OUT });
    expect((await post({ ...signIn, password: "chosen-again" })).body.email).toBe(ana.email);
  });

  it("still points to a reset when the clean-up fails too", async () => {
    faults["PUT /auth/v1/user"] = faults["POST /auth/v1/logout?scope=global"] = () => authError("unexpected_failure", 500);
    expect(await post(verify)).toMatchObject(UNFINISHED);
  });

  it("tells someone whose confirmation reply was lost how to get in", async () => {
    await post(verify);
    codes = {};
    expect(await post(verify)).toMatchObject({ status: 400, body: { error: expect.stringContaining("sign in or reset your password") } });
  });
});

describe("session checks", () => {
  const liveSession = () => {
    const id = crypto.randomUUID();
    sessions.set(id, ana.id);
    return id;
  };
  it.each<[string, () => string]>([
    ["a tampered signature", () => open(ana).replace(".signed", ".forged")],
    ["a revoked session", () => { const token = open(ana); sessions.clear(); return token; }],
    ["no session_id", () => jwt({ sub: ana.id })],
    ["a session_id only in user metadata", () => jwt({ sub: ana.id, user_metadata: { session_id: liveSession() } })],
    ["a session_id that isn't a UUID", () => { sessions.set("x", ana.id); return jwt({ sub: ana.id, session_id: "x" }); }],
    ["another account's session", () => jwt({ sub: bo.id, session_id: liveSession() })],
    ["an unconfirmed email", () => { users[0].confirmed = false; return open(ana); }],
    ["a deleted account", () => { const token = open(ana); users.shift(); return token; }],
    ["something that isn't a token", () => "not-a-token"],
    ["an oversized token", () => jwt({ sub: ana.id, session_id: liveSession(), pad: "x".repeat(4000) })],
  ])("treats %s as signed out", async (_name, make) => {
    const token = make();
    accountData.mockResolvedValue({ guest: false, profile: PROFILE });
    expect(await get({ session: token })).toMatchObject({ status: 200, body: SIGNED_OUT });
    expect(accountData.mock.calls.map(([, userId]) => userId)).toEqual([null]);

    // A shift meant for the account must not quietly become a guest's.
    accountData.mockClear();
    expect(await post(save, { session: token })).toMatchObject({ status: 401, cookies: [cleared(SESSION_COOKIE)] });
    expect(accountData).not.toHaveBeenCalled();
  });

  it("refuses an account other than the one the token names", async () => {
    faults["GET /auth/v1/user"] = () => json(userJson(users[1]));
    faults["POST /rest/v1/rpc/gd_session"] = () => json(true);
    expect((await get({ session: open(ana) })).body).toEqual(SIGNED_OUT);
    expect(accountData.mock.calls.map(([, userId]) => userId)).toEqual([null]);
  });

  it("passes the verified account to the data layer, with the service client", async () => {
    expect((await get({ session: open(ana), guest: GUEST })).body).toMatchObject({ email: ana.email, profile: PROFILE });
    expect(accountData).toHaveBeenCalledWith(expect.objectContaining({ supabaseKey: SERVICE }), ana.id, hashGuest(GUEST));
    expect(sent("POST /rest/v1/rpc/gd_session")[0].body.p_user).toBe(ana.id);
  });

  it.each(["GET /auth/v1/user", "POST /rest/v1/rpc/gd_session"])("doesn't mistake an outage for a sign-out: %s", async path => {
    const token = open(ana);
    faults[path] = () => json({ message: "down" }, 500);
    expect(await get({ session: token })).toMatchObject({ status: 200, body: UNAVAILABLE, cookies: [] });
    expect(await post(save, { session: token })).toMatchObject({ status: 503, cookies: [] });
    expect(accountData).not.toHaveBeenCalled();
  });

  it("says when the local service is down, signed out or in", async () => {
    const token = open(ana);
    expect((await get()).body).toEqual(SIGNED_OUT);
    accountData.mockRejectedValueOnce(new AccountError("down", 503));
    expect((await get({ guest: GUEST })).body).toEqual(UNAVAILABLE);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    expect((await get()).body).toEqual(UNAVAILABLE);
    expect((await get({ session: token })).body).toEqual(UNAVAILABLE);
  });

  it("changes no cookie on a read", async () => {
    accountData.mockResolvedValue({ guest: false, profile: null, clearGuest: true, guestToken: NEW_GUEST });
    const { cookies, text } = await get({ session: "not-a-token", guest: GUEST });
    expect(cookies).toEqual([]);
    expect(text).not.toContain(NEW_GUEST);
  });
});

describe("reset", () => {
  const reset = { action: "reset", email: ana.email, code: "222222", password: "a-new-password" };

  it("changes the password, ends every session and stays signed out", async () => {
    const here = open(ana);
    open(ana); // another device
    open(bo);
    const { body, cookies } = await post(reset, { session: here });
    expect(body).toEqual({ ...SIGNED_OUT, message: "Password changed. Sign in with your new password." });
    expect(cookies).toEqual([cleared(SESSION_COOKIE)]);
    expect(users[0].password).toBe("a-new-password");
    expect([...sessions.values()]).toEqual([bo.id]);
    expect(paths().slice(0, 3)).toEqual(["POST /auth/v1/verify", "PUT /auth/v1/user", "POST /auth/v1/logout?scope=global"]);
  });

  it("doesn't accept a signup code", async () => {
    expect(await post({ ...reset, code: "111111" })).toMatchObject({ status: 400, cookies: [] });
    expect(users[0].password).toBe(ana.password);
  });

  it("ends only the recovery session when the new password is refused", async () => {
    open(ana);
    expect(await post({ ...reset, password: ana.password })).toMatchObject({
      status: 400, body: { error: expect.stringContaining("new code") }, cookies: [],
    });
    expect(sessions.size).toBe(1);
  });

  it("says so when other sessions may have survived", async () => {
    faults["POST /auth/v1/logout?scope=global"] = () => authError("unexpected_failure", 500);
    expect(await post(reset)).toMatchObject({ status: 503, body: { error: expect.stringContaining("may still be signed in") } });
  });
});

describe("delete", () => {
  const remove = { action: "delete", password: ana.password, confirm: true };

  it("checks the password, signs out everywhere, then deletes", async () => {
    const here = open(ana);
    open(ana);
    open(bo);
    const { body, cookies } = await post(remove, { session: here });
    expect(body).toMatchObject({ ...SIGNED_OUT, message: expect.stringContaining("deleted") });
    expect(cookies).toEqual([cleared(SESSION_COOKIE)]);
    expect(users.map(user => user.id)).toEqual([bo.id]);
    expect([...sessions.values()]).toEqual([bo.id]);
    expect(paths().slice(2)).toEqual([
      "POST /auth/v1/token?grant_type=password", "POST /auth/v1/logout?scope=global",
      `GET /auth/v1/admin/users/${ana.id}`, `DELETE /auth/v1/admin/users/${ana.id}`,
    ]);
    expect((await get({ session: here })).body).toEqual(SIGNED_OUT);
  });

  it("needs a session, the right password and a confirmation", async () => {
    const here = open(ana);
    expect((await post(remove)).status).toBe(401);
    expect(await post({ ...remove, password: "wrong" }, { session: here })).toMatchObject({ status: 403, cookies: [] });
    expect((await post({ ...remove, confirm: false }, { session: here })).status).toBe(400);
    expect((await post({ ...remove, password: bo.password, email: bo.email }, { session: here })).status).toBe(400);
    expect(users).toHaveLength(2);
    expect(sessions.size).toBe(1);
  });

  it("deletes nothing if the sign-out fails", async () => {
    faults["POST /auth/v1/logout?scope=global"] = () => authError("unexpected_failure", 500);
    expect((await post(remove, { session: open(ana) })).status).toBe(503);
    expect(sent("DELETE")).toEqual([]);
  });

  it("drops the dead session if the deletion fails", async () => {
    faults[`DELETE /auth/v1/admin/users/${ana.id}`] = () => authError("unexpected_failure", 500);
    expect(await post(remove, { session: open(ana) })).toMatchObject({
      status: 503, body: { error: expect.stringContaining("couldn't confirm") }, cookies: [cleared(SESSION_COOKIE)],
    });
    expect(sessions.size).toBe(0);
  });

  it("shares its password limit with sign-in", async () => {
    const here = open(ana);
    for (let i = 0; i < 10; i++) await post({ ...signIn, password: "wrong" });
    expect(await post(remove, { session: here })).toMatchObject({ status: 429 });
    expect(users).toHaveLength(2);
  });
});

describe("signout", () => {
  it("ends this session only", async () => {
    const here = open(ana);
    open(ana);
    expect(await post({ action: "signout" }, { session: here })).toMatchObject({ body: SIGNED_OUT, cookies: [cleared(SESSION_COOKIE)] });
    expect(sessions.size).toBe(1);
  });

  const UNCONFIRMED = expect.stringContaining("didn't confirm that it ended the session");

  it("always clears this browser, even with the service down, and says what it couldn't confirm", async () => {
    const here = open(ana);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    accountData.mockRejectedValue(new AccountError("down", 503));
    expect(await post({ action: "signout" }, { session: here })).toMatchObject({
      status: 200, body: { email: null, profile: null, message: UNCONFIRMED }, cookies: [cleared(SESSION_COOKIE)],
    });
  });

  it("warns when Auth answers but doesn't end the session", async () => {
    for (const fault of [authError("unexpected_failure", 500), authError("over_request_rate_limit", 429), json({ message: "Invalid API key" }, 401)]) {
      faults["POST /auth/v1/logout?scope=local"] = () => fault;
      expect(await post({ action: "signout" }, { session: open(ana) })).toMatchObject({
        status: 200, body: { ...SIGNED_OUT, message: UNCONFIRMED }, cookies: [cleared(SESSION_COOKIE)],
      });
    }
  });

  it("doesn't warn when there was nothing left to end", async () => {
    const quiet = { status: 200, body: { ...SIGNED_OUT, message: "You're signed out." }, cookies: [cleared(SESSION_COOKIE)] };
    expect(await post({ action: "signout" })).toMatchObject(quiet);
    for (const code of ["session_not_found", "bad_jwt", "user_not_found"]) { // revoked, expired, deleted
      faults["POST /auth/v1/logout?scope=local"] = () => authError(code, 403);
      expect(await post({ action: "signout" }, { session: open(ana) })).toMatchObject(quiet);
    }
    expect(log).not.toHaveBeenCalled();
  });
});

describe("private data", () => {
  it("puts a new guest token in its cookie and nowhere else", async () => {
    accountData.mockResolvedValue({ guest: true, profile: null, guestToken: NEW_GUEST, message: "Shift saved privately." });
    const { body, cookies, text } = await post(save);
    expect(body).toEqual({ ...SIGNED_OUT, guest: true, message: "Shift saved privately." });
    expect(text).not.toContain(NEW_GUEST);
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(new RegExp(`^${GUEST_COOKIE}=${NEW_GUEST}; Path=/; .*Max-Age=2592000; Secure; HttpOnly; SameSite=strict$`, "i"));
    expect(accountData).toHaveBeenCalledWith(expect.anything(), null, null, save, undefined);
  });

  it("removes the guest cookie after a claim, and keeps it if the claim fails", async () => {
    const claim = { action: "claim", confirm: true }, options = { session: open(ana), guest: GUEST };
    accountData.mockRejectedValueOnce(new AccountError("That guest session is already linked to another account.", 409));
    expect(await post(claim, options)).toMatchObject({ status: 409, cookies: [] });
    accountData.mockResolvedValueOnce({ guest: false, profile: PROFILE, clearGuest: true });
    expect((await post(claim, options)).cookies).toEqual([cleared(GUEST_COOKIE)]);
    expect(accountData).toHaveBeenLastCalledWith(expect.anything(), ana.id, hashGuest(GUEST), claim, undefined);
  });

  it("ignores a malformed guest cookie", async () => {
    await get({ guest: "short" });
    expect(accountData).toHaveBeenCalledWith(expect.anything(), null, null);
  });

  it("hides the details of an unexpected failure", async () => {
    accountData.mockRejectedValue(new Error(`row for ${ana.email}`));
    const { status, body } = await post(save);
    expect([status, body]).toEqual([500, { error: "Something went wrong with that account request. Try again." }]);
    expect(log).toHaveBeenCalled();
  });
});

describe("exchange", () => {
  const player = "3f2504e0-4f89-41d3-9a0c-0305e82c3301", exchange = { action: "exchange", player };
  const derive = (key: string) => createHmac("sha256", key).update("gd-legacy-exchange-v1\0" + player).digest("base64url");

  it("derives one token for each login and player, from the verified session only", async () => {
    const here = open(ana), elsewhere = open(ana);
    const other = { action: "exchange", player: player.replace("3f", "4f") };
    for (const [action, session] of [[exchange, here], [exchange, here], [exchange, elsewhere], [other, here]] as const) await post(action, { session });
    const tokens = accountData.mock.calls.map(call => call[4]);
    expect(tokens.slice(0, 3)).toEqual([derive(here), derive(here), derive(elsewhere)]);
    expect(new Set(tokens).size).toBe(3);

    accountData.mockClear();
    await post(exchange);
    expect(accountData).toHaveBeenCalledWith(expect.anything(), null, null, exchange, undefined);
    accountData.mockClear();
    expect((await post(exchange, { session: here.replace(".signed", ".forged") })).status).toBe(401);
    expect(accountData).not.toHaveBeenCalled();
  });

  it("recovers from a lost reply, through the real data layer", async () => {
    const real = await vi.importActual<typeof import("../../../lib/account/data")>("../../../lib/account/data");
    accountData.mockImplementation(real.accountData);
    const rpc = "POST /rest/v1/rpc/";
    let stored: Record<string, unknown> | undefined;
    faults = {
      [`${rpc}gd_history`]: () => json([]), [`${rpc}gd_looks`]: () => json({}),
      [`${rpc}gd_guest`]: () => json(calls.at(-1)!.body.p_guest === stored?.p_guest),
      // The SQL contract: the same pair again is fine, any other guest for this player is not.
      [`${rpc}gd_exchange`]: () => {
        stored ??= calls.at(-1)!.body;
        return calls.at(-1)!.body.p_guest === stored.p_guest ? json(true) : json({ code: "PT409", message: "Already exchanged" }, 409);
      },
    };
    expect((await post(exchange)).status).toBe(401);
    expect(sent(rpc)).toEqual([]);

    const session = open(ana);
    const lost = await post(exchange, { session }), retried = await post(exchange, { session });
    expect([retried.status, retried.text, retried.cookies]).toEqual([200, lost.text, lost.cookies]);
    expect(retried.cookies[0]).toContain(`${GUEST_COOKIE}=${derive(session)};`);
    for (const secret of [session, derive(session), player]) {
      expect(retried.text).not.toContain(secret);
      expect(JSON.stringify(sent(rpc).map(call => call.body))).not.toContain(secret);
      expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
    }

    expect((await post(exchange, { session: open(ana) })).status).toBe(409); // another login can't take it over
    // Once the cookie has arrived, it is never overwritten.
    expect(await post(exchange, { session, guest: derive(session) })).toMatchObject({ status: 409, cookies: [] });
  });
});

describe("limits", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("bounds private writes together, before the data layer, for fresh guests too", async () => {
    for (let i = 0; i < 60; i++) expect((await post(save)).status).toBe(200);
    const refused = await post(save, { guest: GUEST });
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("600");
    expect(accountData).toHaveBeenCalledTimes(60);
    expect((await post({ action: "signout" })).status).toBe(200);
  });

  it("bounds guesses at one address's code, then lets go", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const guess = (email: string) => post({ action: "verify", email, code: "999999", password: "long-enough-1" });
    for (let i = 0; i < 10; i++) expect((await guess(ana.email)).status).toBe(400);
    expect((await guess(ana.email.toUpperCase())).status).toBe(429);
    expect((await post({ action: "reset", email: ana.email, code: "222222", password: "a-new-password" })).status).toBe(429);
    expect((await guess(bo.email)).status).toBe(400);
    vi.setSystemTime(Date.now() + 600_001);
    expect((await guess(ana.email)).status).toBe(400);
  });
});
