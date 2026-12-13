import { AccountError, type AccountAction, type AccountState } from "../../lib/account/types";
import { accountRequest, onAccountChange } from "./client";
import { inTurn } from "./turns";

/** What a signed-out visitor is doing. Only the address is remembered between steps, never a password or a code. */
export type Step = "signin" | "signup" | "verify" | "forgot" | "reset";
type Act = AccountAction["action"];

export type SessionView = {
  /** Null until the server has answered, and again as soon as the answer can't be trusted. */
  account: AccountState | null;
  /** Why there is no account to show. Null while asking. */
  problem: string | null;
  step: Step;
  email: string;
  /** Where the visible page of the log starts. */
  offset: number;
  busy: Act | null;
  notice: string | null;
  /** Kept with the action that failed, so the message can sit beside its form. */
  error: { action: Act; text: string } | null;
};

export const BLANK: SessionView = {
  account: null, problem: null, step: "signin", email: "", offset: 0, busy: null, notice: null, error: null,
};

const done: Partial<Record<Act, string>> = {
  signup: "If that address can be used, a six-digit code is in the test inbox.",
  forgot: "If that address has an account, a six-digit code is in the test inbox.",
  reset: "Password changed. Sign in with the new one.",
  signin: "Signed in.",
  verify: "Address confirmed. You’re signed in.",
  signout: "Signed out. This browser’s own Garage records are still here.",
  delete: "Account deleted.",
  exchange: "Filed shifts found. Link them to this account to finish.",
  claim: "Guest shifts linked to this account.",
};

const OVERTAKEN = "The account changed in another tab while that was being sent. Check what’s shown here before you try again.";
const NO_LOCKS = "This browser can’t keep other tabs from interfering, so nothing was sent. Finding filed shifts works only once. "
  + "Try again in an up-to-date browser.";

const statusOf = (error: unknown) =>
  typeof error === "object" && error !== null && typeof (error as { status?: unknown }).status === "number"
    ? (error as { status: number }).status : 0;
const textOf = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Try again.";

/**
 * The account page's state, outside React so it can be tested without a DOM. It lives only while the page is visible:
 * `attach` asks the server who is signed in, and the cleanup forgets everything private. Next keeps a page you leave
 * in the document, so forgetting on the way out is what keeps a private log from outliving its session.
 */
export function createSession(request: typeof accountRequest = accountRequest, watch = onAccountChange) {
  let view = BLANK;
  let turn = 0; // Only the newest request may answer.
  let stale = false; // Something may have changed while this one was busy.
  let overtaken = false; // Another tab changed the account while a signed-out form was being sent.
  const listeners = new Set<() => void>();

  function publish(next: Partial<SessionView>) {
    view = { ...view, ...next };
    listeners.forEach(notify => notify());
  }

  const signedIn = () => !!view.account?.email;

  async function refresh(wasSignedIn = signedIn()) {
    if (view.busy) {
      stale = true;
      return;
    }
    stale = false;
    const id = ++turn;
    if (!view.account) publish({ problem: null });
    try {
      const account = await request();
      if (id !== turn) return;
      const before = view.account;
      // Coming back to the tab shouldn't lose your place in the log, as long as it's the same log.
      const same = !!before?.profile && !!account.profile
        && before.email === account.email && before.profile.total === account.profile.total;
      publish({
        account: same && view.offset
          ? { ...account, profile: { ...account.profile!, history: before!.profile!.history } } : account,
        offset: same ? view.offset : 0,
        problem: null,
        // What one player was told isn't repeated to the next.
        ...(before && before.email !== account.email && {
          notice: !account.email && view.error?.action === "delete" ? view.notice : null, error: null,
        }),
        // An unreachable service also answers without an email. That isn't a sign-out.
        ...(wasSignedIn && account.available && !account.email && { notice: "You’re signed out. Sign in to see your private log." }),
      });
    } catch (error) {
      if (id !== turn) return;
      // A half-typed form stays; its next submit will explain. A private log that can't be checked does not.
      if (!view.account || signedIn()) publish({ account: null, offset: 0, problem: textOf(error) });
    }
  }

  /** Another tab, or another part of this page, changed the account. Our own answers are handled by `send`. */
  function changed(elsewhere: boolean) {
    const { busy } = view, wasSignedIn = signedIn();
    if (busy && !elsewhere) return;
    if (busy && !wasSignedIn) {
      // Nothing private is on screen, and the form still needs its answer.
      stale = overtaken = true;
      return;
    }
    // The log goes first. Asking again also turns away an answer still on its way, which was meant for whoever was here.
    const unsure = busy !== null && busy !== "history";
    if (wasSignedIn) publish({ account: null, offset: 0, busy: null, notice: unsure ? OVERTAKEN : null, error: null });
    void refresh(wasSignedIn && !unsure);
  }

  /** `account` is null when the answer names one that may no longer be signed in here. */
  function settle(action: AccountAction, account: AccountState | null, message?: string) {
    const notice = account && (message ?? done[action.action] ?? null);
    const next: Partial<SessionView> = { account, problem: null, busy: null, offset: 0, notice };
    switch (action.action) {
      case "history": return publish({ ...next, offset: action.offset });
      case "signup": return publish({ ...next, step: "verify", email: action.email });
      case "forgot": return publish({ ...next, step: "reset", email: action.email });
      case "reset": return publish({ ...next, step: "signin", email: action.email });
      case "exchange":
      case "claim": return publish(next);
      default: return publish({ ...next, step: "signin", email: "" });
    }
  }

  async function send(action: AccountAction) {
    if (view.busy) return;
    const id = ++turn;
    const shown = view.account?.email ?? null, context = view.account?.context;
    let expired: boolean | undefined;
    overtaken = false;
    // Hide the private log before asking, not after: a failed sign-out must not leave it on screen.
    publish({ busy: action.action, notice: null, error: null, ...(action.action === "signout" && { account: null, offset: 0 }) });

    /** Null if there is no longer anything to report. */
    async function ask(everyTab: boolean) {
      if (id !== turn) return null; // The page was left, or the account changed, while this waited for its turn.
      // An exchange hands this browser its guest session, and the old filings can't be moved twice.
      if (action.action === "exchange" && !everyTab) throw new AccountError(NO_LOCKS, 400);
      if (action.action === "claim") {
        // Linking is permanent, so check it's still the account and the guest session on screen.
        const now = await request();
        if (id !== turn) return null;
        if (now.email !== shown || now.context !== context) {
          publish({
            account: now, offset: 0, busy: null,
            notice: "The account or guest session here has changed, so nothing was linked. Check it, then try again.",
          });
          return null;
        }
      }
      // The server compares this with the cookies that arrive, so a change that gets in first is refused, not redirected.
      return request(action, context);
    }

    try {
      const answer = await (action.action === "exchange" || action.action === "claim" ? inTurn(ask) : ask(false));
      if (id !== turn) return;
      if (answer) {
        const { message, ...account } = answer;
        if (action.action === "history" && account.email !== shown) {
          // That page belongs to whoever signed in meanwhile. Start again from the top of their log.
          publish({ account: null, offset: 0, busy: null });
          stale = expired = true;
        } else {
          settle(action, overtaken && account.email !== null ? null : account, message);
        }
      }
    } catch (error) {
      if (id !== turn) return;
      const status = statusOf(error);
      if (action.action === "verify" && status === 409) {
        // The code worked and is spent, but the password wasn't set. Only a recovery code can do that now.
        publish({ busy: null, step: "forgot", email: action.email, notice: textOf(error) });
      } else if (status === 409) {
        // Nothing was done, and what's on screen is out of date: it may be someone else's by now.
        publish({ account: null, offset: 0, busy: null, notice: textOf(error) });
      } else {
        const notice = action.action === "delete" && (status === 0 || status >= 500) ? textOf(error) : null;
        publish({ busy: null, notice, error: { action: action.action, text: textOf(error) } });
      }
      // The session may be gone, or the request may have worked without our hearing back. Ask, don't guess.
      if (!view.account || status === 0 || status === 401 || status === 403 || status >= 500) stale = true;
      // Ending up signed out is only a surprise if we didn't ask for it, and a 409 has already said so.
      expired = !!shown && status !== 409 && action.action !== "signout"
        && (action.action !== "delete" || status === 401 || status === 403);
    }
    if (stale) await refresh(expired);
  }

  function forget() {
    turn++;
    stale = overtaken = false;
    // The step and address survive, so fetching a code from the inbox doesn't restart the form.
    publish({ ...BLANK, step: view.step, email: view.email });
  }

  function shown() {
    if (document.visibilityState === "visible") void refresh();
  }

  function restored(event: PageTransitionEvent) {
    if (event.persisted) void refresh();
  }

  function online() {
    if (view.problem) void refresh();
  }

  return {
    getView: () => view,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    attach() {
      const unwatch = watch(changed);
      document.addEventListener("visibilitychange", shown);
      window.addEventListener("pagehide", forget);
      window.addEventListener("pageshow", restored);
      window.addEventListener("online", online);
      void refresh();
      return () => {
        unwatch();
        document.removeEventListener("visibilitychange", shown);
        window.removeEventListener("pagehide", forget);
        window.removeEventListener("pageshow", restored);
        window.removeEventListener("online", online);
        forget();
      };
    },
    /** For a button: says it's checking, unless there's a private log to keep on screen meanwhile. */
    refresh() {
      if (!view.busy && !signedIn()) publish({ account: null });
      return refresh();
    },
    send,
    go(step: Step, email = view.email) {
      if (!view.busy) publish({ step, email, notice: null, error: null });
    },
  };
}

export type Session = ReturnType<typeof createSession>;
