import Link from "next/link";
import type { AccountView } from "./store";
import styles from "./GarageOwner.module.css";

const changes = {
  "signed-out": "You’re signed out, so this is the browser’s own Garage. Nothing was copied into it.",
  switched: "A different account is signed in now.",
  offline: "Accounts can’t be reached, so this is the browser’s own Garage.",
};

/** Says whose Garage is open. Looks and records below it always belong to the name shown here. */
export default function GarageOwner({ account, onRetry }: { account: AccountView; onRetry: () => void }) {
  const { status, available, guest, email, change } = account;
  const signedIn = status === "account";
  return (
    <div className={styles.owner} data-owner={status}>
      <p role="status">
        {status === "checking" ? "Opening the records…" : (
          <>
            <strong>{signedIn ? "Your account" : "This browser"}</strong>
            <span>
              {change && <>{changes[change]} </>}
              {signedIn
                ? <><b>{email}</b> · Looks and progress here belong to the account, not this browser.</>
                : guest
                  ? "Looks and progress stay here. Your private guest log is separate."
                  : "Looks and progress stay here."}
            </span>
          </>
        )}
      </p>
      {change === "offline"
        ? <button type="button" onClick={onRetry}>Check again</button>
        : available && (
          <Link href="/account" prefetch={false}>
            {signedIn ? "Open account" : guest ? "Link guest log" : "Sign in"} <span aria-hidden="true">→</span>
          </Link>
        )}
    </div>
  );
}
