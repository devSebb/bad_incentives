import type { MouseEvent, SubmitEvent } from "react";
import type { AuthAction } from "../../lib/account/types";
import type { Session, SessionView, Step } from "./session";
import { Failure, Field, Submit } from "./fields";
import styles from "./Account.module.css";

const INBOX = "http://127.0.0.1:56424"; // The isolated local stack's Mailpit. Accounts don't open anywhere else.

type Link = [step: Step, label: string];
const steps: Record<Step, {
  title: string; note: string; button: string; working: string;
  code?: boolean; password?: "current" | "new"; links: Link[];
}> = {
  signin: {
    title: "Sign in", note: "Open your private log, medals and saved robot looks.",
    button: "Sign in", working: "Signing in…", password: "current",
    links: [["signup", "Create an account"], ["forgot", "Forgot your password?"]],
  },
  signup: {
    title: "Create an account", note: "Start with an email address. You choose a password when you enter the code sent to it.",
    button: "Send a code", working: "Sending…",
    links: [["signin", "Sign in instead"], ["verify", "I have a code"]],
  },
  verify: {
    title: "Finish your account", note: "Enter the six-digit code and choose a password. This also signs you in.",
    button: "Confirm and sign in", working: "Checking…", code: true, password: "new",
    links: [["signup", "Get another code"], ["signin", "Back to sign in"]],
  },
  forgot: {
    title: "Reset your password", note: "Ask for a six-digit code, then use it to choose a new password.",
    button: "Send a code", working: "Sending…",
    links: [["reset", "I have a code"], ["signin", "Back to sign in"]],
  },
  reset: {
    title: "Choose a new password", note: "Changing it signs you out everywhere. Sign in again afterwards.",
    button: "Change password", working: "Changing…", code: true, password: "new",
    links: [["forgot", "Get another code"], ["signin", "Back to sign in"]],
  },
};

/**
 * What each form sends. A password goes only with a sign-in, or with the code that proves the address: asking for a
 * code never carries one, so nobody can set the password of an address they can't read.
 */
export function actionFor(step: Step, data: FormData): AuthAction {
  const value = (name: string) => String(data.get(name) ?? "");
  const email = value("email").trim(), code = value("code").replace(/\s/g, ""), password = value("password");
  switch (step) {
    case "signin": return { action: step, email, password };
    case "signup":
    case "forgot": return { action: step, email };
    case "verify":
    case "reset": return { action: step, email, code, password };
  }
}

/** Every way in. Inputs are uncontrolled, so a password lives only in its field and goes when the form does. */
export default function Door({ view, session }: { view: SessionView; session: Pick<Session, "send" | "go"> }) {
  const { step, email } = view;
  const { title, note, button, working, code, password, links } = steps[step];

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void session.send(actionFor(step, new FormData(event.currentTarget)));
  }

  function go(event: MouseEvent<HTMLButtonElement>, next: Step) {
    // Carry a typed address to the next step.
    const typed = new FormData(event.currentTarget.form!).get("email");
    session.go(next, typeof typed === "string" ? typed.trim() : "");
  }

  // Coming from another step, focus goes to the first thing left to fill in.
  const first = { "data-focus": true };
  return (
    <form key={step} className={styles.form} onSubmit={submit}>
      <h2>{title}</h2>
      <p className={styles.note}>{note}</p>
      <Field label="Email" name="email" type="email" autoComplete="username" maxLength={254} defaultValue={email}
        hint={step === "signup" ? "Use a made-up address, such as crew@example.com." : undefined}
        {...(!email || !(code || password) ? first : {})} />
      {code && (
        <Field label="Six-digit code" name="code" inputMode="numeric" autoComplete="one-time-code" spellCheck={false}
          pattern="\s*(\d\s*){6}" title="Six digits" className={styles.code} {...(email ? first : {})} />
      )}
      {password && (
        <Field label={password === "new" ? "New password" : "Password"} name="password" type="password"
          autoComplete={`${password}-password`} {...(password === "new" && { minLength: 10, hint: "At least 10 characters." })}
          {...(email && !code ? first : {})} />
      )}
      <Failure view={view} act={step} />
      <Submit view={view} act={step} working={working}>{button}</Submit>
      <div className={styles.links}>
        {links.map(([next, label]) => <button type="button" key={next} onClick={event => go(event, next)}>{label}</button>)}
      </div>
      <aside className={styles.inbox} aria-label="Test inbox">
        <p>
          <strong>Local test build.</strong> Codes go to a test inbox on this computer, never to a real mailbox.
        </p>
        <a href={INBOX} target="_blank" rel="noreferrer">Open the test inbox <span aria-hidden="true">↗</span></a>
      </aside>
    </form>
  );
}
