"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import CityMap from "../street/CityMap";
import { attractActive, createExample, wantsMotion, type ExampleScheduler, type Intent } from "./attract";
import { clockText, eventText } from "./story";
import styles from "../CityLanding.module.css";

const MOTION_QUERY = "(prefers-reduced-motion: reduce)";
function subscribeMotion(onChange: () => void) {
  const query = window.matchMedia(MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const motionReduced = () => window.matchMedia(MOTION_QUERY).matches;

function subscribeVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}
const pageHidden = () => document.visibilityState === "hidden";

const noSubscription = () => () => {};
const serverFalse = () => false;

const ANIMATION_FRAMES: ExampleScheduler = {
  request: callback => requestAnimationFrame(callback),
  cancel: id => cancelAnimationFrame(id),
};

function PlayIcon({ playing }: { playing: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      {playing
        ? <path d="M4 2.5v9M10 2.5v9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        : <path d="M4 2.2v9.6L11.8 7z" fill="currentColor" />}
    </svg>
  );
}

/**
 * The hero's living city: the real engine on a sample morning, unscored. It owns the example's four
 * updates a second, so the rest of the landing renders once.
 */
export default function ExampleFigure() {
  const figure = useRef<HTMLElement>(null);
  const [example] = useState(createExample);
  const [intent, setIntent] = useState<Intent>("auto");
  const [inView, setInView] = useState(true);
  const snapshot = useSyncExternalStore(example.subscribe, example.getSnapshot, example.getSnapshot);
  const reducedMotion = useSyncExternalStore(subscribeMotion, motionReduced, serverFalse);
  const hidden = useSyncExternalStore(subscribeVisibility, pageHidden, serverFalse);
  const mounted = useSyncExternalStore(noSubscription, () => true, serverFalse);

  const wanted = wantsMotion({ intent, reducedMotion });
  const running = attractActive({ intent, inView, hidden, reducedMotion });

  useEffect(() => (running ? example.run(ANIMATION_FRAMES) : undefined), [example, running]);

  // Off screen, the example stops: no steps and no drawing.
  useEffect(() => {
    const element = figure.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      const entry = entries.at(-1);
      if (entry) setInView(entry.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <figure className={styles.heroArt} ref={figure}>
      <div className={styles.mapBox}>
        <div className={styles.map}><CityMap frame={snapshot.frame} playing={running} speed={1} /></div>
      </div>
      <figcaption className={styles.artCaption}>
        <span className={styles.artNote}>
          <span className={styles.mono}>Example morning, unscored</span>
          <span className={styles.artEvent}><time>{clockText(snapshot.tick)}</time> {eventText(snapshot.frame.events.at(-1))}</span>
        </span>
        <span className={styles.readout}>
          <span className={styles.stat}>Handoffs <b>{snapshot.handoffs}</b></span>
          <span className={styles.stat} data-kind="bin">Binned <b>{snapshot.binned}</b></span>
        </span>
        {/* Does nothing without scripts, so it only appears with them. */}
        {mounted && (
          <button type="button" className={styles.playToggle} aria-label={wanted ? "Pause the example" : "Play the example"}
            onClick={() => setIntent(wanted ? "pause" : "play")}>
            <PlayIcon playing={wanted} /><span>{wanted ? "Pause" : "Play"}</span>
          </button>
        )}
      </figcaption>
    </figure>
  );
}
