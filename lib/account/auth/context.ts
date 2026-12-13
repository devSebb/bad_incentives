import { createHmac } from "node:crypto";
import { AccountError, type AccountAction } from "../types";
import type { AccountConfig } from "./config";

export const CONTEXT_HEADER = "X-GD-Context";

/** These act on whoever holds the cookies, so the page must show that it means the same account and guest session. */
const BOUND: ReadonlySet<AccountAction["action"]> = new Set(["save", "exchange", "claim", "equip", "history", "delete"]);

/**
 * Names one exact pair of cookies, so that a page can say which pair it was drawn from. It is opaque and gives no access:
 * the cookies are still verified on every request. The guest part is already a hash here, never the token.
 */
export function contextOf({ serviceKey }: AccountConfig, token: string | null, guestHash: string | null): string {
  return createHmac("sha256", serviceKey)
    .update(`gd-account-context-v1\0${JSON.stringify([token, guestHash])}`).digest("base64url");
}

/** Another tab shares these cookies and can change them between a page's check and its request. */
export function checkContext({ action }: AccountAction, sent: string | null, current: string) {
  if (BOUND.has(action) && sent !== current) {
    throw new AccountError("The account or guest session in this browser has changed, so nothing was done. Check it, then try again.", 409);
  }
}
