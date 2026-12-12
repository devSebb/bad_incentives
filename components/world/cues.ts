import type { SimEventKind, SimState } from "../../lib/sim/types";
import { cardWidth, COMPACT_TOP, isCompact, SIDE_PANEL_MIN_WIDTH } from "./framing";

export type Cue="pickup"|"delivered"|"damaged"|"splash"|"stranded"|"rainStart"|"rainEnd";
export const CUE_FOR:Partial<Record<SimEventKind,Cue>>={
  pickup:"pickup",delivered:"delivered",deliveredDamaged:"damaged",dumped:"splash",
  stranded:"stranded",rainStart:"rainStart",rainEnd:"rainEnd",
};
/** Events more than this many ticks old when first seen stay silent (a resumed tab never bursts). */
export const CUE_STALE_TICKS=6;
/** At most this many distinct cues per frame, so 3× speed stays calm. */
export const MAX_CUES_PER_FRAME=3;

export type CueCursor={state:SimState|null;maxId:number;tick:number};
export const createCueCursor=():CueCursor=>({state:null,maxId:-1,tick:-1});
const NONE:readonly Cue[]=[];

/**
 * Returns the cues for events not yet seen, each event at most once. A new state, the tick going backwards
 * or the first call seeds the cursor at the newest event so old events never play. The cursor always advances,
 * even when disabled (muted, attract, not interactive), so turning sound on never replays a backlog.
 * Reads `s` only.
 */
export function selectCues(cursor:CueCursor,s:SimState,enabled:boolean):readonly Cue[] {
  if(cursor.state!==s||s.tick<cursor.tick){
    cursor.state=s;cursor.tick=s.tick;
    cursor.maxId=s.events.reduce((m,e)=>Math.max(m,e.id),-1);
    return NONE;
  }
  cursor.tick=s.tick;
  let out:Cue[]|undefined;
  for(const e of s.events){
    if(e.id<=cursor.maxId)continue;
    cursor.maxId=e.id;
    const cue=CUE_FOR[e.kind];
    if(!enabled||!cue||s.tick-e.tick>CUE_STALE_TICKS)continue;
    out??=[];
    if(out.length<MAX_CUES_PER_FRAME&&!out.includes(cue))out.push(cue);
  }
  return out??NONE;
}

/** Sound is a game-only feature: the interactive World during a scored shift, never the hero or /dev/world. */
export const soundAllowed=(interactive:boolean,s:Pick<SimState,"phase">)=>interactive&&s.phase!=="attract";

/**
 * The toggle's CSS anchor in px, mirroring World.module.css (safe-area insets are zero here):
 *  desktop  top = --edge, right = --edge + right-rail width + 10px  (just left of the rail, level with its top)
 *  compact  top = COMPACT_TOP + 8, right = 9 + tracked-card width + 8px  (in the free band, left of the pinned card)
 *  phone    top = COMPACT_TOP + 8, right = 9px  (no pinned card below 600px)
 */
export function soundAnchor(width:number) {
  const edge=Math.min(28,Math.max(12,width*.0165)),rail=Math.min(276,Math.max(224,width*.185));
  if(!isCompact(width))return {top:edge,right:edge+rail+10};
  return {top:COMPACT_TOP+8,right:width<SIDE_PANEL_MIN_WIDTH?9:9+cardWidth(width)+8};
}
