import type { Progress, Service } from "../../../lib/garage";
import styles from "../Garage.module.css";
import { Medal } from "./Insignia";

// The two records count different things, so each explains its own.
const browser = {
  owner: "This browser",
  empty: (name: string) => `Finish a shift to log ${name}’s first day.`,
  shifts: "Finish a shift to count it here. Replaying the same memos at the same times in one world on one day adds nothing. Skipped days cost nothing.",
  ranked: "Ranked · Confirmed by receipt",
  filings: "A local finish isn’t a filing. Only accepted Depot submissions count. Clean City filing is closed.",
};
const account: typeof browser = {
  owner: "Your account",
  empty: name => `Save a finished shift privately to log ${name}’s first day here.`,
  shifts: "Choose Save privately on a finished shift to count it here. The server replays each one, and the same shift counts once. Shifts kept only in this browser aren’t included.",
  ranked: "Ranked · Confirmed filings",
  filings: "A private save isn’t a filing. Only accepted Depot submissions linked to this account count. Clean City filing is closed.",
};

type Owned = { ready: boolean; signedIn: boolean };

export function ServiceRecord({ name, service, ready, signedIn }: { name: string; service?: Service } & Owned) {
  return (
    <section className={styles.service} aria-label={`${name}’s service record`}>
      <div className={styles.line}>
        <h3 className={styles.label}>Service record</h3>
        <span>{ready ? `${service?.shifts ?? 0} ${service?.shifts === 1 ? "shift" : "shifts"}` : "—"}</span>
      </div>
      {!ready ? <p>Service record unavailable.</p> : !service ? <p>{(signedIn ? account : browser).empty(name)}</p> : (
        <p>
          Latest · <time dateTime={service.date}>{service.date}</time> · {service.credits.toFixed(2)} credits
          {service.binned !== undefined && <> · {service.binned} binned</>}
          {service.handoffs !== undefined && <> · {service.handoffs} handoffs</>}
        </p>
      )}
    </section>
  );
}

export default function Records({ progress, ready, signedIn }: { progress: Progress } & Owned) {
  const count = progress.medals.filter(medal => medal.earned).length;
  const copy = signedIn ? account : browser;
  return (
    <div id="records" className={styles.records}>
      <section aria-labelledby="shift-log">
        <h2 id="shift-log">Shift log</h2>
        <h3 className={styles.label}>{copy.owner} · Both worlds</h3>
        <dl>
          <div><dt>Completed shifts</dt><dd>{ready ? progress.shifts : "—"}</dd></div>
          <div><dt>Active UTC days</dt><dd>{ready ? progress.days : "—"}</dd></div>
        </dl>
        <p>{copy.shifts}</p>
        <h3 className={styles.label}>{copy.ranked}</h3>
        <dl>
          <div><dt>Distinct filings</dt><dd>{ready ? progress.filings : "—"}</dd></div>
          <div><dt>Ranked UTC days</dt><dd>{ready ? progress.filedDays : "—"}</dd></div>
        </dl>
        <p>{copy.filings}</p>
      </section>
      <section aria-labelledby="medals">
        <div className={styles.line}>
          <h2 id="medals">Medals</h2>
          <span className={styles.label}>{ready ? `${count} of ${progress.medals.length} earned` : "Record unavailable"}</span>
        </div>
        <ul>
          {progress.medals.map(medal => (
            <li key={medal.id} data-earned={medal.earned}>
              <Medal earned={medal.earned} />
              <div>
                <strong>{medal.name}</strong>
                <p>{medal.requirement}</p>
              </div>
              <div className={styles.stamp}>
                {ready && (medal.earned ? "Earned" : "Locked")}
                <span>{ready ? medal.current : "—"} / {medal.goal}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
