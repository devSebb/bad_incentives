"use client";

import {
  Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent,
} from "react";
import type { FleetFrame } from "../../../../lib/worlds/clean-city/fleet";
import CityPlan from "./CityPlan";
import {
  CITY_LOOK, STREET_LOOK, ZOOM_STEP, createGesture, createMapCamera, gestureLook, keyLook, reachOf, resolveLook, streetFlat,
  zoomLook, type Look, type Reach, type Size,
} from "./camera";
import { LoadBoundary, usePageVisible, useReducedMotion, useWebgl2 } from "./client";
import { createPlayhead, type Pace } from "./playhead";
import type { CityFeed } from "./StreetScene";
import styles from "./CityMap.module.css";

// WebGL code loads on the client only, after the page is up.
const StreetScene = lazy(() => import("./StreetScene"));

export type CityMapProps = {
  /** The engine's newest frame. A new object for each tick; never changed afterwards. */
  frame: FleetFrame;
  /** Whether new frames are coming. False settles on this frame and stops drawing. */
  playing: boolean;
  /** Playback speed: a new frame every 250 / speed ms. */
  speed: number;
  className?: string;
  /** Called once, when the map can be watched: the 3D city has drawn, or the plan has taken its place. */
  onReady?: () => void;
};

/** A canvas to frame before the real one is measured, and on the server. */
const GUESS: Size = { width: 900, height: 620 };
const OPENING = { flat: streetFlat(GUESS), size: GUESS };
/** The print fades out over the first 3D frames, then goes. Matches `.print`. */
const FADE_MS = 500;

const listNames = (names: readonly string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

export function describeMap(frame: FleetFrame): string {
  const names = frame.robots.map(r => r.name);
  return `A model Mediterranean town: Old Town, Café Row, Market Square, Central Station, the Municipal Yard and Fountain Gardens. ${names.length} sweepers are out: ${listNames(names)}. Painted lines mark the wards, and there is a bin with a charging point at each end of the boulevard.`;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** What has happened so far, from the frame itself, for browsers that only get the plan. */
export const outcomeText = (frame: FleetFrame) =>
  `So far ${plural(frame.handoffs, "handoff")}, ${frame.binned} binned, ${plural(frame.cups.length, "cup")} still out.`;

const icon = { width: 18, height: 18, viewBox: "0 0 18 18", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

/** Zoom out, zoom in, and one button between the whole city and the working streets. */
export function MapControls({ reach, onZoom, onFit }: { reach: Reach; onZoom: (factor: number) => void; onFit: () => void }) {
  // A button that has reached its limit keeps focus, so it is marked rather than disabled.
  return (
    <div className={styles.controls} role="group" aria-label="Map view">
      <button type="button" aria-label="Zoom out" title="Zoom out" aria-disabled={!reach.canZoomOut} onClick={() => reach.canZoomOut && onZoom(1 / ZOOM_STEP)}>
        <svg {...icon}><path d="M4 9h10" /></svg>
      </button>
      <button type="button" aria-label="Zoom in" title="Zoom in" aria-disabled={!reach.canZoomIn} onClick={() => reach.canZoomIn && onZoom(ZOOM_STEP)}>
        <svg {...icon}><path d="M4 9h10M9 4v10" /></svg>
      </button>
      <button type="button" className={styles.fit} onClick={onFit}>
        {reach.whole
          ? <><svg {...icon}><path d="M7 2.5V7H2.5M11 2.5V7h4.5M7 15.5V11H2.5M11 15.5V11h4.5" /></svg>Street</>
          : <><svg {...icon}><path d="M2.5 6.5v-4h4M11.5 2.5h4v4M15.5 11.5v4h-4M6.5 15.5h-4v-4" /></svg>Whole city</>}
      </button>
    </div>
  );
}

/**
 * The living city, the same on the landing page and in the shift. It draws whatever frames its parent
 * hands it and never steps, scores or stores anything itself.
 *
 * The server sends the town as a print on the same framing. The 3D model loads over it; where WebGL is
 * missing or fails, the print stays, keeps up with the frames and states the outcome in words. Zooming,
 * panning and fitting work on either, paused or running.
 */
export default function CityMap({ frame, playing, speed, className, onReady }: CityMapProps) {
  const [playhead] = useState(() => createPlayhead(frame));
  const [camera] = useState(() => createMapCamera());
  const [gesture] = useState(createGesture);
  const [size, setSize] = useState<Size | null>(null);
  const [look, setLook] = useState<Look>(STREET_LOOK);
  const [failed, setFailed] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [faded, setFaded] = useState(false);
  const [inView, setInView] = useState(true);
  const map = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);

  const reducedMotion = useReducedMotion();
  const visible = usePageVisible();
  const webgl = useWebgl2();
  const flat = webgl === false || failed;
  const ready = flat || drawn;
  const watched = visible && inView;
  const running = playing && watched;

  // Read while drawing, so a change of speed or a pause never rebuilds the scene.
  const pace = useRef<Pace>({ speed, playing: running, smooth: !reducedMotion });
  useLayoutEffect(() => {
    pace.current = { speed, playing: running, smooth: !reducedMotion };
  }, [speed, running, reducedMotion]);
  const readPace = useCallback(() => pace.current, []);
  const city = useMemo<CityFeed>(() => ({ playhead, camera, pace: readPace }), [playhead, camera, readPace]);

  // Nobody watching: the scene gets no frames, so it draws none. It picks up at the newest one on return.
  useLayoutEffect(() => {
    if (watched) playhead.push(frame);
  }, [playhead, frame, watched]);

  // The camera moves outside React. The print and the buttons follow it here.
  useEffect(() => camera.subscribe(() => setLook(camera.get())), [camera]);

  useLayoutEffect(() => {
    const element = map.current;
    if (!element) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      if (width > 0 && height > 0) setSize(s => (s && s.width === width && s.height === height ? s : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Off screen, the map draws nothing.
  useEffect(() => {
    const element = map.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      const entry = entries.at(-1);
      if (entry) setInView(entry.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const told = useRef(false);
  useEffect(() => {
    if (!ready || told.current) return;
    told.current = true;
    onReady?.();
  }, [ready, onReady]);

  useEffect(() => {
    if (!drawn || flat) return;
    const timer = window.setTimeout(() => setFaded(true), reducedMotion ? 0 : FADE_MS);
    return () => window.clearTimeout(timer);
  }, [drawn, flat, reducedMotion]);

  // A trackpad pinch arrives as ctrl + wheel. A plain wheel is the page's, and is left alone.
  useEffect(() => {
    const element = surface.current;
    if (!element || !size) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const box = element.getBoundingClientRect(), pixels = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      const at = [event.clientX - box.left - size.width / 2, size.height / 2 - (event.clientY - box.top)] as const;
      camera.set(zoomLook(camera.get(), size, Math.exp(-Math.max(-60, Math.min(60, pixels)) * 0.01), at), false);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [camera, size]);

  const local = (event: ReactPointerEvent<HTMLDivElement>): [number, number] => {
    const box = event.currentTarget.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // Transfer implicit touch capture from the canvas/SVG before the first move. Transferring
    // mid-drag would bubble a lost-capture event from the child and cancel the pinch.
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.down(event.pointerId, ...local(event));
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const step = gesture.move(event.pointerId, ...local(event));
    if (!step || !size) return;
    camera.set(gestureLook(camera.get(), size, step), false);
  };
  // Also how a touch ends when the browser takes it to scroll the page.
  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => gesture.up(event.pointerId);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!size || event.altKey || event.ctrlKey || event.metaKey) return;
    const next = keyLook(camera.get(), size, event.key);
    if (!next) return;
    event.preventDefault();
    camera.set(next, true);
  };

  const canvas = size ?? GUESS, reach = reachOf(look, canvas);
  const zoom = (factor: number) => camera.set(zoomLook(camera.get(), canvas, factor), true);
  const fit = () => camera.set(reachOf(camera.get(), canvas).whole ? STREET_LOOK : CITY_LOOK, true);

  const onSceneError = useCallback(() => setFailed(true), []);
  const onSceneReady = useCallback(() => setDrawn(true), []);
  // Kept as one element, so a new frame re-renders this component but never the canvas.
  const scene = useMemo(() => webgl && !failed && (
    <div className={styles.scene}>
      <LoadBoundary onError={onSceneError}>
        <Suspense fallback={null}>
          <StreetScene city={city} reducedMotion={reducedMotion} playing={running} onError={onSceneError} onReady={onSceneReady} />
        </Suspense>
      </LoadBoundary>
    </div>
  ), [webgl, failed, city, reducedMotion, running, onSceneError, onSceneReady]);

  const motionMs = (flat || !drawn) && running && !reducedMotion && frame.time > 0 ? 250 / Math.max(speed, 0.1) : 0;
  return (
    <div ref={map} className={className ? `${styles.map} ${className}` : styles.map} role="group" aria-label="City map" tabIndex={0}
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Plus - 0" data-view={flat ? "plan" : drawn ? "scene" : "loading"} onKeyDown={onKeyDown}>
      <div ref={surface} className={styles.view} role="img" aria-label={describeMap(frame)} data-pan={reach.canPan}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
        onLostPointerCapture={event => { if (event.target === event.currentTarget) onPointerEnd(event); }}>
        {scene}
        {(flat || !faded) && (
          <div className={styles.print} data-shown={ready && !flat ? "false" : "true"}>
            <CityPlan frame={frame} view={size && { flat: resolveLook(look, size), size }} opening={OPENING} motionMs={motionMs} />
          </div>
        )}
      </div>
      {flat && <p className={styles.note}><b>Plan view.</b> <span>This browser can’t draw the 3D city. {outcomeText(frame)}</span></p>}
      {webgl && !ready && <p className={styles.note} role="status">Building the city…</p>}
      {/* Does nothing without scripts, so it only appears with them. */}
      {webgl !== null && <MapControls reach={reach} onZoom={zoom} onFit={fit} />}
    </div>
  );
}
