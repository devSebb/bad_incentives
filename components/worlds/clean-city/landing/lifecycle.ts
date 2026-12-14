/**
 * The landing → shift lifecycle as a pure reducer. The caller supplies each run's date,
 * so the reducer never reads a clock and stays fully testable. A restart is a new start:
 * it recomputes the date (the caller passes a fresh one) and bumps runKey to remount the shift.
 */
export type CityPhase =
  | { readonly phase: "landing" }
  | { readonly phase: "shift"; readonly date: string; readonly runKey: number };

export type CityPhaseAction =
  | { readonly type: "begin"; readonly date: string }
  | { readonly type: "restart"; readonly date: string }
  | { readonly type: "exit" };

export const LANDING_PHASE: CityPhase = { phase: "landing" };

export function reduceCityPhase(state: CityPhase, action: CityPhaseAction): CityPhase {
  switch (action.type) {
    case "begin":
      return { phase: "shift", date: action.date, runKey: state.phase === "shift" ? state.runKey + 1 : 0 };
    case "restart":
      return state.phase === "shift" ? { phase: "shift", date: action.date, runKey: state.runKey + 1 } : state;
    case "exit":
      return LANDING_PHASE;
  }
}
