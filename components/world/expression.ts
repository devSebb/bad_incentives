import type { Mood, Robot } from "../../lib/sim/types";

/** Screen faces: the sim's own Mood plus cosmetic readings derived from existing robot fields. */
export type Expression=Mood|"charging"|"worried"|"wince";
export const LOW_BATTERY=20;

/**
 * Picks the face to draw. Pure and read-only: it never writes to the robot or the state, so it cannot touch a
 * scored value. `reaction` is the sign of a still-playing reward reaction (0 when none); `damagedTick` is the
 * tick of this robot's latest damaged delivery seen by the renderer (-1 if none).
 * Priority: stranded › damage wince › reward reaction › charging › low battery › the sim's mood.
 * Low battery while heading to a charger keeps the sim's "tired" face; it is already acting on it.
 */
export function expression(r:Pick<Robot,"mood"|"activity"|"battery"|"lastDeltaTick">,reaction:number,damagedTick=-1):Expression {
  if(r.mood==="stranded"||r.activity==="stranded")return "stranded";
  if(reaction<0&&damagedTick>=0&&damagedTick===r.lastDeltaTick)return "wince";
  if(reaction>0)return "happy";
  if(reaction<0)return "fined";
  if(r.activity==="charging")return "charging";
  if(r.battery<LOW_BATTERY&&r.activity!=="toCharger")return "worried";
  return r.mood;
}

/** Faces whose eyes are already shut or crossed skip the blink. */
export const blinks=(e:Expression)=>e!=="stranded"&&e!=="charging"&&e!=="wince";
