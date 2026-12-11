import { describe, expect, it } from "vitest";
import { createSim } from "../../lib/sim";
import { heightAt } from "./relief";
import { canShowThought } from "./visibility";
import { batteryReading, cargoLabel, destination, DISPLAY_TPS, orderQueues } from "./signals";
import { cameraFrame } from "./framing";
import { atLoadingBay,beginRollout,dispatchLane,rolloutPose,ROLLOUT_SECONDS } from "./dispatch";
import { houseFrame, warehouseFrame } from "./addresses";
import { arrangeGauges, arrangeNotes } from "./notes";

describe("the physical model", () => {
  it("opens HQ for any loading bay within 1.5 tiles; a distant house does not trigger it",()=>{
    const {world}=createSim(411),dock=world.docks!.at(-1)!;
    expect(atLoadingBay(world,[{pos:{x:dock.x+.5,y:dock.y+2}}])).toBe(true);
    expect(atLoadingBay(world,[{pos:{x:dock.x+.5,y:dock.y+2.01}}])).toBe(false);
    expect(atLoadingBay(world,[])).toBe(false);
    expect(atLoadingBay({...world,docks:undefined},[{pos:{x:world.warehouse.x+.5,y:world.warehouse.y+.5}}])).toBe(true);
  });

  it("stages every courier at the HQ entrance then returns it to the exact live position",()=>{
    const s=createSim(411,"running"),before=JSON.stringify(s);
    expect(beginRollout(s)).toBe(true);expect(beginRollout({phase:"running",tick:25})).toBe(false);
    expect(beginRollout({phase:"attract",tick:340})).toBe(true);
    for(const r of s.robots){
      const lane=dispatchLane(s.world,r.id);
      const start=rolloutPose(lane,r.id,0,r.pos);
      expect(start.x).toBeCloseTo(s.world.warehouse.x+.5-lane.dx*1.24);
      expect(start.z).toBeCloseTo(s.world.warehouse.y+.5-lane.dz*1.24);
      expect(start.scale).toBe(0);
      const parked=rolloutPose(lane,r.id,r.id*.22+1.5,r.pos);
      expect(parked.x).toBeCloseTo(lane.bayX);expect(parked.z).toBeCloseTo(lane.bayZ);
      const remote={x:21.5,y:8.5},end=rolloutPose(lane,r.id,ROLLOUT_SECONDS,remote);
      expect([end.x,end.z,end.scale]).toEqual([remote.x,remote.y,1]);
    }
    expect(JSON.stringify(s)).toBe(before);
  });

  it("starts at street scale in the game but retains the hero and zoom-out overview",()=>{
    const {world}=createSim(411);
    const hero=cameraFrame(world,1440,900,false,false),game=cameraFrame(world,1440,900,true,true);
    const overview=(1440-2*(1440*.205))/(world.size*1.49+1.1);
    expect(game.zoom/overview).toBeCloseTo(1.95);
    expect(game.minZoom).toBeLessThan(overview);expect(game.maxZoom).toBeGreaterThan(game.zoom);
    expect(hero.x).toBe(world.size/2);expect(hero.z).toBe(world.size/2);
    for(const [width,height] of [[390,844],[844,390],[1440,900]]){
      const {minZoom,maxZoom,zoom}=cameraFrame(world,width,height,true,true);
      expect(zoom).toBeGreaterThan(minZoom);expect(zoom).toBeLessThan(maxZoom);
    }
  });

  it("drains five battery lamps and changes colour strictly below the warning thresholds",()=>{
    expect(batteryReading(100).lit).toBe(5);expect(batteryReading(60).lit).toBe(3);
    expect(batteryReading(40)).toEqual({lit:2,color:"#67d99a"});
    expect(batteryReading(39.9).color).toBe("#ffae32");
    expect(batteryReading(15).color).toBe("#ffae32");
    expect(batteryReading(14.9)).toEqual({lit:1,color:"#f34d42"});
    expect(batteryReading(0).lit).toBe(0);
  });

  it("keeps a fragile parcel's identity and value visible even after damage",()=>{
    const parcel={...createSim(411).parcels[0],id:3,value:22,fragile:true,damaged:true};
    expect(cargoLabel(parcel)).toBe("Parcel #3 · $22 · fragile · damaged");
    expect(cargoLabel()).toBe("Parcel bay empty");
  });

  it("keeps the water flat and drives continuously up to the hill plateau", () => {
    const { world } = createSim(411);
    const canal = world.tiles.indexOf("canal") % world.size;
    const original = JSON.stringify(world);
    expect(heightAt(world, canal + .5, 4)).toBe(0);
    expect(heightAt(world, canal + 1, 4)).toBe(0);
    expect(heightAt(world, canal + 2, 4)).toBeCloseTo(.23);
    expect(heightAt(world, canal + 3, 4)).toBeCloseTo(.46);
    expect(heightAt(world, canal + 4, 4)).toBeCloseTo(.46);
    expect(JSON.stringify(world)).toBe(original);
  });

  it("shows only recent decisions, caps the count and deduplicates adjacent notes", () => {
    const sim = createSim(411);
    sim.tick = 50;
    sim.robots.forEach((r,i) => {
      r.thought = "Dispatch.";
      r.thoughtTick = 50-i;
      r.pos = { x:i*3, y:3 };
    });
    const visible = (max:number) => sim.robots.filter(r => canShowThought(sim,r,max)).map(r => r.id);
    expect(visible(3)).toEqual([0,1,2]);
    expect(visible(1)).toEqual([0]);
    sim.robots[1].pos = {x:.2,y:3};
    expect(visible(3)).toEqual([0,2]);
    sim.tick = 50+6*DISPLAY_TPS-1;
    expect(visible(3)).toEqual([0]);
    sim.tick++;
    expect(visible(3)).toEqual([]);
  });

  it("faces the exterior doors, keeps the depot inside its footprint and supports old layouts",()=>{
    const s=createSim(411),w=s.world,h=w.houses[0];
    const frame=houseFrame(h)!;
    expect(frame.cx).toBe(h.tile.x+.5);
    expect(Math.sin(frame.spin)).toBeCloseTo(h.door!.x-h.tile.x);
    expect(Math.cos(frame.spin)).toBeCloseTo(h.door!.y-h.tile.y);
    const depot=warehouseFrame(w)!;
    // The front and back of the built model must land inside footprint tiles.
    for(const x of [-.93,.93])for(const z of [-1.14,.60]){
      const u=Math.floor(depot.cx+x*depot.sx*Math.cos(depot.spin)+z*depot.sz*Math.sin(depot.spin));
      const v=Math.floor(depot.cz-x*depot.sx*Math.sin(depot.spin)+z*depot.sz*Math.cos(depot.spin));
      expect(w.warehouseFootprint!.some(t=>t.x===u&&t.y===v)).toBe(true);
    }
    const parcel={...s.parcels[0],houseId:h.id};
    const state={...s,parcels:[parcel]};
    expect(destination(state,parcel.id)).toEqual(h.door);
    expect(destination({...state,world:{...w,houses:[{...h,door:undefined}]}},parcel.id)).toEqual(h.tile);
    expect(warehouseFrame({...w,warehouseFootprint:undefined})).toBeUndefined();
  });

  it("counts only waiting parcels, and tests the oldest order's own deadline strictly",()=>{
    const p=createSim(411).parcels[0],old={...p,id:1,houseId:0,createdTick:3,deadlineTick:20};
    const queue=[{...old,id:2,createdTick:10,deadlineTick:15},{...old,id:3,state:"carried" as const},old];
    expect(orderQueues(queue,20).get(0)).toMatchObject({count:2,oldest:{id:1},late:false});
    expect(orderQueues(queue,21).get(0)?.late).toBe(true);
  });

  it("a crowded street loses a thought card, never a status glyph",()=>{
    const sim=createSim(411);
    sim.tick=10;
    sim.robots.forEach((r,i)=>{r.thought=i<2?"Go.":null;r.thoughtTick=10-i;r.pos={x:i*4,y:0};});
    const points=new Map([[0,{x:200,y:200}],[1,{x:221,y:205}]]);
    expect(arrangeNotes(sim,points,900,600).size).toBe(1);
    points.set(1,{x:550,y:205});
    expect(arrangeNotes(sim,points,900,600).size).toBe(2);
    points.set(2,{x:200,y:161});
    expect(arrangeNotes(sim,points,900,600).has(0)).toBe(false);
  });

  it("keeps eight simultaneously docked status instruments readable on a phone",()=>{
    const points=new Map(Array.from({length:8},(_,id)=>[id,{x:180,y:250}] as const));
    const output=[...arrangeGauges(points,390,844).values()];
    expect(output).toHaveLength(8);
    for(let i=0;i<output.length;i++)for(let j=0;j<i;j++){
      const a=output[i],b=output[j];
      expect(Math.abs(a.x-b.x)>=18||Math.abs(a.y-b.y)>=19).toBe(true);
    }
  });
});
