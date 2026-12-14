"use client";

import { Suspense, lazy, useEffect, useReducer, useRef } from "react";
import type { WorldExperienceProps } from "../registry";
import CityLanding from "./CityLanding";
import { LANDING_PHASE, reduceCityPhase } from "./landing/lifecycle";
import { shiftDate } from "./landing/date";
import styles from "./CityLanding.module.css";

// Loaded on Begin, so the landing never waits for the shift's code.
const CityShift = lazy(() => import("./shift/CityShift"));

/** Shown while the shift's code loads. */
export function ShiftLoading() {
  return <p role="status" className={styles.loading}>Opening the streets…</p>;
}

export default function CityExperience({ world, worldSelector }: WorldExperienceProps) {
  const [state, dispatch] = useReducer(reduceCityPhase, LANDING_PHASE);
  const shiftRef = useRef<HTMLDivElement>(null);
  const beginRef = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);

  const onBegin = () => {
    dispatch({ type: "begin", date: shiftDate() });
    window.scrollTo({ top: 0 });
  };
  const onRestart = () => {
    dispatch({ type: "restart", date: shiftDate() });
    window.scrollTo({ top: 0 });
  };
  const onExit = () => {
    returning.current = true;
    dispatch({ type: "exit" });
    window.scrollTo({ top: 0 });
  };

  // Focus follows the phase change: the shift container on Begin/restart, the Begin button on exit.
  useEffect(() => {
    if (state.phase === "shift") {
      shiftRef.current?.focus({ preventScroll: true });
      return;
    }
    if (returning.current) {
      returning.current = false;
      beginRef.current?.focus({ preventScroll: true });
    }
  }, [state]);

  if (state.phase === "landing") {
    return <CityLanding onBegin={onBegin} worldSelector={worldSelector} beginRef={beginRef} />;
  }
  return (
    <div ref={shiftRef} tabIndex={-1} aria-label={`${world.name} shift`}>
      <Suspense fallback={<ShiftLoading />}>
        <CityShift key={state.runKey} date={state.date} onRestart={onRestart} onExit={onExit} />
      </Suspense>
    </div>
  );
}
