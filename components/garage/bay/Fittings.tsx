import type { Look, Progress } from "../../../lib/garage";
import styles from "../Garage.module.css";
import type { fitting } from "./fitting";
import { Lock, PinMark } from "./Insignia";

const finish = {
  factory: "Original fleet colours.",
  signal: "Blue enamel with white racing stripes.",
  founders: "Ivory, brass and an FE plate to mark the competition win.",
  night: "Graphite panels with mint trim.",
  service: "Vermilion with five service stripes.",
};

type FittingsProps = {
  progress: Progress;
  fit: ReturnType<typeof fitting>;
  saving: boolean;
  error: string | null;
  onTry: (look: Look | null) => void;
  onEquip: () => void;
  onRestore: () => void;
};

export default function Fittings({ progress, fit, saving, error, onTry, onEquip, onRestore }: FittingsProps) {
  const { look, paint, pin, locked, changed, status } = fit;
  const state = status === "loading" ? "Loading…" : !fit.canRead ? "Preview only" :
    status === "blocked" ? "Read-only" :
    locked.length ? "Trying on · Locked" : changed ? "Trying on" : "Equipped";
  return (
    <section className={styles.fittings} aria-labelledby="fittings">
      <div className={styles.line}>
        <h2 id="fittings">Fittings</h2>
        <span className={styles.label} role="status">
          {saving ? "Saving…" : state}
        </span>
      </div>
      <fieldset disabled={saving}>
        <legend className={styles.label}>Livery</legend>
        <div className={styles.paints}>
          {progress.paints.map(item => (
            <button type="button" key={item.id} aria-pressed={paint.id === item.id}
              aria-label={item.earned ? item.name : `${item.name}, locked. Try on`}
              onClick={() => onTry(fit.tryOn({ ...look, paint: item.id }))}>
              <span className={styles.sample} style={{ backgroundColor: item.color }} data-paint={item.id}>
                {!item.earned && <i><Lock /></i>}
              </span>
              {item.name}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={saving}>
        <legend className={styles.label}>Accessory</legend>
        <div className={styles.pins}>
          {progress.pins.map(item => (
            <button type="button" key={item.id} aria-pressed={pin.id === item.id}
              aria-label={item.earned ? item.name : `${item.name}, locked. Try on`}
              onClick={() => onTry(fit.tryOn({ ...look, pin: item.id }))}>
              <PinMark id={item.id} />
              {item.name}
              {!item.earned && <i><Lock /></i>}
            </button>
          ))}
        </div>
      </fieldset>
      <div className={styles.notes} aria-live="polite" aria-atomic="true">
        <p><strong>{paint.name}</strong> · {pin.id === "none" ? "No accessory" : pin.name}</p>
        <p>{finish[paint.id]}</p>
        {locked.map(item => (
          <p key={item.id} className={styles.requirement}>
            <Lock /><span>{item.name}: {item.requirement} ({fit.canRead ? item.current : "—"}/{item.goal})</span>
          </p>
        ))}
        {!locked.length && <p>Try any fitting, even locked ones. Looks never affect scores.</p>}
      </div>
      {error && <p role="alert" className={styles.warning}>{error}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.equip} disabled={saving || !fit.canEquip} onClick={onEquip}>
          Equip
        </button>
        <button type="button" disabled={saving || !changed} onClick={() => onTry(null)}>Discard</button>
        <button type="button" disabled={saving || !fit.canRestore} onClick={onRestore}>Restore factory</button>
      </div>
    </section>
  );
}
