import { connection, type NextRequest } from "next/server";
import { handleGet, handlePost } from "./handler";

/**
 * Local accounts. Wire types: lib/account/types.ts. Contract: docs/milestones/M6-ACCOUNTS.md.
 * Both methods answer `Cache-Control: private, no-store`.
 *
 * GET → 200 AccountState:
 *   { "available": true, "email": "a@example.com" | null, "guest": false, "profile": Profile | null }
 *   `available` is false when accounts are off here or the local service can't be reached.
 *   A verified account whose record can't be loaded has `"profile": null` and `"guest": false`. It can still sign out or be deleted.
 *
 * POST → 200 AccountState plus an optional "message", or non-2xx { "error": "…" }.
 *   Send same-origin with `Content-Type: application/json` and `X-GD-Account: 1`. Unknown fields are refused.
 *
 * X-GD-Context: every available 200 carries it, in the header only. It names the account and guest cookies as that reply
 *   leaves them. It is opaque, gives no access and changes with either cookie. Send back the one that came with the state on
 *   screen. The actions marked * need it, and get 409 with nothing done if it is missing or the cookies have changed since.
 *
 *   { "action": "signup", "email" }                      mails a code; the password is chosen in "verify"
 *   { "action": "verify", "email", "code", "password" }  password: new, 10 characters to 72 bytes. Signs in
 *   { "action": "signin", "email", "password" }
 *   { "action": "forgot", "email" }
 *   { "action": "reset", "email", "code", "password" }   ends every session and stays signed out
 *   { "action": "signout" }                              "message" says if the service didn't confirm it
 * * { "action": "delete", "password", "confirm": true }  password: the current one
 * * { "action": "save", "contest", "memos" }             contest: { world, date, scenario, simVersion }
 * * { "action": "exchange", "player" }                   signed in; safe to retry during the same login
 * * { "action": "claim", "confirm": true }
 * * { "action": "equip", "world", "name", "look": { "paint", "pin" } }
 * * { "action": "history", "offset" }                    offset: a multiple of 20
 *
 * 400 invalid or wrong code · 401 signed out or wrong sign-in · 403 wrong page, unconfirmed email or wrong current
 * password · 409 conflict or a stale X-GD-Context · 413 too large · 415 not JSON · 429 too many, with Retry-After · 503 unavailable.
 * From "verify", 409 means the email is confirmed but the password must be set with "forgot" and "reset".
 */
export async function GET(request: NextRequest) {
  await connection(); // never prerendered: a build has no account configuration and would freeze "unavailable"
  return handleGet(request);
}

export function POST(request: NextRequest) {
  return handlePost(request);
}
