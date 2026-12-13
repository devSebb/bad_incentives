"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { DEFAULT_POLICY, LEVERS, MAX_NOTCH, type CityPolicy } from "../../../lib/worlds/clean-city/types";
import { BENCH_POLICIES, barShare, benchOutcome, formatCredits, moveText, optionText, presetFor, withNotch } from "./landing/bench";
import styles from "./CityLanding.module.css";

/** Set any pay and see Olive's opening choice. Nothing is scored or filed. */
export default function CityBench({ onBegin }: { onBegin: () => void }) {
  const [policy, setPolicy] = useState<CityPolicy>(DEFAULT_POLICY);
  const preset = presetFor(policy);
  const outcome = useMemo(() => benchOutcome(policy), [policy]);
  // The recharge preference is not a credit rate. Olive starts every shift fully charged.
  const priced = outcome.options.filter(option => option.label !== "recharge");

  return (
    <div className={styles.bench}>
      <div className={styles.benchPay}>
        <fieldset className={styles.benchPolicies}>
          <legend className={styles.mono}>Start from</legend>
          {BENCH_POLICIES.map(entry => (
            <label key={entry.id} className={styles.benchPolicy} data-checked={entry === preset}>
              <input type="radio" name="city-bench-policy" value={entry.id} checked={entry === preset}
                onChange={() => setPolicy(entry.policy)} />
              <span className={styles.benchPolicyLabel}>{entry.label}</span>
              <span className={styles.benchPolicyNote}>{entry.note}</span>
            </label>
          ))}
        </fieldset>
        <div className={styles.benchLevers} role="group" aria-label="Levers">
          {LEVERS.map(lever => (
            <div key={lever.id} className={styles.benchLever}>
              <label htmlFor={`city-bench-${lever.id}`}>{lever.label}</label>
              <output htmlFor={`city-bench-${lever.id}`}>{policy[lever.id]}</output>
              <input id={`city-bench-${lever.id}`} type="range" min={0} max={MAX_NOTCH} step={1} value={policy[lever.id]}
                aria-valuetext={`${policy[lever.id]} of ${MAX_NOTCH}`}
                onChange={event => setPolicy(withNotch(policy, lever.id, event.currentTarget.valueAsNumber))} />
            </div>
          ))}
        </div>
      </div>

      <div className={styles.benchResult}>
        <p className={styles.mono}>Olive’s opening choice · 09:00</p>
        <p className={styles.benchResultHead} aria-live="polite">{outcome.chosen && moveText(outcome.chosen)}</p>
        <ul className={styles.benchOptions} aria-label="Olive’s opening options">
          {outcome.options.map(option => option.label === "recharge" ? (
            <li key={option.label}><span>{optionText(option)}</span><span>Battery full</span></li>
          ) : (
            <li key={option.label} data-chosen={option.chosen}>
              <span>{optionText(option)}{option.chosen && <span className={`${styles.benchPick} ${styles.mono}`}> Olive&apos;s pick</span>}</span>
              <span className={styles.benchCredits}>{formatCredits(option.value)}</span>
              <i aria-hidden="true" style={{ "--share": barShare(option, priced) } as CSSProperties} />
            </li>
          ))}
        </ul>
        <p className={styles.benchUnit}>Credits per simulated minute, on the sample day. The highest wins.</p>
        <button type="button" className={styles.begin} onClick={onBegin}>Begin shift <span aria-hidden="true">→</span></button>
      </div>
    </div>
  );
}
