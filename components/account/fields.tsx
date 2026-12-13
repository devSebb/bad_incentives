import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import type { SessionView } from "./session";
import styles from "./Account.module.css";

type Act = NonNullable<SessionView["busy"]>;

export function Field({ label, hint, ...input }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      <input id={id} required aria-describedby={hint ? `${id}-hint` : undefined} {...input} />
      {hint && <p id={`${id}-hint`} className={styles.hint}>{hint}</p>}
    </div>
  );
}

/** A required tick, so nothing permanent happens on a single press. */
export function Confirm({ children }: { children: ReactNode }) {
  return <label className={styles.confirm}><input type="checkbox" name="confirm" required /><span>{children}</span></label>;
}

/** Stays focusable while it works; the session ignores a second press. */
export function Submit({ view, act, working, tone, children }: {
  view: SessionView; act: Act; working: string; tone?: "danger"; children: ReactNode;
}) {
  return (
    <button type="submit" className={styles.primary} data-tone={tone} aria-disabled={view.busy !== null}>
      {view.busy === act ? working : children}
    </button>
  );
}

/** The message for a failed action, beside the form that sent it. */
export function Failure({ view, act }: { view: SessionView; act: Act }) {
  return view.error?.action === act ? <p role="alert" className={styles.warning}>{view.error.text}</p> : null;
}
