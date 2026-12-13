import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY } from "../../lib/garage/model";
import { AccountError, type AccountAction, type AccountState, type HistoryItem } from "../../lib/account/types";
import { DEPOT, contestFor } from "../../lib/worlds/catalog";
import type { accountRequest } from "./client";
import { BLANK, createSession } from "./session";

const ME = "crew@example.com", OTHER = "rival@example.com", PASSWORD = "correct horse battery";
const OUT: AccountState = { available: true, email: null, guest: false, profile: null };
const item = (score: number): HistoryItem => ({
  contest: contestFor(DEPOT, "2026-12-11"), score, ranked: false, firstFiled: false, cases: [], savedAt: "2026-12-11T18:00:00Z",
});
const signedIn = (email = ME, total = 45, first = 0): AccountState => ({
  available: true, email, guest: false, profile: { progress: EMPTY, total, history: [item(first)] },
});

const request = vi.fn<typeof accountRequest>();
let change: (elsewhere: boolean) => void;
const unwatch = vi.fn();
let page: EventTarget & { visibilityState: string };
const settled = () => new Promise<void>(resolve => setTimeout(resolve));

function open() {
  const session = createSession(request, notify => {
    change = notify;
    return unwatch;
  });
  return { session, view: session.getView, leave: session.attach() };
}

async function opened(state: AccountState) {
  request.mockResolvedValueOnce(state);
  const page = open();
  await settled();
  expect(page.view().account).toEqual(state);
  request.mockClear();
  return page;
}

const comeBack = () => document.dispatchEvent(new Event("visibilitychange"));
const persisted = () => Object.assign(new Event("pageshow"), { persisted: true });

beforeEach(() => {
  request.mockReset().mockRejectedValue(new Error("unexpected request"));
  unwatch.mockClear();
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const locks = { request: async (_name: string, run: () => unknown) => run() };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { navigator: { locks } }));
  vi.stubGlobal("document", page);
});
afterEach(() => vi.unstubAllGlobals());

describe("signing in and out", () => {
  it("walks from sign-up to a confirmed account, remembering the address and never the secrets", async () => {
    const { session, view } = await opened(OUT);
    session.go("signup");
    request.mockResolvedValueOnce({ ...OUT, message: "A six-digit code is on its way." });
    await session.send({ action: "signup", email: ME });
    expect(view()).toMatchObject({ step: "verify", email: ME, notice: "A six-digit code is on its way.", busy: null });
    request.mockResolvedValueOnce(signedIn());
    await session.send({ action: "verify", email: ME, code: "123456", password: PASSWORD });
    expect(view()).toMatchObject({ account: signedIn(), step: "signin", email: "", error: null });
    expect(view().notice).toContain("signed in");
    for (const secret of [PASSWORD, "123456"]) expect(JSON.stringify(view())).not.toContain(secret);
  });

  it("stays on the code after a wrong one, and forgets the password that came with it", async () => {
    const { session, view } = await opened(OUT);
    session.go("verify", ME);
    request.mockRejectedValueOnce(new AccountError("That code is wrong or has expired.", 400));
    await session.send({ action: "verify", email: ME, code: "654321", password: PASSWORD });
    expect(view()).toMatchObject({ step: "verify", email: ME, error: { action: "verify" } });
    session.go("signup");
    request.mockResolvedValueOnce(OUT);
    await session.send({ action: "signup", email: ME });
    expect(view()).toMatchObject({ step: "verify", email: ME, error: null });
    expect(view().notice, "doesn't say whether the address is taken").toMatch(/^If that address can be used/);
    for (const secret of [PASSWORD, "654321"]) expect(JSON.stringify(view())).not.toContain(secret);
  });

  it("moves to recovery when the address was confirmed but its password wasn't set", async () => {
    const { session, view } = await opened(OUT);
    session.go("verify");
    request.mockRejectedValueOnce(new AccountError("Email confirmed. Reset your password to sign in.", 409));
    await session.send({ action: "verify", email: ME, code: "123456", password: PASSWORD });
    expect(view()).toMatchObject({
      account: OUT, step: "forgot", email: ME, error: null, busy: null, notice: "Email confirmed. Reset your password to sign in.",
    });
    expect(JSON.stringify(view())).not.toContain(PASSWORD);
  });

  it("walks through recovery and then asks for a sign-in", async () => {
    const { session, view } = await opened(OUT);
    session.go("forgot");
    request.mockResolvedValueOnce(OUT);
    await session.send({ action: "forgot", email: ME });
    expect(view()).toMatchObject({ step: "reset", email: ME });
    expect(view().notice, "doesn't confirm that the account exists").toMatch(/^If that address has an account/);
    request.mockResolvedValueOnce(OUT);
    await session.send({ action: "reset", email: ME, code: "123456", password: PASSWORD });
    expect(view()).toMatchObject({ step: "signin", email: ME, account: OUT });
  });

  it("keeps the form and address after a refusal, with the message filed under that form", async () => {
    const { session, view } = await opened(OUT);
    session.go("signin", ME);
    request.mockRejectedValueOnce(new AccountError("Wrong email or password.", 401)).mockResolvedValueOnce(OUT);
    await session.send({ action: "signin", email: ME, password: PASSWORD });
    expect(view()).toMatchObject({
      account: OUT, step: "signin", email: ME, notice: null, error: { action: "signin", text: "Wrong email or password." },
    });
    session.go("forgot");
    expect(view().error).toBeNull();
  });

  it("hides the private log before the sign-out request is even answered", async () => {
    const { session, view } = await opened(signedIn());
    const answer = Promise.withResolvers<AccountState>();
    request.mockReturnValueOnce(answer.promise);
    const leaving = session.send({ action: "signout" });
    expect(view()).toMatchObject({ account: null, busy: "signout" });
    answer.resolve(OUT);
    await leaving;
    expect(view()).toMatchObject({ account: OUT, busy: null });
    expect(view().notice).toContain("Signed out");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("finds out what is true when a sign-out fails", async () => {
    const { session, view } = await opened(signedIn());
    request.mockRejectedValueOnce(new AccountError("Try again.", 503)).mockResolvedValueOnce(signedIn());
    await session.send({ action: "signout" });
    expect(view()).toMatchObject({ account: signedIn(), error: { action: "signout", text: "Try again." } });
  });

  it("asks the server when an answer is lost, instead of guessing that nothing happened", async () => {
    const { session, view } = await opened(OUT);
    request.mockRejectedValueOnce(new AccountError("Can’t reach it.", 0)).mockResolvedValueOnce(signedIn());
    await session.send({ action: "signin", email: ME, password: PASSWORD });
    expect(view().account).toEqual(signedIn());
  });

  it("keeps the account on a wrong deletion password, and clears it when the deletion works", async () => {
    const { session, view } = await opened(signedIn());
    request.mockRejectedValueOnce(new AccountError("Wrong password.", 403)).mockResolvedValueOnce(signedIn());
    await session.send({ action: "delete", password: "wrong", confirm: true });
    expect(view()).toMatchObject({ account: signedIn(), error: { action: "delete" }, notice: null });
    request.mockResolvedValueOnce({ ...OUT, message: "Deleted." });
    await session.send({ action: "delete", password: PASSWORD, confirm: true });
    expect(view()).toMatchObject({ account: OUT, notice: "Deleted.", step: "signin", email: "" });
  });

  it("keeps a failed deletion notice visible after reauthentication ended the session", async () => {
    const { session, view } = await opened(signedIn());
    request.mockRejectedValueOnce(new AccountError("Deletion unconfirmed.", 503)).mockResolvedValueOnce(OUT);
    await session.send({ action: "delete", password: PASSWORD, confirm: true });
    expect(view()).toMatchObject({ account: OUT, notice: "Deletion unconfirmed." });
  });

  it("ignores a second press while the first is working", async () => {
    const { session } = await opened(OUT);
    const answer = Promise.withResolvers<AccountState>();
    request.mockReturnValueOnce(answer.promise);
    const first = session.send({ action: "signin", email: ME, password: PASSWORD });
    await session.send({ action: "signin", email: ME, password: PASSWORD });
    expect(request).toHaveBeenCalledTimes(1);
    answer.resolve(signedIn());
    await first;
  });
});

describe("the log", () => {
  it("pages through the same log and keeps the place when the tab is shown again", async () => {
    const { session, view } = await opened(signedIn());
    request.mockResolvedValueOnce(signedIn(ME, 45, 21));
    await session.send({ action: "history", offset: 20 });
    expect(view()).toMatchObject({ offset: 20, notice: null, account: signedIn(ME, 45, 21) });
    request.mockResolvedValueOnce(signedIn(ME, 45, 1));
    comeBack();
    await settled();
    expect(view()).toMatchObject({ offset: 20, account: signedIn(ME, 45, 21) });
    request.mockResolvedValueOnce(signedIn(ME, 46, 1));
    comeBack();
    await settled();
    expect(view(), "a longer log starts again at the top").toMatchObject({ offset: 0, account: signedIn(ME, 46, 1) });
  });

  it("never shows a page that belongs to whoever signed in meanwhile", async () => {
    const { session, view } = await opened(signedIn());
    request.mockResolvedValueOnce(signedIn(OTHER, 99, 21)).mockResolvedValueOnce(signedIn(OTHER, 99));
    await session.send({ action: "history", offset: 20 });
    expect(view()).toMatchObject({ offset: 0, account: signedIn(OTHER, 99) });
  });
});

describe("linking guest shifts", () => {
  it("checks that the account on screen is still signed in, then links once", async () => {
    const waiting = { ...signedIn(), guest: true, context: "mine, with a guest" };
    const { session, view } = await opened(waiting);
    request.mockResolvedValueOnce(waiting).mockResolvedValueOnce({ ...signedIn(), context: "mine" });
    await session.send({ action: "claim", confirm: true });
    expect(request.mock.calls).toEqual([[], [{ action: "claim", confirm: true }, "mine, with a guest"]]);
    expect(view()).toMatchObject({ account: { ...signedIn(), context: "mine" }, busy: null });
  });

  it.each([
    ["another account is signed in now", { ...signedIn(OTHER), context: "theirs" }], ["nobody is signed in now", { ...OUT, context: "nobody's" }],
    ["the guest session is a different one", { ...signedIn(), context: "mine, with another guest" }],
  ])("links nothing when %s", async (_, now) => {
    const { session, view } = await opened({ ...signedIn(), guest: true, context: "mine, with a guest" });
    request.mockResolvedValueOnce({ ...now, guest: true });
    await session.send({ action: "claim", confirm: true });
    expect(request.mock.calls).toEqual([[]]);
    expect(view()).toMatchObject({ account: { ...now, guest: true }, busy: null });
    expect(view().notice).toContain("nothing was linked");
  });
});

describe("acting for the account on screen", () => {
  it("sends the context of what is on screen, and moves on to the one each answer brings", async () => {
    const { session, view } = await opened({ ...signedIn(), context: "c1" });
    const actions: AccountAction[] = [
      { action: "history", offset: 20 }, { action: "exchange", player: "private" }, { action: "delete", password: PASSWORD, confirm: true },
    ];
    for (const [i, action] of actions.entries()) {
      request.mockResolvedValueOnce({ ...signedIn(), context: `c${i + 2}` });
      await session.send(action);
      expect(request.mock.lastCall).toEqual([action, `c${i + 1}`]);
    }
    expect(view().account?.context).toBe("c4");
    window.dispatchEvent(new Event("pagehide"));
    expect(JSON.stringify(view())).not.toContain("c4");
  });

  it.each([["another account", signedIn(OTHER, 99)], ["nobody", OUT]])(
    "drops the log on a refusal, says nothing was done, and then shows %s", async (_, now) => {
      const { session, view } = await opened({ ...signedIn(), context: "c1" });
      const check = Promise.withResolvers<AccountState>();
      request.mockRejectedValueOnce(new AccountError("It has changed, so nothing was done.", 409)).mockReturnValueOnce(check.promise);
      const sending = session.send({ action: "delete", password: PASSWORD, confirm: true });
      await settled();
      expect(view()).toMatchObject({ account: null, busy: null, notice: "It has changed, so nothing was done." });
      expect(JSON.stringify(view())).not.toContain(ME);
      check.resolve(now);
      await sending;
      expect(view()).toMatchObject({ account: now, offset: 0, error: null, notice: "It has changed, so nothing was done." });
    });

  it("doesn't repeat what one player was told to the next", async () => {
    const { session, view } = await opened(signedIn());
    request.mockRejectedValueOnce(new AccountError("That password is not right.", 400));
    await session.send({ action: "delete", password: "wrong", confirm: true });
    expect(view().error).not.toBeNull();
    request.mockResolvedValueOnce(signedIn(OTHER));
    comeBack();
    await settled();
    expect(view()).toMatchObject({ account: signedIn(OTHER), error: null, notice: null });
  });
});

describe("another tab changing the account while something is being sent", () => {
  const actions: AccountAction[] = [
    { action: "history", offset: 20 }, { action: "exchange", player: "private" }, { action: "claim", confirm: true },
    { action: "delete", password: PASSWORD, confirm: true },
  ];
  it.each(actions)("hides the log at once and never shows a late answer: $action", async action => {
    const { session, view } = await opened(signedIn());
    const late = Promise.withResolvers<AccountState>(), check = Promise.withResolvers<AccountState>();
    if (action.action === "claim") request.mockResolvedValueOnce(signedIn());
    request.mockReturnValueOnce(late.promise).mockReturnValueOnce(check.promise);
    const sending = session.send(action);
    await settled();
    change(true);
    expect(view()).toMatchObject({ account: null, offset: 0, busy: null, error: null });
    expect(JSON.stringify(view())).not.toContain(ME);

    late.resolve(signedIn(ME, 45, 21)); // it was for whoever was here, and the check is still out
    await sending;
    await settled();
    expect(view().account).toBeNull();
    check.resolve(signedIn(OTHER, 9));
    await settled();
    expect(view()).toMatchObject({ account: signedIn(OTHER, 9), offset: 0 });
    if (action.action === "history") expect(view().notice).toBeNull();
    else expect(view().notice).toContain("changed in another tab while that was being sent");
  });

  it("ignores a late failure too", async () => {
    const { session, view } = await opened(signedIn());
    const late = Promise.withResolvers<AccountState>();
    request.mockReturnValueOnce(late.promise).mockResolvedValueOnce(signedIn(OTHER));
    const sending = session.send({ action: "delete", password: "wrong", confirm: true });
    change(true);
    await settled();
    late.reject(new AccountError("That password is not right.", 403));
    await sending;
    await settled();
    expect(view()).toMatchObject({ account: signedIn(OTHER), error: null });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("sends nothing that was still waiting for its turn", async () => {
    const turn = Promise.withResolvers<void>();
    const locks = { request: async (_name: string, run: () => unknown) => { await turn.promise; return run(); } };
    Object.assign(window, { navigator: { locks } });
    const { session, view } = await opened({ ...signedIn(), guest: true });
    request.mockResolvedValueOnce(signedIn(OTHER));
    const sending = session.send({ action: "claim", confirm: true });
    change(true);
    turn.resolve();
    await sending;
    await settled();
    expect(request.mock.calls, "only the check").toEqual([[]]);
    expect(view().account).toEqual(signedIn(OTHER));
  });

  it("finishes a sign-in without showing its account until that is checked", async () => {
    const { session, view } = await opened(OUT);
    const late = Promise.withResolvers<AccountState>(), check = Promise.withResolvers<AccountState>();
    request.mockReturnValueOnce(late.promise).mockReturnValueOnce(check.promise);
    const sending = session.send({ action: "signin", email: ME, password: PASSWORD });
    change(true);
    expect(view(), "the form stays for its answer").toMatchObject({ account: OUT, busy: "signin" });
    late.resolve(signedIn());
    await settled();
    expect(view()).toMatchObject({ account: null, notice: null });
    expect(JSON.stringify(view())).not.toContain(ME);
    check.resolve(signedIn(OTHER));
    await sending;
    expect(view()).toMatchObject({ account: signedIn(OTHER), notice: null });
  });

  it("still moves a sign-up on to its code", async () => {
    const { session, view } = await opened(OUT);
    request.mockImplementationOnce(async () => {
      change(true);
      return OUT;
    }).mockResolvedValueOnce({ ...OUT, guest: true });
    await session.send({ action: "signup", email: ME });
    expect(view()).toMatchObject({ step: "verify", email: ME, account: { guest: true } });
    expect(view().notice).toMatch(/^If that address can be used/);
  });
});

describe("other tabs and returning", () => {
  it("drops the log as soon as another tab changes the account, before checking", async () => {
    const { view } = await opened(signedIn());
    const answer = Promise.withResolvers<AccountState>();
    request.mockReturnValueOnce(answer.promise);
    change(true);
    expect(view().account).toBeNull();
    answer.resolve(OUT);
    await settled();
    expect(view().account).toEqual(OUT);
    expect(view().notice).toContain("You’re signed out");
    expect(request.mock.calls, "one read, and reads announce nothing, so tabs can't keep waking each other").toEqual([[]]);
  });

  it("keeps a half-finished form through another tab's change and a failed check", async () => {
    const { session, view } = await opened(OUT);
    session.go("verify", ME);
    const before = view();
    request.mockResolvedValueOnce({ ...OUT, guest: true });
    change(true);
    expect(view()).toBe(before);
    await settled();
    expect(view()).toMatchObject({ step: "verify", email: ME, account: { guest: true } });
    request.mockRejectedValueOnce(new AccountError("Offline.", 0));
    comeBack();
    await settled();
    expect(view()).toMatchObject({ step: "verify", account: { guest: true }, problem: null });
  });

  it("doesn't answer its own change, but does catch up with another tab's afterwards", async () => {
    const { session, view } = await opened(signedIn());
    request.mockImplementationOnce(async () => {
      change(false);
      return signedIn(ME, 45);
    });
    await session.send({ action: "exchange", player: "private" });
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(view())).not.toContain("private\"");
    request.mockImplementationOnce(async () => {
      change(true);
      return signedIn();
    }).mockResolvedValueOnce(OUT);
    await session.send({ action: "history", offset: 20 });
    await settled();
    expect(request).toHaveBeenCalledTimes(3);
    expect(view().account).toEqual(OUT);
  });

  it("hides a log it can no longer check, and recovers when the connection does", async () => {
    const { view } = await opened(signedIn());
    request.mockRejectedValueOnce(new AccountError("Can’t reach it.", 0));
    comeBack();
    await settled();
    expect(view()).toMatchObject({ account: null, problem: "Can’t reach it." });
    request.mockResolvedValueOnce(signedIn());
    window.dispatchEvent(new Event("online"));
    await settled();
    expect(view()).toMatchObject({ account: signedIn(), problem: null });
  });

  it("doesn't call a stopped service a sign-out", async () => {
    const { session, view } = await opened(signedIn());
    const off = { ...OUT, available: false };
    request.mockResolvedValueOnce(off);
    comeBack();
    await settled();
    expect(view()).toMatchObject({ account: off, notice: null });
    request.mockResolvedValueOnce(OUT);
    const checking = session.refresh();
    expect(view().account).toBeNull();
    await checking;
    expect(view().account).toEqual(OUT);
  });

  it("forgets everything private when the page is hidden, and ignores answers that arrive late", async () => {
    const { session, view, leave } = await opened(signedIn());
    const answer = Promise.withResolvers<AccountState>();
    request.mockReturnValueOnce(answer.promise);
    const late = session.send({ action: "history", offset: 20 });
    leave();
    expect(view()).toEqual(BLANK);
    expect(unwatch).toHaveBeenCalledOnce();
    answer.resolve(signedIn());
    await late;
    expect(view()).toEqual(BLANK);
    request.mockClear();
    comeBack();
    window.dispatchEvent(persisted());
    window.dispatchEvent(new Event("online"));
    expect(request).not.toHaveBeenCalled();
    // Next shows the same instance again.
    request.mockResolvedValueOnce(OUT);
    session.attach();
    await settled();
    expect(view()).toMatchObject({ account: OUT, notice: null });
  });

  it("holds its place in the sign-up while the code is fetched from another page", async () => {
    const { session, view, leave } = await opened(OUT);
    session.go("verify", ME);
    leave();
    expect(view()).toEqual({ ...BLANK, step: "verify", email: ME });
  });

  it("empties the page before the browser caches it for the back button, then checks again", async () => {
    const { view } = await opened(signedIn());
    window.dispatchEvent(new Event("pagehide"));
    expect(view()).toEqual(BLANK);
    request.mockResolvedValueOnce(OUT);
    window.dispatchEvent(persisted());
    await settled();
    expect(view().account).toEqual(OUT);
  });

  it("stays quiet when the tab is hidden or the page is loading normally", async () => {
    await opened(signedIn());
    page.visibilityState = "hidden";
    comeBack();
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false }));
    window.dispatchEvent(new Event("online"));
    expect(request).not.toHaveBeenCalled();
  });
});
