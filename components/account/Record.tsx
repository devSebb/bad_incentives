import Link from "next/link";
import type { SubmitEvent } from "react";
import type { Profile } from "../../lib/account/types";
import { Medal } from "../garage/bay/Insignia";
import type { Session, SessionView } from "./session";
import { Confirm, Failure, Field, Submit } from "./fields";
import Log from "./Log";
import { originalPlayer } from "./player";
import styles from "./Account.module.css";

type Props = { view: SessionView; session: Pick<Session, "send" | "refresh"> };

const plural = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;

/** Two steps, both asked for: prove the old filings are this browser's, then link the guest session for good. */
function GuestShifts({ view, session, email, found }: Props & { email: string; found: boolean }) {
  function exchange(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const player = originalPlayer(); // Read only now, and only to send.
    if (player) void session.send({ action: "exchange", player });
    else void session.refresh(); // Cleared since this was drawn. Drawing it again says there's nothing to bring.
  }

  function claim(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void session.send({ action: "claim", confirm: true });
  }

  if (view.account?.guest) {
    return (
      <form key="claim" className={styles.panel} onSubmit={claim}>
        <h3>Link guest shifts</h3>
        <p>Only link shifts you played. Anyone using this browser can link unclaimed guest shifts, even after you sign out.</p>
        <Confirm>Link them to {email}. This can’t be undone or moved to another account.</Confirm>
        <Failure view={view} act="claim" />
        <Submit view={view} act="claim" working="Linking…">Link guest shifts</Submit>
      </form>
    );
  }
  if (found) {
    return (
      <form key="exchange" className={styles.panel} onSubmit={exchange}>
        <h3>Bring earlier filings</h3>
        <p>
          If this browser filed ranked shifts before you had an account, the server can check they’re its own. A matching
          nickname isn’t enough. Public results don’t change.
        </p>
        <Confirm>These are my filings. Check this browser once. If interrupted, retry before signing out or the session expires. Link within 30 days.</Confirm>
        <Failure view={view} act="exchange" />
        <Submit view={view} act="exchange" working="Checking…">Find filed shifts</Submit>
      </form>
    );
  }
  return (
    <section className={styles.panel}>
      <h3>Guest shifts</h3>
      <p>Nothing to link from this browser. Shifts you save while signed in go straight to this log.</p>
    </section>
  );
}

function DeleteAccount({ view, session, email }: Props & { email: string }) {
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    void session.send({ action: "delete", password, confirm: true });
  }
  return (
    <details className={styles.danger}>
      <summary>Delete this account</summary>
      <form onSubmit={submit}>
        <p>
          This removes the private log, medals and saved looks, and signs you out everywhere. Past public results stay on
          their boards. Guest shifts you linked can’t be linked again. This browser’s Garage isn’t touched.
        </p>
        {/* Tells a password manager which password to offer. */}
        <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
        <Field label="Current password" name="password" type="password" autoComplete="current-password" />
        <Confirm>Delete {email} and its private records for good.</Confirm>
        <Failure view={view} act="delete" />
        <Submit view={view} act="delete" working="Deleting…" tone="danger">Delete account</Submit>
      </form>
    </details>
  );
}

/** A signed-in player's private record. `found` says only that this browser has an old filing identity, never what it is. */
export default function PlayerRecord({ view, session, email, profile, found }: Props & { email: string; profile: Profile | null; found: boolean }) {
  const progress = profile?.progress;
  const looks = progress ? Object.keys(progress.looks).length : 0;
  return (
    <>
      <div className={styles.sheet} data-view="record">
        <section className={styles.plate} aria-label="Signed-in account">
          <div className={styles.identity}>
            <div>
              <p className={styles.label}>Signed in</p>
              <h2 data-focus tabIndex={-1}>{email}</h2>
            </div>
            <button type="button" className={styles.secondary} aria-disabled={view.busy !== null}
              onClick={() => void session.send({ action: "signout" })}>Sign out</button>
          </div>
          {progress ? (
            <div className={styles.totals}>
              <section>
                <h3 className={styles.label}>All logged shifts</h3>
                <dl>
                  <div><dt>Distinct shifts</dt><dd>{progress.shifts}</dd></div>
                  <div><dt>Active UTC days</dt><dd>{progress.days}</dd></div>
                </dl>
              </section>
              <section>
                <h3 className={styles.label}>Ranked · Confirmed filings</h3>
                <dl>
                  <div><dt>Distinct filings</dt><dd>{progress.filings}</dd></div>
                  <div><dt>Ranked UTC days</dt><dd>{progress.filedDays}</dd></div>
                </dl>
              </section>
            </div>
          ) : <p className={styles.empty}>Your private record couldn’t be read just now. Reload the page to try again.</p>}
        </section>
        <div className={styles.side}>
          {/* A new address is a new person: start every confirmation again. */}
          <GuestShifts key={email} view={view} session={session} email={email} found={found} />
          <section className={styles.panel}>
            <h3>Robot looks</h3>
            <p>{looks ? `${plural(looks, "saved look")}. ` : "No saved looks yet. "}They belong to this account, not to this browser.</p>
            <Link href="/garage" prefetch={false}>Open the Garage <span aria-hidden="true">→</span></Link>
          </section>
        </div>
      </div>
      {profile && (
        <div className={styles.records}>
          <Log key={email} profile={profile} view={view} session={session} />
          <section aria-label="Account medals">
            <div className={styles.line}>
              <h2>Medals</h2>
              <span className={styles.label}>
                {profile.progress.medals.filter(medal => medal.earned).length} of {profile.progress.medals.length} earned
              </span>
            </div>
            <ul className={styles.medals}>
              {profile.progress.medals.map(medal => (
                <li key={medal.id} data-earned={medal.earned}>
                  <Medal earned={medal.earned} />
                  <div><strong>{medal.name}</strong><p>{medal.requirement}</p></div>
                  <span className={styles.label}>{medal.earned ? "Earned" : `${medal.current} / ${medal.goal}`}</span>
                </li>
              ))}
            </ul>
            <p className={styles.hint}>Counted from this account’s log, apart from the Garage medals in this browser.</p>
          </section>
        </div>
      )}
      <DeleteAccount key={email} view={view} session={session} email={email} />
    </>
  );
}
