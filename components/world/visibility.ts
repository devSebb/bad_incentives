import { TICKS_PER_SECOND, type Robot, type SimState } from "../../lib/sim/types";

/** Stable tie-breaks prevent a cluster at the loading bay from hiding the
 * entire fleet under identical notes. The engine retains its exact thoughts. */
export function canShowThought(state: SimState, robot: Robot, max: number) {
  const age = state.tick - robot.thoughtTick;
  if (!robot.thought || age < 0 || age >= 4 * TICKS_PER_SECOND) return false;
  let rank = 0;
  for (const other of state.robots) {
    if (!other.thought || other.thoughtTick > state.tick ||
      other.thoughtTick < robot.thoughtTick ||
      (other.thoughtTick === robot.thoughtTick && other.id >= robot.id)) continue;
    if (++rank >= max || Math.hypot(robot.pos.x-other.pos.x,robot.pos.y-other.pos.y) < 2.8) return false;
  }
  return true;
}
