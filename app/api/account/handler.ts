import { NextResponse, type NextRequest } from "next/server";
import { accountConfig, isAccountHost, type AccountConfig } from "../../../lib/account/auth/config";
import { CONTEXT_HEADER, checkContext, contextOf } from "../../../lib/account/auth/context";
import { LIMIT_WINDOW_SECONDS, limitAction, limitPassword } from "../../../lib/account/auth/limits";
import { readAction } from "../../../lib/account/auth/request";
import {
  confirmEmail, deleteUser, dropSession, endAccountSessions, exchangeToken, isReachable, report, requestReset, resetPassword,
  serviceClient, signIn, signUp, verifiedUser, type AccountUser,
} from "../../../lib/account/auth/session";
import { accountData, hashGuest, type AccountData } from "../../../lib/account/data";
import {
  AccountError, type AccountAction, type AccountFailure, type AccountResponse, type AccountState, type DataAction,
} from "../../../lib/account/types";

export const SESSION_COOKIE = "__Host-gd-session";
export const GUEST_COOKIE = "__Host-gd-guest";
const COOKIE = { httpOnly: true, secure: true, sameSite: "strict", path: "/" } as const;
const GUEST_MAX_AGE = 30 * 24 * 60 * 60; // as long as the database keeps an unclaimed guest
const GUEST_TOKEN = /^[\w-]{43}$/; // 32 bytes, base64url

const HEADERS = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const UNAVAILABLE: AccountState = Object.freeze({ available: false, email: null, guest: false, profile: null });

/** A string sets the cookie, null deletes it, and undefined leaves it alone. Applied to failures as well. */
type CookieChanges = { session?: string | null; guest?: string | null };
/** What one request arrived with. */
type Credentials = { token: string | null; guestHash: string | null };

function respond(
  body: AccountResponse | AccountFailure, status = 200, { session, guest }: CookieChanges = {}, context?: string,
) {
  const response = NextResponse.json(body, { status, headers: HEADERS });
  if (context) response.headers.set(CONTEXT_HEADER, context);
  if (status === 429) response.headers.set("Retry-After", String(LIMIT_WINDOW_SECONDS));
  // No Max-Age: the token is gone when the browser closes, and an expired one is still sent, so it can be reported.
  if (session !== undefined) response.cookies.set(SESSION_COOKIE, session ?? "", { ...COOKIE, ...(session === null && { maxAge: 0 }) });
  if (guest !== undefined) response.cookies.set(GUEST_COOKIE, guest ?? "", { ...COOKIE, maxAge: guest === null ? 0 : GUEST_MAX_AGE });
  return response;
}

function refuse(error: unknown, changes?: CookieChanges) {
  if (error instanceof AccountError) return respond({ error: error.message }, error.status, changes);
  report("unexpected", error);
  return respond({ error: "Something went wrong with that account request. Try again." }, 500, changes);
}

function configFor(request: NextRequest): AccountConfig | null {
  const config = accountConfig(process.env);
  return config && isAccountHost(config, request.headers) ? config : null;
}

function credentials(request: NextRequest): Credentials {
  const guest = request.cookies.get(GUEST_COOKIE)?.value;
  return {
    token: request.cookies.get(SESSION_COOKIE)?.value || null,
    guestHash: guest && GUEST_TOKEN.test(guest) ? hashGuest(guest) : null,
  };
}

/** The context this browser's next request will have, once it has applied `changes`. */
function contextAfter(config: AccountConfig, { token, guestHash }: Credentials, { session, guest }: CookieChanges) {
  return contextOf(config, session === undefined ? token : session, guest === undefined ? guestHash : guest && hashGuest(guest));
}

/** Named fields only, so the guest token can never reach a body. */
function stateOf(user: AccountUser | null, { guest, profile, message }: AccountData): AccountResponse {
  return {
    available: true, email: user?.email ?? null, guest, profile: user ? profile : null,
    ...(message !== undefined && { message }),
  };
}

/**
 * Reads only. `user` is already verified, so if just the record can't be loaded they stay signed in without it, and can
 * still sign out or delete the account. Whether there is a guest session is then unknown, so none is claimed.
 */
async function readState(config: AccountConfig, user: AccountUser | null, guestHash: string | null): Promise<AccountResponse> {
  try {
    return stateOf(user, await accountData(serviceClient(config), user?.id ?? null, guestHash));
  } catch (error) {
    if (!user) throw error;
    report("read account", error);
    return stateOf(user, { guest: false, profile: null });
  }
}

async function perform(
  config: AccountConfig, { token, guestHash }: Credentials, action: AccountAction, changes: CookieChanges,
): Promise<AccountResponse> {
  /** A failure here is always reported as one. */
  async function change(user: AccountUser | null, data: DataAction) {
    // Only a verified login has a key to derive this from. Without one the data layer refuses the exchange.
    const derived = data.action === "exchange" && user && token ? exchangeToken(token, data.player) : undefined;
    const result = await accountData(serviceClient(config), user?.id ?? null, guestHash, data, derived);
    if (result.clearGuest) changes.guest = null;
    if (result.guestToken) changes.guest = result.guestToken;
    return stateOf(user, result);
  }

  async function currentUser() {
    if (token === null) return null;
    const user = await verifiedUser(config, token);
    if (!user) changes.session = null;
    return user;
  }

  /** A guest session is left as it is. Only an explicit `claim` links it. */
  async function enter(next: string, message: string) {
    let user: AccountUser | null;
    try {
      user = await verifiedUser(config, next);
      if (!user) throw new AccountError("We couldn't confirm that sign-in. Try again.", 503);
    } catch (error) {
      await dropSession(config, next);
      throw error;
    }
    changes.session = next;
    if (token) await dropSession(config, token);
    return { ...await readState(config, user, guestHash), message };
  }

  async function leave(message: string) {
    changes.session = null;
    // The change has already happened. Failing to look up the guest session must not report it as an error.
    const state = await readState(config, null, guestHash).catch(error => {
      report("state after leaving", error);
      return UNAVAILABLE;
    });
    return { ...state, message };
  }

  const stay = async (message: string) => ({ ...await readState(config, await currentUser(), guestHash), message });

  switch (action.action) {
    case "signup":
      await signUp(config, action.email);
      return stay("If that address can be used, a six-digit code is on its way.");
    case "forgot":
      await requestReset(config, action.email);
      return stay("If that address has an account, a six-digit code is on its way.");
    case "verify":
      return enter(await confirmEmail(config, action.email, action.code, action.password), "Email confirmed. You're signed in.");
    case "signin":
      return enter(await signIn(config, action.email, action.password), "You're signed in.");
    case "reset":
      await resetPassword(config, action.email, action.code, action.password);
      if (token) await dropSession(config, token);
      return leave("Password changed. Sign in with your new password.");
    case "signout":
      return leave(!token || await dropSession(config, token) ? "You're signed out."
        : "You're signed out in this browser, but the service didn't confirm that it ended the session. The session will expire by itself.");
  }

  const user = await currentUser();
  // Without this, a save meant for an account would go to a guest session once the token ran out.
  if (token && !user) throw new AccountError("Your session has ended. Sign in again.", 401);
  if (action.action !== "delete") return change(user, action);

  if (!user) throw new AccountError("Sign in first.", 401);
  limitPassword(user.email);
  await endAccountSessions(config, user, action.password);
  changes.session = null; // dead from here on, even if the deletion fails
  await deleteUser(config, user.id);
  return leave("Your account and its private history are deleted.");
}

/** Reads only. It never changes a cookie, so a slow read can't undo a sign-in or a save that overtook it. */
export async function handleGet(request: NextRequest): Promise<Response> {
  try {
    const config = configFor(request);
    if (!config) return respond(UNAVAILABLE);
    const { token, guestHash } = credentials(request);
    // With a token, checking it shows whether the service is up.
    if (token === null && !await isReachable(config)) return respond(UNAVAILABLE);
    const user = token === null ? null : await verifiedUser(config, token);
    return respond(await readState(config, user, guestHash), 200, {}, contextOf(config, token, guestHash));
  } catch (error) {
    if (error instanceof AccountError && error.status === 503) return respond(UNAVAILABLE);
    return refuse(error);
  }
}

export async function handlePost(request: NextRequest): Promise<Response> {
  const changes: CookieChanges = {};
  try {
    const config = configFor(request);
    if (!config) throw new AccountError("Accounts are not available here.", 503);
    const action = await readAction(request, config);
    // Read once: what is compared here is exactly what is acted on below.
    const held = credentials(request);
    checkContext(action, request.headers.get(CONTEXT_HEADER), contextOf(config, held.token, held.guestHash));
    limitAction(action);
    const state = await perform(config, held, action, changes);
    return respond(state, 200, changes, state.available ? contextAfter(config, held, changes) : undefined);
  } catch (error) {
    return refuse(error, changes);
  }
}
