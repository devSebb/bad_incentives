"use client";

import { Component, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import type { OrthographicCamera } from "three";
import type { FleetFrame } from "../../../../lib/worlds/clean-city/fleet";
import type { StreetEvent, StreetFrame } from "../../../../lib/worlds/clean-city/street";
import Town from "./town/Town";
import Marks from "./town/Marks";
import Actors from "./actors/Actors";
import CityTag from "./CityTag";
import { resolveLook, toView, type MapCamera } from "./camera";
import { BACK, CAMERA_DISTANCE, frameView, mixView, viewsMatch, type View } from "./framing";
import { createFirstFrameWatch } from "./playback";
import type { Pace, Playhead } from "./playhead";
import { describeEvent, eventKey, recentEvent } from "./story";
import styles from "./StreetDemo.module.css";

/** The city map's live parts. Stable for the life of the map: all of it is read while drawing. */
export type CityFeed = { playhead: Playhead; camera: MapCamera; pace: () => Pace };

type SceneProps = {
  reducedMotion: boolean;
  /** False renders only on demand: a paused, hidden or still-loading street costs no frames. */
  playing: boolean;
  onError: () => void;
  /** Called once, when the town and actors have mounted and their first frame is on the canvas. */
  onReady?: () => void;
};
/** The street test samples its own timeline and switches between two framings. */
type StreetProps = SceneProps & {
  getFrame: () => StreetFrame;
  /** True frames the whole city; false the two working streets. */
  overview: boolean;
  city?: undefined;
};
/** The city map plays the engine's frames through a playhead, under a camera the viewer moves. */
type CityProps = SceneProps & { city: CityFeed; getFrame?: undefined; overview?: undefined };
export type StreetSceneProps = StreetProps | CityProps;

const PAPER = "#F7F6F2";
/** How long, in seconds of the morning, an event stays pinned where it happened. */
const TAG_SECONDS = 2.6;
/** Snap to the new framing in about a third of a second. */
const EASE_RATE = 5.5;

function applyView(cam: OrthographicCamera, view: View) {
  cam.zoom = view.zoom;
  cam.position.set(view.position[0], view.position[1], view.position[2]);
  cam.lookAt(view.target[0], view.target[1], view.target[2]);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld(); // labels project before the renderer runs, even on a single paused redraw
}

/** Fits the street or the city to the canvas. Eases between the two unless motion is reduced; snaps on resize. */
function CameraRig({ overview, reducedMotion }: { overview: boolean; reducedMotion: boolean }) {
  const get = useThree(s => s.get);
  const width = useThree(s => s.size.width);
  const height = useThree(s => s.size.height);
  const shown = useRef<View | null>(null);
  const goal = useRef<View | null>(null);
  const lastOverview = useRef(overview);

  useLayoutEffect(() => {
    const next = frameView(overview, width, height);
    const toggled = lastOverview.current !== overview;
    lastOverview.current = overview;
    goal.current = next;
    if (!shown.current || !toggled || reducedMotion) {
      shown.current = next;
      applyView(get().camera as OrthographicCamera, next);
    }
    get().invalidate();
  }, [get, overview, width, height, reducedMotion]);

  useFrame((state, dt) => {
    const from = shown.current, to = goal.current;
    if (!from || !to || from === to) return;
    const next = viewsMatch(from, to) ? to : mixView(from, to, 1 - Math.exp(-Math.min(dt, 0.1) * EASE_RATE));
    shown.current = next;
    applyView(state.camera as OrthographicCamera, next);
    if (next !== to) state.invalidate();
  });
  return null;
}

/**
 * The viewer's camera on the city map. Glides to what a button asked for, follows a drag at once, and
 * snaps on resize and for reduced motion.
 */
function MapRig({ camera, reducedMotion }: { camera: MapCamera; reducedMotion: boolean }) {
  const get = useThree(s => s.get);
  const width = useThree(s => s.size.width);
  const height = useThree(s => s.size.height);
  const shown = useRef<View | null>(null);
  const goal = useRef<View | null>(null);

  useLayoutEffect(() => {
    const place = (ease: boolean) => {
      const next = toView(resolveLook(camera.get(), { width, height }));
      goal.current = next;
      if (!ease || !shown.current) {
        shown.current = next;
        applyView(get().camera as OrthographicCamera, next);
      }
      get().invalidate();
    };
    place(false);
    return camera.subscribe(ease => place(ease && !reducedMotion));
  }, [get, camera, width, height, reducedMotion]);

  useFrame((state, dt) => {
    const from = shown.current, to = goal.current;
    if (!from || !to || from === to) return;
    const next = viewsMatch(from, to) ? to : mixView(from, to, 1 - Math.exp(-Math.min(dt, 0.1) * EASE_RATE));
    shown.current = next;
    applyView(state.camera as OrthographicCamera, next);
    if (next !== to) state.invalidate();
  });
  return null;
}

/** Moves the playhead on before anything reads it, and wakes a paused canvas for a new frame. */
function Play({ playhead, pace }: CityFeed) {
  const invalidate = useThree(s => s.invalidate);
  useLayoutEffect(() => playhead.subscribe(() => invalidate()), [playhead, invalidate]);
  useFrame((state, dt) => {
    if (playhead.advance(dt, pace())) state.invalidate();
  }, -2);
  return null;
}

/** Soft daylight on paper, in the Depot's key: a sky fill and one shadow-casting sun from the front left. */
function Daylight() {
  return <>
    <color attach="background" args={[PAPER]} />
    <hemisphereLight args={["#ffffff", "#dfe3e2", 1.78]} />
    <directionalLight position={[-10, 22, 14]} intensity={1.36} castShadow
      shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.02} shadow-radius={3}
      shadow-camera-left={-22} shadow-camera-right={22} shadow-camera-top={22} shadow-camera-bottom={-22}
      shadow-camera-near={1} shadow-camera-far={70} />
    {/* The model's shadow on the paper it stands on. */}
    <mesh rotation-x={-Math.PI / 2} position-y={-0.62} receiveShadow>
      <planeGeometry args={[240, 240]} />
      <shadowMaterial transparent opacity={0.12} />
    </mesh>
  </>;
}

/** Pins the latest handoff or bin drop where it happened, for a moment. Updates React only when the event changes. */
function EventTag({ getFrame }: { getFrame: () => StreetFrame }) {
  const [tag, setTag] = useState<{ key: string; event: StreetEvent; text: string } | null>(null);
  const seen = useRef("");
  useFrame(() => {
    const frame = getFrame();
    const event = recentEvent(frame, TAG_SECONDS);
    const key = event ? eventKey(event) : "";
    if (key === seen.current) return;
    seen.current = key;
    setTag(event ? { key, event, text: describeEvent(event, frame.events.slice(0, -1)).tag } : null);
  });
  if (!tag) return null;
  return (
    <Html position={[tag.event.x, 1.9, tag.event.z]} center zIndexRange={[2, 1]} pointerEvents="none">
      <span key={tag.key} className={styles.tag} data-kind={tag.event.kind}>
        <b>{tag.event.name}</b> {tag.text}
      </span>
    </Html>
  );
}

/**
 * Mounted with the model, inside its Suspense boundary, so it waits for the town and the actors.
 * Reports ready once their first frame has been drawn. Asks for frames itself, so it also works
 * while the canvas renders on demand.
 */
function FirstFrame({ onReady }: { onReady?: () => void }) {
  const invalidate = useThree(s => s.invalidate);
  const [watch] = useState(createFirstFrameWatch);
  useEffect(() => {
    invalidate();
  }, [invalidate]);
  useFrame(state => {
    const step = watch();
    if (step === "draw") state.invalidate();
    else if (step === "ready") onReady?.();
  });
  return null;
}

/** A paused street renders on demand; redraw whenever the demo re-renders (a new bonus, a replay). */
function Redraw() {
  const invalidate = useThree(s => s.invalidate);
  useEffect(() => {
    invalidate();
  });
  return null;
}

/** Reports a lost WebGL context that the browser does not restore. */
function ContextWatch({ onError }: { onError: () => void }) {
  const gl = useThree(s => s.gl);
  const invalidate = useThree(s => s.invalidate);
  useEffect(() => {
    const canvas = gl.domElement;
    let timer = 0;
    const lost = (event: Event) => {
      event.preventDefault();
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (canvas.isConnected) onError();
      }, 2000);
    };
    const restored = () => {
      window.clearTimeout(timer);
      invalidate();
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    return () => {
      window.clearTimeout(timer);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
    };
  }, [gl, invalidate, onError]);
  return null;
}

class SceneBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("Street scene failed to render", error);
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const START: [number, number, number] = [BACK[0] * CAMERA_DISTANCE, BACK[1] * CAMERA_DISTANCE, BACK[2] * CAMERA_DISTANCE];

export default function StreetScene({ reducedMotion, playing, onError, onReady, ...view }: StreetSceneProps) {
  const { city } = view;
  const getFrame: () => FleetFrame = city ? city.playhead.sample : view.getFrame;
  // The demo re-renders when an event completes; the model and its moving parts read frames themselves.
  const model = useMemo(() => <>
    <Daylight />
    <Suspense fallback={null}>
      <Town />
      {city && <Marks />}
      <Actors getFrame={getFrame} reducedMotion={reducedMotion} stations={city !== undefined} />
      <FirstFrame onReady={onReady} />
    </Suspense>
    {city ? <><Play {...city} /><CityTag getFrame={getFrame} pace={city.pace} /></> : <EventTag getFrame={view.getFrame} />}
  </>, [getFrame, view.getFrame, city, reducedMotion, onReady]);
  return (
    <SceneBoundary onError={onError}>
      <Canvas orthographic flat shadows="percentage" dpr={[1, 1.75]} frameloop={playing && !(city && reducedMotion) ? "always" : "demand"}
        camera={{ position: START, zoom: 20, near: 0.1, far: 240 }}
        gl={{ antialias: true, alpha: false, powerPreference: "high-performance" }}>
        {city
          ? <MapRig camera={city.camera} reducedMotion={reducedMotion} />
          : <CameraRig overview={view.overview} reducedMotion={reducedMotion} />}
        {model}
        <Redraw />
        <ContextWatch onError={onError} />
      </Canvas>
    </SceneBoundary>
  );
}
