import type { Filing } from "../../../hud/player";
import type { Contest } from "../../../../lib/worlds/catalog";
import { receiptMatches } from "../../depot/filing";

/** The server's limit, counted after it trims and NFKC-normalises the name (app/api/runs). The server decides. */
export const NICKNAME_MAX = 20;

export const NAME_NEEDED = "Add a nickname to file this shift.";
export const UNCONFIRMED = "Filing could not be confirmed for this shift.";
export const NETWORK_ERROR = "Network error. Try again.";
const REFUSED = "Could not file your shift.";

/** Integer with comma grouping and a real minus sign. No Intl, so server and client agree. */
export function formatInteger(value: number): string {
  const digits = String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return value < 0 ? `\u2212${digits}` : digits;
}

export type FilingOutcome = { kind: "filed"; rank: number } | { kind: "error"; message: string };

/**
 * A receipt confirms this shift only if it echoes this contest, carries a real rank, and the server's replayed
 * score (`profit` on the wire, for every world) is the score these results showed.
 */
export function filingOutcome(contest: Contest, score: number, filing: Filing): FilingOutcome {
  if (typeof filing !== "object" || filing === null) return { kind: "error", message: UNCONFIRMED };
  if (filing.error !== undefined) {
    return { kind: "error", message: typeof filing.error === "string" && filing.error.trim() ? filing.error : REFUSED };
  }
  const { rank, profit } = filing;
  if (!receiptMatches(contest, filing) || typeof rank !== "number" || !Number.isSafeInteger(rank) || rank < 1 || profit !== score) {
    return { kind: "error", message: UNCONFIRMED };
  }
  return { kind: "filed", rank };
}
