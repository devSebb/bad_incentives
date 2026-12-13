"use client";

/**
 * Integration: one deterministic sim drives the 3D world, the hero and the HUD.
 *  attract → the page opens on today's world with robots already working on DEFAULT_INCENTIVES.
 *  Begin   → a fresh, scored sim of today's shift starts PAUSED at 09:00, so the opening policy is free
 *            (memos at tick 0 cost nothing). Press play and the clock runs; every later memo costs $25.
 *  ended   → board meeting; submit sends only the memo log, the server re-simulates it.
 */
import dynamic from "next/dynamic";
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { depotCompletion, saveShift, type ShiftReward } from "./garage/integration/shift";
import { openShift } from "@/components/hud/ForecastModel";
import { ForecastPanel, type ForecastData } from "@/components/hud/ForecastPanel";
import forecastStyles from "@/components/hud/ForecastPanel.module.css";
import Hud from "@/components/hud/Hud";
import styles from "@/components/hud/hud.module.css";
import { getPlayerId, type Filing } from "@/components/hud/player";
import Depot from "@/components/landing/Depot";
import Legend from "@/components/world/Legend";
import { submitFiling } from "@/components/worlds/depot/filing";
import { createStepClock, shouldRunClock } from "@/components/stepClock";
import { createSim, dailySeed, issueMemo, step } from "@/lib/sim";
import { TICKS_PER_SECOND, type Incentives, type SimState } from "@/lib/sim/types";
import { DEPOT, contestFor, type Contest } from "@/lib/worlds/catalog";

const World = dynamic(() => import("@/components/world/World"), { ssr: false });

const todayUTC = () => new Date().toISOString().slice(0, 10);

/** If WebGL is unavailable or the renderer throws, keep the page (and the sim/HUD) alive with a fallback. */
class WorldBoundary extends Component<{ fallback: ReactNode; children: ReactNode; onFail?: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("3D world failed to render", error);
    this.props.onFail?.();
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
const MAX_STEPS_PER_FRAME = 60;
/** Playtest: the old 10 ticks/s was too fast to follow. 1× = 5 ticks/s (6-minute shift), 3× = 2 minutes. */
const TICKS_PER_SECOND_AT_1X = TICKS_PER_SECOND / 2;

type LandingProps = { stage: ReactNode; onBegin: () => void };
type GameStageProps = {
  /** Renders the landing (hero + sections). Receives the live world to place behind the hero, and the begin action. */
  renderLanding: (props: LandingProps) => ReactNode;
};

function Landing({ renderLanding, stage, onBegin }: GameStageProps & LandingProps) {
  return renderLanding({ stage, onBegin });
}

export default function GameStage({ renderLanding }: GameStageProps) {
  // Dates are read on the client only (never during prerender). Each shift freezes its own UTC date at start,
  // so a shift begun before midnight is filed (and its board shown) under the day it was played.
  const [runDate, setRunDate] = useState("");
  const [initialSim] = useState(() => createSim(1, "attract"));
  const simRef = useRef<SimState>(initialSim);
  useEffect(() => {
    // Cache Components replays effects on return from the Garage, preserving the active shift.
    if (simRef.current.phase === "attract") simRef.current = createSim(dailySeed(todayUTC()), "attract");
  }, []);
  const [mode, setMode] = useState<"attract" | "game">("attract");
  const [run, setRun] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
  const [atOpening, setAtOpening] = useState(false);
  const [dayForecast, setDayForecast] = useState<ForecastData | null>(null);
  const onPause = useCallback((pause: boolean) => {
    setPaused(pause);
    if (!pause) setAtOpening(false);
  }, []);
  const speedRef = useRef(speed);
  const pausedRef = useRef(paused);
  useEffect(() => {
    speedRef.current = speed;
    pausedRef.current = paused;
  }, [speed, paused]);

  const getState = useCallback(() => simRef.current, []);

  // The attract demo only runs while the hero is on screen and the tab is visible.
  const [inView, setInView] = useState(true);
  const [hidden, setHidden] = useState(false);
  const [worldFailed, setWorldFailed] = useState(false);
  const onWorldFail = useCallback(() => setWorldFailed(true), []);
  const stageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sync = () => setHidden(document.visibilityState === "hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  // Observed outside the WorldBoundary, so visibility keeps tracking if the 3D world falls back.
  // Without IntersectionObserver, inView keeps its initial true (only the observer ever clears it).
  useEffect(() => {
    if (mode !== "attract" || !stageRef.current || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        const e = entries.at(-1);
        if (e) setInView(e.isIntersecting);
      },
      { threshold: 0 },
    );
    io.observe(stageRef.current);
    return () => io.disconnect();
  }, [mode]);
  const loopOn = shouldRunClock(mode, inView, hidden, worldFailed);
  const contestRef = useRef<Contest | null>(null);
  const shiftRef = useRef(0);
  const onFiled = useRef<ReturnType<typeof saveShift> | null>(null);
  const [reward, setReward] = useState<ShiftReward>();
  // Hiding the route invalidates in-flight requests, not the completed shift or its credit callback.
  const visitRef = useRef(0);
  useEffect(() => () => { visitRef.current += 1; }, []);

  // Fixed-step loop: TICKS_PER_SECOND × speed ticks per real second, independent of frame rate.
  // A fresh clock on each start, so a suspended demo resumes where it stopped with no catch-up.
  useEffect(() => {
    if (!loopOn) return;
    const clock = createStepClock(MAX_STEPS_PER_FRAME);
    let raf = 0;
    const loop = (t: number) => {
      const n = clock.advance(t, pausedRef.current ? 0 : TICKS_PER_SECOND_AT_1X * speedRef.current);
      const sim = simRef.current, before = sim.phase;
      for (let i = 0; i < n; i++) step(sim);
      const closed = depotCompletion(contestRef.current, before, sim);
      if (closed) {
        const shift = shiftRef.current;
        onFiled.current = saveShift(closed, () => shiftRef.current === shift, setReward);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [loopOn]);

  const startShift = useCallback(() => {
    const d = todayUTC();
    const contest = contestFor(DEPOT, d);
    const shift = openShift(d);
    shiftRef.current += 1;
    contestRef.current = contest;
    onFiled.current = null;
    setReward(undefined);
    setRunDate(d);
    simRef.current = shift.sim;
    setDayForecast(shift.forecast);
    setSpeed(2); // 2× = the 3-minute shift the copy promises; 1× is there for players who want to study it
    setPaused(true); // opening policy is set at 09:00 for free
    setAtOpening(true);
    setRun((r) => r + 1);
  }, []);

  const onBegin = useCallback(() => {
    window.scrollTo({ top: 0 });
    startShift();
    setMode("game");
  }, [startShift]);

  // Lock page scroll while the game overlay is up.
  useEffect(() => {
    if (mode !== "game") return;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prev;
    };
  }, [mode]);

  const onMemo = useCallback((inc: Incentives) => issueMemo(simRef.current, inc), []);

  const onSubmit = useCallback(
    async (nickname: string): Promise<Filing> => {
      const s = simRef.current, contest = contestRef.current, shift = shiftRef.current;
      if (s.phase !== "ended" || !contest) return { error: "Finish the shift first." };
      const credit = onFiled.current;
      const visit = visitRef.current;
      const current = () => shiftRef.current === shift && visitRef.current === visit;
      const result = await submitFiling(contest, nickname, s.memos, getPlayerId(), current);
      if (current() && !result.error) void credit?.(result);
      return result;
    },
    [],
  );

  const exitGame = useCallback(() => {
    shiftRef.current += 1;
    contestRef.current = null;
    onFiled.current = null;
    setReward(undefined);
    simRef.current = createSim(dailySeed(todayUTC()), "attract");
    setPaused(false);
    setAtOpening(false);
    setSpeed(1);
    setWorldFailed(false);
    setRun((r) => r + 1);
    setMode("attract");
  }, []);

  if (mode === "attract") {
    return (
      <Landing
        renderLanding={renderLanding}
        stage={
          <div ref={stageRef} style={{ width: "100%", height: "100%" }}>
            <WorldBoundary key={`a${run}`} fallback={<Depot />} onFail={onWorldFail}>
              <World getState={getState} interactive={false} active={loopOn} />
            </WorldBoundary>
          </div>
        }
        onBegin={onBegin}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#F7F6F2]">
      <WorldBoundary
        key={`g${run}`}
        fallback={
          <p className="absolute inset-x-0 top-1/2 text-center font-mono text-xs uppercase tracking-[0.2em] text-[#6E6D72]">
            3D view unavailable in this browser — the shift still runs.
          </p>
        }
      >
        <World getState={getState} interactive className={atOpening ? styles.briefingWorld : undefined} />
      </WorldBoundary>
      <Hud
        key={run}
        getState={getState}
        speed={speed}
        paused={paused}
        onSpeed={setSpeed}
        onPause={onPause}
        onMemo={onMemo}
        onRestart={startShift}
        onSubmit={onSubmit}
        reward={reward}
        onExit={exitGame}
        date={runDate}
      />
      <div className="pointer-events-none fixed bottom-[104px] left-[328px] z-[55] hidden origin-bottom-left scale-90 xl:block">
        <Legend />
      </div>
      {atOpening && dayForecast && (
        <div className={`${forecastStyles.layer} ${styles.openingLayer}`}>
          <ForecastPanel {...dayForecast}>
            <p>Set your opening incentives. Free until the clock starts; each memo after costs $25.</p>
            <button
              onClick={() => onPause(false)}
              className="mt-4 rounded-full bg-[#17171B] px-5 py-2.5 text-sm font-medium text-[#F7F6F2] transition hover:scale-[1.03] active:scale-95"
            >
              Open the depot ▶
            </button>
          </ForecastPanel>
        </div>
      )}
      <button
        onClick={exitGame}
        className="fixed left-[min(232px,calc(100vw-90px))] top-[30px] z-[61] rounded-full border border-[#DEDBD3] bg-[#F7F6F2]/80 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-[#6E6D72] backdrop-blur transition hover:text-[#17171B]"
        aria-label="Leave the shift and return to the story"
      >
        Exit ✕
      </button>
    </div>
  );
}
