import type { Parcel, RobotActivity, SimState } from "../../lib/sim/types";
import { TICKS_PER_SECOND } from "../../lib/sim/types";

export const DISPLAY_TPS = TICKS_PER_SECOND / 2;
export const districtTone = { near: "#cfac85", hill: "#8da9bd" } as const;

export function batteryReading(value:number){
  const charge=Math.min(100,Math.max(0,value));
  return {lit:Math.ceil(charge/20),color:charge<15?"#f34d42":charge<40?"#ffae32":"#67d99a"};
}

export function cargoLabel(parcel?:Parcel){
  return parcel?`Parcel #${parcel.id} · $${parcel.value} · ${parcel.fragile?"fragile":"standard"}${parcel.damaged?" · damaged":""}`:"Parcel bay empty";
}

// Shared by the on-map instrument and the legend. Every path fits a 16px dial.
export const glyphs = {
  parcel: { d:"M2 4.5 8 1.7l6 2.8v7L8 14.5l-6-3z M2.3 4.7 8 7.5l5.7-2.8 M8 7.5v6.7 M5.1 3.1l5.8 2.8", label:"Delivering" },
  pickup: { d:"M2.2 8 8 3l5.8 5 M4 7v5.8h3.1 M10.5 8.4l-2 2.2 2 2.2 M8.7 10.6H14", label:"To depot" },
  charge: { d:"M9.5 1.5 3.7 9h3.7l-.8 5.6 5.8-8H8.7z", label:"Charge / to pad" },
  idle: { d:"M3.5 5h7l-7 7h7 M10.8 2.2h3.4l-3.4 3.4h3.4", label:"Idle" },
  dump: { d:"M2 10q1.5-2 3 0t3 0 3 0 3 0 M2 13q1.5-2 3 0t3 0 3 0 3 0 M8 1.7v5 M5.8 4.7 8 7l2.2-2.3", label:"Canal disposal" },
  stranded: { d:"m4 4 8 8 M12 4l-8 8", label:"Stranded" },
} as const;
export type Glyph = keyof typeof glyphs;
export const activityGlyph: Record<RobotActivity, Glyph> = {
  idle:"idle", toPickup:"pickup", delivering:"parcel", charging:"charge",
  toCharger:"charge", dumping:"dump", stranded:"stranded",
};

export function orderQueues(parcels: readonly Parcel[], tick: number) {
  const queues=new Map<number,{ count:number; oldest:Parcel; late:boolean }>();
  for(const p of parcels){
    if(p.state!=="waiting")continue;
    const group=queues.get(p.houseId);
    if(!group){queues.set(p.houseId,{ count:1, oldest:p, late:tick>p.deadlineTick });continue;}
    group.count++;
    if(p.createdTick<group.oldest.createdTick||(p.createdTick===group.oldest.createdTick&&p.id<group.oldest.id)){
      group.oldest=p;group.late=tick>p.deadlineTick;
    }
  }
  return queues;
}

export function destination(state:SimState, parcelId:number|null) {
  if(parcelId===null)return;
  const parcel=state.parcels.find(p=>p.id===parcelId);
  const house=parcel&&state.world.houses.find(h=>h.id===parcel.houseId);
  return house?.door??house?.tile;
}
