"use client";

import { AccountError, type AccountAction, type AccountState } from "../../lib/account/types";

/** The window event, the BroadcastChannel, and everything either one says. */
export const ACCOUNT_CHANGE = "gd-account-change";

const CONTEXT = "X-GD-Context";
const TIMEOUT = 30_000; // Long enough for the server to replay a shift.
const UNREACHABLE = "Can’t reach the account service. Check your connection and try again.";
const UNREADABLE = "The account service sent an answer this page can’t read. Try again.";

type Listener = (elsewhere: boolean) => void;
const listeners = new Set<Listener>();
let channel: BroadcastChannel | null = null;

function openChannel() {
  try {
    return new BroadcastChannel(ACCOUNT_CHANGE);
  } catch {
    return null; // Missing or denied. Other tabs still check when they are next shown.
  }
}

const here = () => listeners.forEach(notify => notify(false));
const elsewhere = () => listeners.forEach(notify => notify(true));

/**
 * Hear that the account changed, in this tab (`false`) or another (`true`). It never says what changed: read it
 * again with `accountRequest()`, which doesn't announce anything. Returns the way to stop.
 */
export function onAccountChange(notify: Listener): () => void {
  listeners.add(notify);
  if (listeners.size === 1) {
    window.addEventListener(ACCOUNT_CHANGE, here);
    // Announcements go out on this same channel, so this tab never hears its own twice.
    channel = openChannel();
    if (channel) channel.onmessage = elsewhere;
  }
  return () => {
    if (!listeners.delete(notify) || listeners.size) return;
    window.removeEventListener(ACCOUNT_CHANGE, here);
    channel?.close();
    channel = null;
  };
}

/** The server has already done the work, so nothing here may make a successful request look like a failure. */
function announce() {
  window.dispatchEvent(new Event(ACCOUNT_CHANGE));
  const open = channel ?? openChannel();
  try {
    open?.postMessage("changed");
  } catch {
    // Other tabs check again when they are next shown.
  }
  if (open !== channel) open?.close();
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isProfile(value: unknown) {
  return isObject(value) && Array.isArray(value.history) && Number.isSafeInteger(value.total)
    && isObject(value.progress) && Array.isArray(value.progress.medals) && isObject(value.progress.looks);
}

/** Copies the agreed fields only. Anything else in the body stops here. */
function readState(body: unknown): (AccountState & { message?: string }) | null {
  if (!isObject(body)) return null;
  const { available, email, guest, profile, message } = body;
  if (typeof available !== "boolean" || typeof guest !== "boolean") return null;
  if (email !== null && typeof email !== "string") return null;
  // A profile without an account is never ours to show.
  if (profile !== null && (email === null || !isProfile(profile))) return null;
  return {
    available, email, guest, profile: profile as AccountState["profile"],
    ...(typeof message === "string" && message ? { message } : {}),
  };
}

function failure(status: number, body: unknown) {
  // The route's own messages are written for players. A proxy's or a crash page's are not.
  const text = isObject(body) && typeof body.error === "string" ? body.error.trim() : "";
  if (text && text.length <= 300) return new AccountError(text, status);
  if (status === 429) return new AccountError("Too many tries. Wait a few minutes, then try again.", status);
  return new AccountError("The account service couldn’t do that. Try again.", status);
}

/**
 * Browser only. Reads the account, or sends one action and announces that it worked. Rejects with an `AccountError`
 * whose message is safe to show; `status` is 0 when no readable answer came back, so the outcome is unknown.
 *
 * The answer's `context` names the account and guest session it describes. Pass back the one that came with what is on
 * screen, and the server refuses with a 409 if this browser's cookies have changed since. Nothing is kept here.
 */
export async function accountRequest(action?: AccountAction, context?: string): Promise<AccountState & { message?: string }> {
  if (typeof window === "undefined") throw new AccountError("The account can only be opened in a browser.", 0);
  let response: Response, body: unknown;
  try {
    response = await fetch("/api/account", {
      method: action ? "POST" : "GET",
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error", // A password never follows a redirect.
      headers: {
        Accept: "application/json", "X-GD-Account": "1",
        ...(action && { "Content-Type": "application/json", ...(context && { [CONTEXT]: context }) }),
      },
      ...(action && { body: JSON.stringify(action) }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    body = await response.json().catch(() => undefined);
  } catch {
    throw new AccountError(UNREACHABLE, 0); // Never pass on the cause: it can quote the request.
  }
  if (!response.ok) throw failure(response.status, body);
  // Reading an older page changes nothing. Everything else might, even if the answer is unreadable.
  if (action && action.action !== "history") announce();
  const state = readState(body);
  if (!state) throw new AccountError(UNREADABLE, 0);
  const named = response.headers.get(CONTEXT);
  return named ? { ...state, context: named } : state;
}
