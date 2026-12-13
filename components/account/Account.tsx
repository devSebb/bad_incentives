"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { CLEAN_CITY, DEPOT, worldPath } from "../../lib/worlds/catalog";
import Door from "./Door";
import { hasOriginalPlayer, watchPlayer } from "./player";
import PlayerRecord from "./Record";
import { BLANK, createSession, type Session, type SessionView } from "./session";
import styles from "./Account.module.css";

function Mark() {
  return (
    <svg width="30" height="30" viewBox="0 0 32 30" fill="currentColor" aria-hidden="true">
      <path d="M15 8V5l4-2M3 27h26" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      <circle cx="20" cy="3" r="2" />
      <rect x="3" y="7" width="26" height="17" rx="5" />
      <path d="M11 14v3m10-3v3" stroke="var(--background)" strokeWidth="5" strokeLinecap="round" />
    </svg>
  );
}

function GuestPlay() {
  return (
    <section className={styles.guest} aria-label="Play as a guest">
      <p><strong>You don’t need an account.</strong> Both worlds, ranked Depot filing and the Garage work without one.</p>
      <div>
        {[DEPOT, CLEAN_CITY].map(world => (
          <Link key={world.id} href={worldPath(world)} prefetch={false}>Play {world === DEPOT ? "the Depot" : world.name} <span aria-hidden="true">→</span></Link>
        ))}
      </div>
    </section>
  );
}

function Terms({ guest }: { guest: boolean }) {
  return (
    <section className={styles.side} aria-label="What an account keeps">
      {guest && (
        <div className={styles.panel} data-tone="waiting">
          <h3>Guest shifts waiting</h3>
          <p>This browser has a private guest session. Sign in, then choose to link it. An unlinked session expires after 30 days.</p>
        </div>
      )}
      <div className={styles.panel}>
        <h3>What an account keeps</h3>
        <dl className={styles.terms}>
          <div><dt>Private log</dt><dd>Finished shifts you choose to save, from either world. The server replays each one. Nothing uploads by itself.</dd></div>
          <div><dt>Totals and medals</dt><dd>Private shifts and confirmed filings, counted separately.</dd></div>
          <div><dt>Robot looks</dt><dd>Saved with the account, not with one browser.</dd></div>
          <div><dt>Earlier filings</dt><dd>Once signed in, link shifts this browser filed. A nickname never proves they’re yours.</dd></div>
        </dl>
      </div>
    </section>
  );
}

/** Everything on the page for a given state. Also the static shell, so it must be true before anyone is known. */
export function AccountPage({ view, session, found }: {
  view: SessionView; session: Pick<Session, "send" | "go" | "refresh">; found: boolean;
}) {
  const { account, problem, busy, notice } = view;
  const email = account?.email;
  const state = email ? "Private" : account ? account.available ? "Optional" : "Unavailable" : problem ? "Offline" : "Checking…";
  return (
    <main className={styles.page}>
      <header className={styles.mast}>
        <div className={styles.brand}><Mark /><span>Goal Diggers</span></div>
        <nav aria-label="Game">
          <Link href="/" prefetch={false}>Depot</Link>
          <Link href="/clean-city" prefetch={false}>Clean City</Link>
          <Link href="/garage" prefetch={false}>Garage</Link>
        </nav>
      </header>
      <div className={styles.title}>
        <h1>Player <em>Account</em></h1>
        <span className={styles.label}>{state}</span>
      </div>
      {!email && <GuestPlay />}
      <p role="status" className={styles.notice}>{notice}</p>
      {!account ? (
        <div className={styles.sheet} data-view="wait">
          {problem ? (
            <section className={styles.plate}>
              <h2 data-focus tabIndex={-1}>Accounts can’t be opened right now.</h2>
              <p className={styles.note}>{problem}</p>
              <p className={styles.note}>Private records stay hidden until the server confirms who is signed in.</p>
              <button type="button" className={styles.primary} onClick={() => void session.refresh()}>Try again</button>
            </section>
          ) : (
            <div className={styles.plate}>
              <p className={styles.waiting}>{busy === "signout" ? "Signing out…" : "Checking for an account…"}</p>
              <noscript>
                <p className={styles.note}>Signing in needs JavaScript. Turn it on and reload to open your account.</p>
              </noscript>
            </div>
          )}
        </div>
      ) : email ? (
        <PlayerRecord view={view} session={session} email={email} profile={account.profile} found={found} />
      ) : account.available ? (
        <div className={styles.sheet}>
          <div className={styles.plate}><Door view={view} session={session} /></div>
          <Terms guest={account.guest} />
        </div>
      ) : (
        <div className={styles.sheet} data-view="wait">
          <section className={styles.plate}>
            <h2 data-focus tabIndex={-1}>Accounts aren’t available here.</h2>
            <p className={styles.note}>
              This copy of the game has no account service, or the service isn’t running. Garage progress still saves in
              this browser.
            </p>
            <button type="button" className={styles.secondary} onClick={() => void session.refresh()}>Check again</button>
          </section>
        </div>
      )}
      <footer className={styles.footer}>
        <span>Account and browser records stay separate. Neither changes a score.</span>
        <Link href="/garage" prefetch={false}>Robot Garage →</Link>
      </footer>
    </main>
  );
}

export default function Account() {
  const [session] = useState(() => createSession());
  const view = useSyncExternalStore(session.subscribe, session.getView, () => BLANK);
  const found = useSyncExternalStore(watchPlayer, hasOriginalPlayer, () => false);
  const root = useRef<HTMLDivElement>(null);

  // Next hides this page instead of unmounting it. The cleanup runs then too, and clears everything private.
  useLayoutEffect(() => session.attach(), [session]);

  // Follow the player through a change they made. Never take focus on arrival.
  const { account, problem, step } = view;
  const place = account ? account.email ?? (account.available ? step : "off") : problem ? "problem" : null;
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!place) return;
    // Checking again can end where it started, but the button that asked has been replaced.
    const moved = last.current !== place || document.activeElement === document.body;
    if (last.current && moved) root.current?.querySelector<HTMLElement>("[data-focus]")?.focus();
    last.current = place;
  }, [place]);
  useLayoutEffect(() => () => { last.current = null; }, []);

  return <div ref={root} className={styles.root}><AccountPage view={view} session={session} found={found} /></div>;
}
