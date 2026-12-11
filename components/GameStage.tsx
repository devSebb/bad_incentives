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
import Hud from "@/components/hud/Hud";
import { getPlayerId, type Filing } from "@/components/hud/player";
import Depot from "@/components/landing/Depot";
import Legend from "@/components/world/Legend";
import { createSim, dailySeed, issueMemo, step } from "@/lib/sim";
import { SIM_VERSION, TICKS_PER_SECOND, type Incentives, type SimState } from "@/lib/sim/types";

const World = dynamic(() => import("@/components/world/World"), { ssr: false });

const todayUTC = () => new Date().toISOString().slice(0, 10);

/** If WebGL is unavailable or the renderer throws, keep the page (and the sim/HUD) alive with a fallback. */
class WorldBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("3D world failed to render", error);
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
  const simRef = useRef<SimState>(createSim(1, "attract"));
  useEffect(() => {
    simRef.current = createSim(dailySeed(todayUTC()), "attract");
  }, []);
  const [mode, setMode] = useState<"attract" | "game">("attract");
  const [run, setRun] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
  const [atOpening, setAtOpening] = useState(false);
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

  // Fixed-step loop: TICKS_PER_SECOND × speed ticks per real second, independent of frame rate.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const loop = (t: number) => {
      const dt = Math.min(0.25, (t - last) / 1000);
      last = t;
      if (!pausedRef.current) {
        acc += dt * TICKS_PER_SECOND_AT_1X * speedRef.current;
        let n = 0;
        while (acc >= 1 && n < MAX_STEPS_PER_FRAME) {
          step(simRef.current);
          acc -= 1;
          n++;
        }
        if (n === MAX_STEPS_PER_FRAME) acc = 0;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const startShift = useCallback(() => {
    const d = todayUTC();
    setRunDate(d);
    simRef.current = createSim(dailySeed(d), "running");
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
      const s = simRef.current;
      if (s.phase !== "ended") return { error: "Finish the shift first." };
      try {
        const res = await fetch("/api/runs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nickname, date: runDate, memos: s.memos, player: getPlayerId(), simVersion: SIM_VERSION }),
        });
        const data = (await res.json()) as Filing;
        if (!res.ok) return { error: data.error ?? "Could not file your shift." };
        return data;
      } catch {
        return { error: "Network error. Try again." };
      }
    },
    [runDate],
  );

  const exitGame = useCallback(() => {
    simRef.current = createSim(dailySeed(todayUTC()), "attract");
    setPaused(false);
    setAtOpening(false);
    setSpeed(1);
    setRun((r) => r + 1);
    setMode("attract");
  }, []);

  if (mode === "attract") {
    return (
      <Landing
        renderLanding={renderLanding}
        stage={
          <WorldBoundary key={`a${run}`} fallback={<Depot />}>
            <World getState={getState} interactive={false} />
          </WorldBoundary>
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
        <World getState={getState} interactive />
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
        onExit={exitGame}
        date={runDate}
      />
      <div className="pointer-events-none fixed bottom-[104px] left-[328px] z-[55] hidden origin-bottom-left scale-90 xl:block">
        <Legend />
      </div>
      {atOpening && (
        <div className="pointer-events-none fixed inset-x-0 top-[18%] z-[60] flex justify-center px-4">
          <div className="pointer-events-auto max-w-md rounded-2xl border border-[#DEDBD3] bg-[#F7F6F2]/90 px-6 py-5 text-center shadow-[0_20px_60px_-30px_rgba(23,23,27,0.35)] backdrop-blur">
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#6E6D72]">09:00 · Depot opening</p>
            <p className="mt-2 text-lg leading-snug text-[#17171B]">
              Set your opening incentives. They&apos;re free before the clock starts — every memo after costs $25.
            </p>
            <button
              onClick={() => onPause(false)}
              className="mt-4 rounded-full bg-[#17171B] px-5 py-2.5 text-sm font-medium text-[#F7F6F2] transition hover:scale-[1.03] active:scale-95"
            >
              Open the depot ▶
            </button>
          </div>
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
