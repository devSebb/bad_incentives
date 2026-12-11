"use client";

/**
 * Integration: one deterministic sim drives the 3D world, the hero and the HUD.
 *  attract → the page opens on today's world with robots already working on DEFAULT_INCENTIVES.
 *  Begin   → a fresh, scored sim of today's shift starts PAUSED at 09:00, so the opening policy is free
 *            (memos at tick 0 cost nothing). Press play and the clock runs; every later memo costs $25.
 *  ended   → board meeting; submit sends only the memo log, the server re-simulates it.
 */
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Hud from "@/components/hud/Hud";
import { createSim, dailySeed, issueMemo, step } from "@/lib/sim";
import { TICKS_PER_SECOND, type Incentives, type SimState } from "@/lib/sim/types";

const World = dynamic(() => import("@/components/world/World"), { ssr: false });

const todayUTC = () => new Date().toISOString().slice(0, 10);
const MAX_STEPS_PER_FRAME = 60;

export default function GameStage({
  renderLanding,
}: {
  /** Renders the landing (hero + sections). Receives the live world to place behind the hero, and the begin action. */
  renderLanding: (props: { stage: ReactNode; onBegin: () => void }) => ReactNode;
}) {
  // The date is read on the client only (never during prerender); the attract world switches to today's seed on mount.
  const [date, setDate] = useState("");
  const simRef = useRef<SimState>(createSim(1, "attract"));
  useEffect(() => {
    const d = todayUTC();
    simRef.current = createSim(dailySeed(d), "attract");
    setDate(d); // eslint-disable-line react-hooks/set-state-in-effect -- one-time client-only init
  }, []);
  const [mode, setMode] = useState<"attract" | "game">("attract");
  const [run, setRun] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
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
        acc += dt * TICKS_PER_SECOND * speedRef.current;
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
    simRef.current = createSim(dailySeed(date || todayUTC()), "running");
    setSpeed(1);
    setPaused(true); // opening policy is set at 09:00 for free
    setRun((r) => r + 1);
  }, [date]);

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
    async (nickname: string): Promise<{ rank?: number; error?: string }> => {
      const s = simRef.current;
      if (s.phase !== "ended") return { error: "Finish the shift first." };
      try {
        const res = await fetch("/api/runs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nickname, date: date || todayUTC(), memos: s.memos }),
        });
        const data = (await res.json()) as { rank?: number; error?: string };
        if (!res.ok) return { error: data.error ?? "Could not file your shift." };
        return { rank: data.rank };
      } catch {
        return { error: "Network error. Try again." };
      }
    },
    [date],
  );

  const exitGame = useCallback(() => {
    simRef.current = createSim(dailySeed(date || todayUTC()), "attract");
    setPaused(false);
    setSpeed(1);
    setRun((r) => r + 1);
    setMode("attract");
  }, [date]);

  if (mode === "attract") {
    return <>{renderLanding({ stage: <World key={`a${run}`} getState={getState} interactive={false} />, onBegin })}</>;
  }

  const atOpening = paused && simRef.current.tick === 0 && simRef.current.phase === "running";

  return (
    <div className="fixed inset-0 z-50 bg-[#F7F6F2]">
      <World key={`g${run}`} getState={getState} interactive />
      <Hud
        key={run}
        getState={getState}
        speed={speed}
        paused={paused}
        onSpeed={setSpeed}
        onPause={setPaused}
        onMemo={onMemo}
        onRestart={startShift}
        onSubmit={onSubmit}
      />
      {atOpening && (
        <div className="pointer-events-none fixed inset-x-0 top-[18%] z-[60] flex justify-center px-4">
          <div className="pointer-events-auto max-w-md rounded-2xl border border-[#DEDBD3] bg-[#F7F6F2]/90 px-6 py-5 text-center shadow-[0_20px_60px_-30px_rgba(23,23,27,0.35)] backdrop-blur">
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#6E6D72]">09:00 · Depot opening</p>
            <p className="mt-2 text-lg leading-snug text-[#17171B]">
              Set your opening incentives. They&apos;re free before the clock starts — every memo after costs $25.
            </p>
            <button
              onClick={() => setPaused(false)}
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
