import type { Change, WorldId } from "../../lib/garage";
import SavePrivately from "../account/sync/SavePrivately";
import type { ShiftReward } from "./integration/shift";
import GarageLink from "./GarageLink";
import styles from "./ShiftReceipt.module.css";

const localLabel = {
  saved: "Shift saved in this browser",
  duplicate: "Repeat shift · already counted",
  blocked: "Storage unavailable · shift not saved",
  damaged: "Garage record damaged · shift not saved",
  invalid: "Shift not counted in the Garage",
};
const rankedLabel = {
  saved: "Ranked filing counted",
  duplicate: "Ranked filing already counted",
  blocked: "Storage unavailable · filing not counted here",
  damaged: "Garage record damaged · filing not counted here",
  invalid: "Unverified receipt · filing not counted here",
};
const counted = (change: Change) => change.status === "saved" || change.status === "duplicate";

/**
 * This browser's own record is read-only here: only the live stage can supply a completion or a filing. Below it, and
 * apart from it, is the offer to save the same shift privately.
 */
export default function ShiftReceipt({ world, reward, submitting }: { world: WorldId; reward?: ShiftReward; submitting?: boolean }) {
  const { local, ranked, shift } = reward ?? {};
  const progress = ranked && counted(ranked) ? ranked.progress : local && counted(local) ? local.progress : null;
  const next = progress && [...progress.paints, ...progress.pins, ...progress.medals].find(item => !item.earned);
  const unlocked = [...(local?.unlocked ?? []), ...(ranked?.unlocked ?? [])];
  const canLeave = !submitting && !reward?.savingFiling;
  return <div className={styles.receipt} data-world={world}>
    <aside aria-label="Garage progress" aria-live="polite">
      <div className={styles.row}>
        <b>{local ? localLabel[local.status] : "Saving local shift…"}</b>
        {local && canLeave && <GarageLink world={world} />}
      </div>
      {reward?.savingFiling && <p>Saving ranked filing…</p>}
      {ranked && <p>{rankedLabel[ranked.status]}</p>}
      {unlocked.length > 0 && <p className={styles.earned}>Unlocked: {unlocked.join(" · ")}</p>}
      {next && <p>Next: <b>{next.name}</b> ({next.current}/{next.goal}) · {next.requirement}</p>}
      {progress && !next && <p>All Garage goals reached.</p>}
    </aside>
    {shift && <SavePrivately shift={shift} canLeave={canLeave} />}
  </div>;
}
