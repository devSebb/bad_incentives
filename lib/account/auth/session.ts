import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { createClient, isAuthSessionMissingError, type AuthError, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { AccountError } from "../types";
import type { AccountConfig } from "./config";

export type AccountUser = { id: string; email: string };

const JWT = /^[\w-]+\.[\w-]+\.[\w-]+$/;
const MAX_TOKEN_LENGTH = 3500; // a cookie holds about 4 KB
const claimsSchema = z.object({ sub: z.uuid(), session_id: z.uuid() });

const UNAVAILABLE = "Accounts are unavailable right now. Try again in a moment.";

/** Bounded, never cached, and never redirected away from the isolated stack with a key attached. */
function accountFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const timeout = AbortSignal.timeout(10_000);
  return fetch(input, {
    ...init, cache: "no-store", redirect: "error",
    signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  });
}

// A new client for every call: a signed-in client keeps its session in memory, and that must not reach another request.
function client(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: accountFetch },
  });
}
const authClient = ({ url, anonKey }: AccountConfig) => client(url, anonKey).auth;
/** Service role. Never used to sign anyone in. */
export const serviceClient = ({ url, serviceKey }: AccountConfig) => client(url, serviceKey);

/** Codes only. Auth and database messages can hold an address. */
export function report(operation: string, error: unknown) {
  const { name, status, code } = (error ?? {}) as { name?: unknown; status?: unknown; code?: unknown };
  console.error("account request failed", operation, { name, status, code });
}

function failure(operation: string, error: AuthError | null): AccountError {
  report(operation, error);
  return error?.status === 429
    ? new AccountError("Too many attempts. Wait a few minutes and try again.", 429)
    : new AccountError(UNAVAILABLE, 503);
}

export async function isReachable({ url, anonKey }: AccountConfig): Promise<boolean> {
  try {
    const signal = AbortSignal.timeout(3_000);
    return (await accountFetch(`${url}/auth/v1/health`, { headers: { apikey: anonKey }, signal })).ok;
  } catch {
    return false;
  }
}

function claimsOf(token: string) {
  try {
    return claimsSchema.safeParse(JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"))).data;
  } catch {
    return undefined;
  }
}

/**
 * The confirmed account behind an access token, or null if the token is not a live session.
 * Throws when that can't be established, so an outage never looks like a sign-out.
 */
export async function verifiedUser(config: AccountConfig, token: string): Promise<AccountUser | null> {
  if (token.length > MAX_TOKEN_LENGTH || !JWT.test(token)) return null;
  const { data: { user }, error } = await authClient(config).getUser(token);
  if (error) {
    if (isAuthSessionMissingError(error) || [401, 403, 404].includes(error.status ?? 0)) return null;
    throw failure("getUser", error);
  }
  // Auth has just checked this token's signature, so its own claims can be read. User metadata is never consulted.
  const claims = claimsOf(token);
  if (!user?.email || !user.email_confirmed_at || claims?.sub !== user.id) return null;
  const { data: active, error: sessionError } = await serviceClient(config).rpc("gd_session", {
    p_user: user.id, p_session: claims.session_id,
  });
  if (sessionError) {
    report("gd_session", sessionError);
    throw new AccountError(UNAVAILABLE, 503);
  }
  return active === true ? { id: user.id, email: user.email } : null;
}

/**
 * The guest token for a legacy exchange. The same login and player always give the same one, so a browser that never
 * got the reply can ask again. `token` must already have passed `verifiedUser`. It is the key, so it is never logged or sent on.
 */
export function exchangeToken(token: string, player: string): string {
  return createHmac("sha256", token).update(`gd-legacy-exchange-v1\0${player}`).digest("base64url");
}

/**
 * Signup and forgot give one answer whether or not the address has an account. Auth can also fail differently for
 * the two, for example when its mail server is down, so only failures that can't depend on the address are passed on.
 */
function withhold(operation: string, error: AuthError | null) {
  if (!error) return;
  // Auth checks a password's strength before it looks up the address.
  if (!error.status || [502, 503, 504].includes(error.status) || ["over_request_rate_limit", "weak_password"].includes(error.code ?? "")) {
    throw failure(operation, error);
  }
  report(operation, error);
}

/**
 * Auth needs a password here and keeps the first one, even if the address signs up again. So nobody gets to choose it:
 * this one is random and never disclosed, and `confirmEmail` replaces it once the address is proven.
 */
export async function signUp(config: AccountConfig, email: string) {
  const { error } = await authClient(config).signUp({ email, password: randomBytes(32).toString("base64url") });
  withhold("signup", error);
}

export async function requestReset(config: AccountConfig, email: string) {
  const { error } = await authClient(config).resetPasswordForEmail(email);
  withhold("forgot", error);
}

/** Null means the address and password don't match an account. */
async function passwordSession(config: AccountConfig, email: string, password: string) {
  const { data, error } = await authClient(config).signInWithPassword({ email, password });
  if (error?.code === "invalid_credentials" || error?.code === "user_banned") return null;
  // Auth says this only after the password matched.
  if (error?.code === "email_not_confirmed") {
    throw new AccountError("Confirm your email first. Sign up again to get a new code.", 403);
  }
  if (error) throw failure("signin", error);
  return { token: data.session.access_token, id: data.user.id };
}

export async function signIn(config: AccountConfig, email: string, password: string): Promise<string> {
  const session = await passwordSession(config, email, password);
  if (!session) throw new AccountError("That email or password is not right.", 401);
  return session.token;
}

function codeFailure(operation: string, error: AuthError, next: string): AccountError {
  const { status } = error;
  if (!status || status === 429 || status >= 500) return failure(operation, error);
  return new AccountError(`That code is wrong or has expired. ${next}`, 400);
}

/**
 * Confirms a signup, sets the chosen password and returns the access token of the only session left.
 * Whatever password the address was registered with stops working, and so does any session opened with it.
 */
export async function confirmEmail(config: AccountConfig, email: string, code: string, password: string): Promise<string> {
  const auth = authClient(config);
  // Not type "email": Auth also accepts a recovery code there, and that code may only reset a password.
  const { data, error } = await auth.verifyOtp({ email, token: code, type: "signup" });
  if (error) {
    throw codeFailure("verify", error, "If you already confirmed this email, sign in or reset your password. Otherwise sign up again.");
  }
  const token = data.session?.access_token;
  try {
    if (!token) throw new Error("No session");
    const { error: refused } = await auth.updateUser({ password });
    if (refused) throw refused;
    // After the password, so the old one can't open another session in between.
    await endSessions(config, token, "others");
    return token;
  } catch (unfinished) {
    report("verify: set password", unfinished);
    // The code is spent, so this can't be retried. A reset sets a password and ends every session.
    if (token) await endSessions(config, token, "global").catch(() => {});
    throw new AccountError("Your email is confirmed, but we couldn't finish setting your password. Reset your password to continue.", 409);
  }
}

/** Throws unless Auth confirms it. `auth.signOut` hides some failures; this call reports them all. */
export async function endSessions(config: AccountConfig, token: string, scope: "local" | "others" | "global") {
  const { error } = await authClient(config).admin.signOut(token, scope);
  if (!error) return;
  // If this session is already gone there is nothing left to end, but that says nothing about the others.
  if (isAuthSessionMissingError(error) && scope !== "others") return;
  // Auth also refuses a token that has expired or whose account is deleted. That token can't be used again either.
  if (scope === "local" && (error.code === "bad_jwt" || error.code === "user_not_found")) return;
  throw failure(`signout ${scope}`, error);
}

/** Lets go of one session. False if Auth didn't confirm that it ended, which is already logged. */
export async function dropSession(config: AccountConfig, token: string): Promise<boolean> {
  return endSessions(config, token, "local").then(() => true, () => false);
}

export async function resetPassword(config: AccountConfig, email: string, code: string, password: string) {
  const auth = authClient(config);
  const { data, error } = await auth.verifyOtp({ email, token: code, type: "recovery" });
  if (error) throw codeFailure("reset", error, "Ask for a new one.");
  if (!data.session) throw failure("reset", null);
  const token = data.session.access_token;
  const { error: refused } = await auth.updateUser({ password });
  if (refused) {
    // The code is spent and has opened a session. Don't leave it behind.
    await dropSession(config, token);
    if (refused.code === "same_password" || refused.code === "weak_password") {
      throw new AccountError("Choose a different, stronger password. You need a new code to try again.", 400);
    }
    throw failure("reset password", refused);
  }
  try {
    await endSessions(config, token, "global");
  } catch {
    throw new AccountError("Your password changed, but other devices may still be signed in. Reset it again to sign them out.", 503);
  }
}

/** Reauthenticates with the current password, then signs the account out everywhere. Required before `deleteUser`. */
export async function endAccountSessions(config: AccountConfig, user: AccountUser, password: string) {
  const session = await passwordSession(config, user.email, password);
  if (!session) throw new AccountError("That password is not right.", 403);
  if (session.id !== user.id) {
    await dropSession(config, session.token);
    throw failure("delete: account mismatch", null);
  }
  await endSessions(config, session.token, "global");
}

/** Private rows go with the auth.users row, by foreign key. */
export async function deleteUser(config: AccountConfig, id: string) {
  const { error } = await serviceClient(config).auth.admin.deleteUser(id);
  if (!error || error.code === "user_not_found") return;
  report("delete", error);
  throw new AccountError("We couldn't confirm that your account was deleted. Sign in to check, then try again.", 503);
}
