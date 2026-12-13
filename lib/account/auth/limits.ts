import { AccountError, type AccountAction } from "../types";

// One local process serves the demo and every caller is loopback, so counts live in memory and are not kept per IP.
export const LIMIT_WINDOW_SECONDS = 10 * 60;
const LIMITS = {
  auth: 60, // every sign-in, code and email request together
  mail: 5, // per address
  password: 10, // per address
  code: 10, // per address, against a six-digit code that lasts ten minutes
  write: 60, // every private write together, so fresh guests can't multiply replays
  read: 240,
};

const hits = new Map<string, number[]>();

function take(bucket: keyof typeof LIMITS, owner = "") {
  const now = Date.now(), start = now - LIMIT_WINDOW_SECONDS * 1000;
  for (const [key, times] of hits) {
    if (times[times.length - 1] <= start) hits.delete(key);
  }
  const key = `${bucket}:${owner}`;
  const recent = (hits.get(key) ?? []).filter(at => at > start);
  if (recent.length >= LIMITS[bucket]) throw new AccountError("Too many attempts. Wait a few minutes and try again.", 429);
  hits.set(key, [...recent, now]);
}

/** Wrong passwords count the same whether they come from sign-in or from account deletion. */
export function limitPassword(email: string) {
  take("password", email);
}

/** Runs before any Auth call, database call or replay. The overall limit comes first and bounds the per-address keys. */
export function limitAction(action: AccountAction) {
  switch (action.action) {
    case "signout": return; // leaving must always work
    case "history": return take("read");
    case "save": case "exchange": case "claim": case "equip": return take("write");
  }
  take("auth");
  switch (action.action) {
    case "signup": case "forgot": return take("mail", action.email);
    case "verify": case "reset": return take("code", action.email);
    case "signin": return limitPassword(action.email);
    case "delete": return; // the address comes from the verified session, in the handler
  }
}

export function resetLimits() {
  hits.clear();
}
