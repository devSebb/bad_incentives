"use client";

import { useCallback, useEffect, useState } from "react";
import Hud from "@/components/hud/Hud";
import { createSim, issueMemo, step } from "@/lib/sim";
import { TICKS_PER_SECOND } from "@/lib/sim/types";

const TICKS_PER_SECOND_AT_1X = TICKS_PER_SECOND / 2;

export default function HudDevPage() {
  const [run, setRun] = useState(0);
  const [sim, setSim] = useState(() => createSim(42, "running"));
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
  const getState = useCallback(() => sim, [sim]);
  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      for (let i = 0; i < speed; i++) step(sim);
    }, 1000 / TICKS_PER_SECOND_AT_1X);
    return () => window.clearInterval(timer);
  }, [sim, speed, paused]);
  return <main style={{ minHeight: "100dvh", background: "#f7f6f2" }}>
    <Hud key={run} getState={getState} paused={paused} speed={speed} onSpeed={setSpeed} onPause={setPaused}
      onMemo={inc => issueMemo(sim, inc)} onSubmit={async () => ({ error: "Preview only. Scores are not submitted from the HUD lab." })}
      onRestart={() => { setSim(createSim(42, "running")); setRun(i => i + 1); setPaused(false); setSpeed(1); }} />
  </main>;
}
