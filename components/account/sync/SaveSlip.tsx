import Link from "next/link";
import { useId } from "react";
import type { Outcome } from "./store";
import styles from "./SavePrivately.module.css";

export type SaveSlipProps = {
  signedIn: boolean;
  /** This browser already has a private guest log. */
  guest: boolean;
  saving: boolean;
  outcome: Outcome | null;
  /** False while a filing is being sent or recorded, when leaving could lose it. */
  canLeave: boolean;
  onSave: () => void;
};

/** Says where a private save goes before it is made, and what became of it after. */
export default function SaveSlip({ signedIn, guest, saving, outcome, canLeave, onSave }: SaveSlipProps) {
  const hint = useId();
  const settled = !!outcome && !outcome.retry;
  const label = saving ? "Saving…" : !outcome ? "Save privately"
    : outcome.ok ? "Saved privately ✓" : outcome.retry ? "Try again" : "Can’t be saved";
  return (
    <section className={styles.slip} aria-label="Private log">
      <div className={styles.row}>
        <b>Private log <span>{signedIn ? "Your account" : "Guest"}</span></b>
        {/* Never disabled outright, so the keyboard keeps its place while this works. */}
        <button type="button" aria-describedby={hint} aria-disabled={saving || settled}
          onClick={() => { if (!saving && !settled) onSave(); }}>{label}</button>
      </div>
      <p id={hint}>
        Optional. Sends only this shift’s day and memos to {signedIn ? "your account’s private log" : "a private guest log on the server"}.
        {signedIn ? " Your account’s Garage counts these, not the shifts kept in this browser." : " This browser’s Garage stays separate."}
        {" "}It isn’t a ranked filing.
      </p>
      <p role="status" data-failed={!!outcome && !outcome.ok}>{outcome?.text}</p>
      {!signedIn && (
        <p>
          A guest log expires after 30 days unless you link it.{" "}
          {canLeave && (
            <Link href="/account" prefetch={false}>
              {guest || outcome?.ok ? "Link it to an account" : "Sign in instead"} <span aria-hidden="true">→</span>
            </Link>
          )}
        </p>
      )}
    </section>
  );
}
