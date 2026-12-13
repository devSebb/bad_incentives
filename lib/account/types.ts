// Shared with the browser. Types only, plus the error the server layers throw. No secrets or server imports.
import type { Completion, Look, Progress, WorldId } from "../garage/model";
import type { Contest } from "../worlds/catalog";

export type HistoryItem = {
  contest: Contest;
  score: number;
  ranked: boolean;
  firstFiled: boolean;
  cases: string[];
  savedAt: string;
};

/** `history` is one page of at most 20 distinct shifts, newest first. `total` counts every distinct shift. */
export type Profile = { progress: Progress; history: HistoryItem[]; total: number };

export type AccountState = {
  available: boolean;
  email: string | null; // a confirmed account only
  guest: boolean; // a valid, unclaimed private guest session is present
  profile: Profile | null; // that account only
  /** Added by the browser client from the X-GD-Context header. Never in a body. */
  context?: string;
};

/** No password yet: it is chosen in `verify`, by whoever can read the address's mail. */
export type SignUpAction = { action: "signup"; email: string };
export type SignInAction = { action: "signin"; email: string; password: string };
export type VerifyAction = { action: "verify"; email: string; code: string; password: string };
export type ForgotAction = { action: "forgot"; email: string };
export type ResetAction = { action: "reset"; email: string; code: string; password: string };
export type SignOutAction = { action: "signout" };
export type DeleteAction = { action: "delete"; password: string; confirm: true };
export type AuthAction =
  | SignUpAction | SignInAction | VerifyAction | ForgotAction | ResetAction | SignOutAction | DeleteAction;

export type SaveAction = { action: "save"; contest: Contest; memos: Completion["memos"] };
/** The only action that carries the original `gd.player` value. */
export type ExchangeAction = { action: "exchange"; player: string };
export type ClaimAction = { action: "claim"; confirm: true };
export type EquipAction = { action: "equip"; world: WorldId; name: string; look: Look };
/** `offset` is a multiple of 20. */
export type HistoryAction = { action: "history"; offset: number };
/** Handled by `accountData`. The auth owner handles every `AuthAction`. */
export type DataAction = SaveAction | ExchangeAction | ClaimAction | EquipAction | HistoryAction;

export type AccountAction = AuthAction | DataAction;

/** Every successful POST. Every failure is a non-2xx `AccountFailure`. */
export type AccountResponse = AccountState & { message?: string };
export type AccountFailure = { error: string };

/** `message` is safe to show a player. Anything else that is thrown is not, and must be mapped to a plain 500. */
export class AccountError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AccountError";
    this.status = status;
  }
}
