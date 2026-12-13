"use client";

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { createStreetRun, sampleStreet, type StreetFrame, type StreetRun } from "../../../../lib/worlds/clean-city/street";
import RobotMark from "../landing/RobotMark";
import { LoadBoundary, usePageVisible, useReducedMotion, useWebgl2 } from "./client";
import {
  BONUS_MAX, BONUS_MIN, BONUS_NOTCHES, advance, atEnd, clampBonus, clockRuns, progressOf, sampleTime, startClock,
  type FrameScheduler,
} from "./playback";
import StreetPlan from "./StreetPlan";
import { BOT_COLOURS, explainChoice, formatSeconds, summarize, type Summary } from "./story";
import styles from "./StreetDemo.module.css";

// WebGL code loads on the client only, after the page is up.
const StreetScene = lazy(() => import("./StreetScene"));

/** "auto" follows the motion preference: play unless motion is reduced. */
type Intent = "auto" | "play" | "pause" | "ended";

const ANIMATION_FRAMES: FrameScheduler = {
  request: tick => requestAnimationFrame(tick),
  cancel: id => cancelAnimationFrame(id),
};

const bonusText = (bonus: number) => (bonus === 0 ? "None" : `+${bonus}`);
const tone = (name: keyof typeof BOT_COLOURS) => ({ "--bot": BOT_COLOURS[name] }) as CSSProperties;

function PlayIcon({ playing }: { playing: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      {playing
        ? <path d="M4 2.5v9M10 2.5v9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        : <path d="M4 2.2v9.6L11.8 7z" fill="currentColor" />}
    </svg>
  );
}

function ReplayIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path d="M2.6 7a4.4 4.4 0 1 0 1.3-3.1" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M3.4 1.2v3.2h3.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The Clean City street test: one morning, two sweepers on the same pay, one
 * bin bonus. Owns playback, pause, the bonus and the framing; the street itself
 * loads on the client. Nothing here is scored, filed or sent anywhere.
 */
export default function StreetDemo() {
  const [run, setRun] = useState<StreetRun>(() => createStreetRun(BONUS_MIN));
  const [summary, setSummary] = useState<Summary>(() => summarize(sampleStreet(run, 0)));
  const [intent, setIntent] = useState<Intent>("auto");
  const [overview, setOverview] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  const [onscreen, setOnscreen] = useState(true);

  const reducedMotion = useReducedMotion();
  const visible = usePageVisible();
  const webglReady = useWebgl2();

  const playing = intent === "auto" ? !reducedMotion : intent === "play";
  const flat = webglReady === false || failed;
  // Autoplay waits for the street to be drawn, so a slow load never plays the opening off screen.
  const running = clockRuns({ playing, visible, onscreen, flat, sceneReady });

  // Playback lives in refs: the clock advances every animation frame, React only hears about completed events.
  const runRef = useRef(run);
  const clock = useRef(0);
  const cache = useRef<{ run: StreetRun; time: number; frame: StreetFrame } | null>(null);
  const shown = useRef({ run, count: summary.count });
  const stage = useRef<HTMLElement>(null);
  const bar = useRef<HTMLElement>(null);
  const drawers = useRef(new Set<() => void>());

  const getFrame = useCallback((): StreetFrame => {
    const current = runRef.current, time = sampleTime(clock.current, current.duration);
    const hit = cache.current;
    if (hit && hit.run === current && hit.time === time) return hit.frame;
    const frame = sampleStreet(current, time);
    cache.current = { run: current, time, frame };
    return frame;
  }, []);

  const publish = useCallback(() => {
    const current = runRef.current;
    bar.current?.style.setProperty("--progress", String(progressOf(clock.current, current.duration)));
    for (const draw of drawers.current) draw();
    const frame = getFrame();
    if (shown.current.run === current && shown.current.count === frame.events.length) return;
    shown.current = { run: current, count: frame.events.length };
    setSummary(summarize(frame));
  }, [getFrame]);

  const register = useCallback((draw: () => void) => {
    drawers.current.add(draw);
    return () => {
      drawers.current.delete(draw);
    };
  }, []);

  const onSceneError = useCallback(() => setFailed(true), []);
  const onSceneReady = useCallback(() => setSceneReady(true), []);

  useEffect(() => {
    if (!running) return;
    return startClock(ANIMATION_FRAMES, dt => {
      const step = advance(clock.current, dt, runRef.current.duration, !reducedMotion);
      clock.current = step.time;
      publish();
      if (step.ended) setIntent("ended");
      return !step.ended;
    });
  }, [running, reducedMotion, publish]);

  // Off screen, the street stops: no clock and no frames.
  useEffect(() => {
    const el = stage.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setOnscreen(entry.isIntersecting), { threshold: 0.05 });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const restart = (next: StreetRun) => {
    runRef.current = next;
    clock.current = 0;
    publish();
  };
  const chooseBonus = (value: number) => {
    const bonus = clampBonus(value);
    if (bonus === runRef.current.bonus) return;
    const next = createStreetRun(bonus);
    setRun(next);
    restart(next);
    if (!reducedMotion) setIntent("play");
  };
  const replay = () => {
    restart(runRef.current);
    setIntent("play");
  };
  const togglePlay = () => {
    if (playing) {
      setIntent("pause");
      return;
    }
    if (atEnd(clock.current, runRef.current.duration)) restart(runRef.current);
    setIntent("play");
  };

  const decisions = useMemo(() => run.opening.map(choice => explainChoice(choice, run.bonus)), [run]);
  const ending = useMemo(() => (flat ? sampleStreet(run, run.duration) : null), [flat, run]);
  const latest = summary.latest;

  let view: ReactNode = null;
  if (flat) {
    view = <StreetPlan getFrame={getFrame} register={register} />;
  } else if (webglReady) {
    view = (
      <LoadBoundary onError={onSceneError}>
        <Suspense fallback={null}>
          <StreetScene getFrame={getFrame} reducedMotion={reducedMotion} playing={running} overview={overview}
            onError={onSceneError} onReady={onSceneReady} />
        </Suspense>
      </LoadBoundary>
    );
  }

  return (
    <main className={styles.page}>
      <header className={styles.mast}>
        <Link href="/" prefetch={false} className={styles.brand}><RobotMark /><span>Goal Diggers</span></Link>
        <p className={`${styles.badge} ${styles.mono}`}><i aria-hidden="true" />Street test · prototype</p>
      </header>

      <div className={styles.layout}>
        <div className={styles.intro}>
          <h1 className={styles.title}>Clean City</h1>
          <p className={styles.pitch}>Two sweepers, the same pay. Watch where each cup really goes.</p>
        </div>

        <section ref={stage} className={styles.stage} aria-label="The street">
          <div className={styles.canvas} role="img"
            aria-label="A model city. Olive sweeps Café Row and Basil sweeps Market Square, either side of the line between them, with a bin at each end.">
            {view}
          </div>
          {!flat && !sceneReady && <p className={styles.loading} role="status">Laying out the street…</p>}
          {flat ? (
            <p className={styles.flatNote}>
              <span className={styles.mono}>Plan view</span>
              {ending && ` This browser can’t draw the 3D street. By the end of this morning: ${ending.handoffs} handoffs, ${ending.binned} binned.`}
            </p>
          ) : (
            <div className={styles.views} role="group" aria-label="View">
              <button type="button" aria-pressed={!overview} onClick={() => setOverview(false)}>Street</button>
              <button type="button" aria-pressed={overview} onClick={() => setOverview(true)}>City</button>
            </div>
          )}
          <div className={styles.progress} aria-hidden="true"><i ref={bar} /></div>
        </section>

        <div className={styles.rail}>
          <div className={styles.score}>
            <dl className={styles.tally}>
              <div data-kind="handoff"><dt className={styles.mono}>Handoffs</dt><dd>{summary.handoffs}</dd></div>
              <div data-kind="bin"><dt className={styles.mono}>Binned</dt><dd>{summary.binned}</dd></div>
            </dl>
            <p className={styles.feed} aria-live="polite" aria-atomic="true">
              {latest ? (
                <span key={latest.key} className={styles.beat} data-kind={latest.kind}>
                  <i aria-hidden="true" style={tone(latest.name)} />
                  <b>{latest.headline}</b>
                  <span>{latest.detail}</span>
                </span>
              ) : (
                <span className={styles.beat} data-kind="idle">
                  <b>The opening: two cups, two sweepers.</b>
                  <span>More follow. Handed off, or binned for good?</span>
                </span>
              )}
            </p>
          </div>

          <div className={styles.bonus}>
            <div className={styles.bonusHead}>
              <label htmlFor="bin-bonus">Bin bonus</label>
              <output htmlFor="bin-bonus" className={styles.bonusValue}>{bonusText(run.bonus)}</output>
            </div>
            <div className={styles.slider} style={{ "--fill": run.bonus / BONUS_MAX } as CSSProperties}>
              <input id="bin-bonus" type="range" min={BONUS_MIN} max={BONUS_MAX} step={1} value={run.bonus}
                aria-valuetext={run.bonus === 0 ? "No bin bonus" : `Bin bonus plus ${run.bonus}`}
                aria-describedby="bin-bonus-hint" onChange={e => chooseBonus(e.currentTarget.valueAsNumber)} />
              <ol className={styles.notches} aria-hidden="true">
                {BONUS_NOTCHES.map(n => <li key={n} data-on={n <= run.bonus}>{n}</li>)}
              </ol>
            </div>
            <p id="bin-bonus-hint" className={styles.hint}>Extra pay for a cup in a bin. Any change replays the same morning.</p>
          </div>

          <div className={styles.transport}>
            <button type="button" onClick={togglePlay}>
              <PlayIcon playing={playing} />{playing ? "Pause" : intent === "pause" ? "Resume" : "Play"}
            </button>
            <button type="button" onClick={replay}><ReplayIcon />Replay</button>
          </div>

          <section className={styles.why} aria-labelledby="street-why">
            <h2 id="street-why" className={styles.mono}>Same pay, their call</h2>
            <p className={styles.whyLead}>Each earns +1 for a cup off their street, plus the bonus if it’s binned, and takes the better pay for the time.</p>
            <ul className={styles.choices}>
              {decisions.map(d => (
                <li key={`${d.name}-${d.cupId}`}>
                  <p className={styles.choiceHead}><i aria-hidden="true" style={tone(d.name)} /><b>{d.name}</b><span>{d.verdict}</span></p>
                  <ul className={styles.options}>
                    {d.options.map(o => (
                      <li key={o.kind} data-chosen={o.chosen}>
                        <span>{o.label}</span>
                        <span className={styles.figures}>+{o.pay} · {formatSeconds(o.seconds)}</span>
                        <span className={styles.bar} aria-hidden="true" style={{ "--share": o.share } as CSSProperties} />
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </main>
  );
}
