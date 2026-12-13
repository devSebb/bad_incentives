import Link from "next/link";
import type { ReactNode } from "react";
import type { WorldId } from "../../../lib/garage";
import { CLEAN_CITY, DEPOT, worldPath } from "../../../lib/worlds/catalog";
import styles from "../Garage.module.css";

function Brand() {
  return (
    <div className={styles.brand}>
      <svg width="30" height="30" viewBox="0 0 32 30" fill="currentColor" aria-hidden="true">
        <path d="M15 8V5l4-2M3 27h26" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" fill="none" />
        <circle cx="20" cy="3" r="2" />
        <rect x="3" y="7" width="26" height="17" rx="5" />
        <path d="M11 14v3m10-3v3" stroke="var(--background)" strokeWidth="5" strokeLinecap="round" />
      </svg>
      <span>Goal Diggers</span>
    </div>
  );
}

/** The static shell offers both exits until the URL identifies the fleet. */
export default function Sheet({ world, children }: { world?: WorldId; children?: ReactNode }) {
  const game = world === "clean-city" ? CLEAN_CITY : DEPOT;
  const back = <Link href={worldPath(game)} prefetch={false}>← Back to {game.name}</Link>;
  return (
    <main className={styles.sheet}>
      <header className={styles.mast}>
        <Brand />
        <Link href="/account" prefetch={false}>Account</Link>
        {world ? <><a href="#medals">Medals ↓</a>{back}</> : (
          <>
            <Link href="/" prefetch={false}>Depot</Link>
            <Link href="/clean-city" prefetch={false}>Clean City</Link>
          </>
        )}
      </header>
      <div className={styles.title}>
        <h1>Robot <em>Garage</em></h1>
        {world && (
          <nav aria-label="Select fleet" className={styles.fleets}>
            {[DEPOT, CLEAN_CITY].map(fleet => (
              <Link key={fleet.id} href={`/garage?world=${fleet.id}`} replace scroll={false}
                prefetch={false} aria-current={world === fleet.id ? "page" : undefined}>
                {fleet.name}
              </Link>
            ))}
          </nav>
        )}
      </div>
      {children ?? (
        <>
          <p>Inspect the fleet, try on liveries and check your medals. Fittings never change a score.</p>
          <noscript>Enable JavaScript to open this browser’s service records and fit a robot.</noscript>
        </>
      )}
      {world && (
        <footer className={styles.footer}>
          <span>Local records stay in this browser. Sign in to use your account’s saved shifts and fittings.</span>
          {back}
        </footer>
      )}
    </main>
  );
}
