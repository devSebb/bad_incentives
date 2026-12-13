import Link from "next/link";
import styles from "./AccountLink.module.css";

/** Sits beside the Garage link in both mastheads. Phones show the badge; its name is always there to be read out. */
export default function AccountLink() {
  return (
    <Link href="/account" prefetch={false} className={styles.link}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
        <circle cx="8" cy="5.2" r="2.9" />
        <path d="M2.6 14c.5-3 2.6-4.4 5.4-4.4s4.9 1.4 5.4 4.4" />
      </svg>
      <span>Account</span>
    </Link>
  );
}
