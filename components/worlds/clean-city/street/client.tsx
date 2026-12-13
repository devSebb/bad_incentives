"use client";

/** What the browser can do and what the viewer asked for, shared by the street test and the city map. */
import { Component, useSyncExternalStore, type ReactNode } from "react";

const MOTION_QUERY = "(prefers-reduced-motion: reduce)";
function subscribeMotion(onChange: () => void) {
  const query = window.matchMedia(MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const motionReduced = () => window.matchMedia(MOTION_QUERY).matches;
export const useReducedMotion = () => useSyncExternalStore(subscribeMotion, motionReduced, () => false);

function subscribeVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}
const pageVisible = () => document.visibilityState !== "hidden";
export const usePageVisible = () => useSyncExternalStore(subscribeVisibility, pageVisible, () => true);

const noSubscription = () => () => {};
let webgl2: boolean | undefined;
/**
 * Three.js draws with WebGL2 only, so a WebGL1-only browser gets the plan without trying the canvas.
 * Checked once per page, with a throwaway context that is released straight away.
 */
function webgl2Available(): boolean {
  if (webgl2 === undefined) {
    try {
      const context = document.createElement("canvas").getContext("webgl2");
      webgl2 = context !== null;
      context?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      webgl2 = false;
    }
  }
  return webgl2;
}
/** Null on the server and while hydrating, then whether this browser can draw the 3D scene. */
export const useWebgl2 = () => useSyncExternalStore<boolean | null>(noSubscription, webgl2Available, () => null);

/** Catches a scene that fails to load or draw; its owner then shows the flat plan. */
export class LoadBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("Street scene failed to load", error);
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
