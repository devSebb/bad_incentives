import { AccountError, type AccountState, type EquipAction, type SaveAction } from "../../../lib/account/types";
import type { Progress } from "../../../lib/garage/model";
import { accountRequest, onAccountChange } from "../client";
import { inTurn } from "../turns";

export type AccountView = {
  /** `checking` until the server says who is signed in. Until then nothing private is known and nothing may be written. */
  status: "checking" | "browser" | "account";
  /** Moves on whenever someone else may be looking. Tie drafts and messages to it. */
  identity: number;
  /** Shifts can be saved privately here, signed in or as a guest. */
  available: boolean;
  guest: boolean;
  email: string | null;
  /** The account's own record. Null if it couldn't be read. */
  progress: Progress | null;
  /** Why the browser's Garage took over, or that a different account did. */
  change: "signed-out" | "switched" | "offline" | null;
};

export type Outcome = {
  /** It worked, and the player has nothing to put right. */
  ok: boolean;
  text: string;
  /** Whether sending the same thing again could work. */
  retry: boolean;
  /** Who this may be shown to: whoever asked, or whoever is there now if it only says that the one who asked is gone. */
  identity: number;
};

export const CHECKING: AccountView = Object.freeze({
  status: "checking", identity: 0, available: false, guest: false, email: null, progress: null, change: null,
});
/** Accounts only exist on this computer. Anywhere else the browser's Garage is all there is, and nobody is asked. */
const OFF: AccountView = Object.freeze({ ...CHECKING, status: "browser" });
const NOBODY: AccountState = Object.freeze({ available: false, email: null, guest: false, profile: null });

const LOCAL = /^http:\/\/(?:localhost|127\.0\.0\.1):[1-9]\d{1,4}$/; // The only origins accountConfig accepts.
const RECHECK = 5 * 60_000; // A session can run out while its page stays open.

const MOVED = "Who’s signed in has changed, so nothing was saved. Check where it will go, then try again.";
const OFFLINE = "Accounts can’t be reached, so nothing was saved. Try again.";
const UNSURE = "Couldn’t confirm that it was saved. It’s safe to try again.";
const REDIRECTED = "Who’s signed in changed as this was sent. It was saved to the record shown now.";
const NO_COOKIE = "This browser didn’t keep the private guest session, so the saved copy can’t be reached. "
  + "Allow cookies for this site, then try again.";
const NO_LOCKS = "This browser can’t keep a guest log safe from its other tabs, so nothing was saved. "
  + "Sign in to save, or use an up-to-date browser.";

/**
 * The one account record shared by the Garage, the shift results and every robot on screen: one request, however many
 * are listening. It lives in memory only, and only while something is listening.
 */
export function createSync(request: typeof accountRequest = accountRequest, watch = onAccountChange) {
  let view = CHECKING;
  let owner: string | null | undefined; // Who the last answer was for. Undefined once that is forgotten.
  let turn = 0; // Moves on whenever an answer still on its way might be out of date by the time it comes.
  let acting = 0;
  let asking: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let detach: (() => void) | null = null;
  const listeners = new Set<() => void>();

  function publish(next: AccountView) {
    view = next;
    listeners.forEach(notify => notify());
  }

  function show({ available, email, guest, profile }: AccountState, failed = false) {
    const before = owner, now = available ? email : null;
    const moved = before !== undefined && before !== now;
    if (moved) turn++; // Whatever is still on its way was asked for someone else.
    owner = now;
    let { change } = view;
    if (failed || (before && !available)) change = "offline";
    else if (moved) change = !before ? null : now ? "switched" : "signed-out";
    else if (available && change === "offline") change = null;
    const next: AccountView = {
      status: now === null ? "browser" : "account", identity: view.identity + Number(moved),
      // Only the totals are kept here. The shift log stays on the Account page.
      available, guest: available && guest, email: now, progress: now === null ? null : profile?.progress ?? null, change,
    };
    clearTimeout(timer);
    if (now !== null) timer = setTimeout(shown, RECHECK);
    // The same answer keeps the same objects, so returning to a tab doesn't repaint the fleet.
    if (JSON.stringify(next) !== JSON.stringify(view)) publish(next);
  }

  /** Asks again. What is on screen stays there until the answer comes, and goes if there isn't one. */
  function check(): Promise<void> {
    const id = ++turn;
    const asked = request().then(
      state => { if (id === turn) show(state); },
      () => { if (id === turn) show(NOBODY, true); },
    ).finally(() => { if (asking === asked) asking = null; });
    asking = asked;
    return asked;
  }

  function refresh() {
    if (view !== OFF && !asking) void check();
  }

  function shown() {
    if (document.visibilityState === "visible") refresh();
  }

  function restored(event: PageTransitionEvent) {
    if (event.persisted) refresh();
  }

  /** It may have been a sign-out, so the account goes first and comes back only if the server agrees. */
  function doubt() {
    if (view.status === "account") publish({ ...CHECKING, identity: view.identity });
  }

  function changed(elsewhere: boolean) {
    if (!elsewhere && acting) return; // Our own change. Its answer is already on the way.
    doubt();
    void check();
  }

  function forget() {
    if (view === OFF) return;
    turn++;
    asking = null;
    owner = undefined;
    clearTimeout(timer);
    publish({ ...CHECKING, identity: view.identity + 1 });
  }

  function attach() {
    const unwatch = watch(changed);
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("pagehide", forget);
    window.addEventListener("pageshow", restored);
    return () => {
      unwatch();
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pagehide", forget);
      window.removeEventListener("pageshow", restored);
    };
  }

  function subscribe(notify: () => void) {
    listeners.add(notify);
    if (!LOCAL.test(window.location.origin)) {
      if (view !== OFF) publish(OFF);
    } else {
      detach ??= attach();
      if (view.status === "checking") refresh();
    }
    return () => {
      if (!listeners.delete(notify) || listeners.size) return;
      detach?.();
      detach = null;
      forget();
    };
  }

  /**
   * An action's answer is newer than a check sent before the action began, at `since`. But if a check has been sent since
   * then, or someone else has appeared, the answer may be about whoever was here before. Ask again.
   */
  function settle(state: AccountState, since: number) {
    if (since === turn) {
      turn++;
      asking = null;
      show(state);
    } else if (listeners.size) {
      void check();
    }
  }

  const outcome = (ok: boolean, text: string, retry = !ok, identity = view.identity): Outcome => ({ ok, text, retry, identity });

  /** `asker` is the identity that pressed the button. Someone else may be looking by the time this settles. */
  async function act(action: SaveAction | EquipAction, expected: string | null, asker: number, everyTab: boolean): Promise<Outcome> {
    const since = turn;
    let sent = false;
    acting++;
    try {
      // The server writes for whoever holds the cookie now, so make sure that is still who was on screen.
      const now = await request();
      if (now.email !== expected || !now.available) {
        settle(now, since);
        return outcome(false, now.available ? MOVED : OFFLINE);
      }
      // Even a guest session that was there just now can end before the save arrives, and the server would then start another.
      if (action.action === "save" && now.email === null && !everyTab) {
        settle(now, since);
        return outcome(false, NO_LOCKS, false);
      }
      sent = true;
      // `context` has the server refuse this if the cookies change after that check. It isn't kept.
      const { message, ...after } = await request(action, now.context);
      if (action.action === "save" && after.email === null && !now.guest) {
        // The first guest save can only be reached through the cookie that came back with it.
        const kept = await request().catch(() => null);
        if (kept?.available && kept.email === null && !kept.guest) {
          settle(kept, since);
          return outcome(false, NO_COOKIE);
        }
      }
      settle(after, since);
      if (after.email === expected) return outcome(true, message ?? "Saved.", false, asker);
      // The context rules this out. If it ever happens, don't call it a plain success: a look on the wrong account
      // needs the player to put it right, and a shift is still safe in someone's log.
      return outcome(action.action === "save", REDIRECTED, false);
    } catch (error) {
      const { message, status } = error instanceof AccountError ? error : new AccountError("Something went wrong. Try again.", 0);
      const refused = status === 400 || status === 413;
      if (status === 409) doubt(); // Nothing was saved, because what's on screen is out of date.
      // Anything but a plain refusal may mean the session ended, or that it worked unheard. Find out before reporting.
      if (!refused && status !== 429 && listeners.size) await check();
      // Whoever asked may have been signed out by this, or be unreachable now. They still need to hear why.
      const gone = view.email === null && (status === 401 || !view.available);
      return outcome(false, sent && status === 0 ? UNSURE : message, !refused, status === 409 || gone ? view.identity : asker);
    } finally {
      acting--;
    }
  }

  return {
    subscribe,
    getView: () => view,
    /** Ask again without hiding anything. */
    refresh,
    /** Drop everything private now. For a page that is about to be hidden rather than removed. */
    forget,
    /** Saves to the record that was on screen as `identity`, or not at all. Never rejects. */
    async send(action: SaveAction | EquipAction, identity: number): Promise<Outcome> {
      if (view === OFF) return outcome(false, OFFLINE, false);
      if (view.status === "checking" || view.identity !== identity) return outcome(false, MOVED);
      const expected = view.email, run = (everyTab: boolean) => act(action, expected, identity, everyTab);
      // Any guest save can end up with a new guest cookie. An account's can't, and never waits behind someone else's.
      return action.action === "save" && expected === null ? inTurn(run) : run(false);
    },
  };
}

export const accountSync = createSync();
