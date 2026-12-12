import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OrthographicCamera, Vector3 } from "three";
import { createSim } from "../../lib/sim";
import { heightAt } from "./relief";
import { canShowThought } from "./visibility";
import { batteryReading, cargoLabel, destination, DISPLAY_TPS, orderQueues } from "./signals";
import { cameraFrame, cardWidth, COMPACT_BOTTOM, COMPACT_MAX_WIDTH, COMPACT_TOP, placeCamera, SIDE_PANEL_MIN_WIDTH, sidePanelRight,
  trackedCardPlacement } from "./framing";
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
      const start=rolloutPose(lane,0,r.pos);
      expect(start.x).toBeCloseTo(s.world.warehouse.x+.5-lane.dx*1.24);
      expect(start.z).toBeCloseTo(s.world.warehouse.y+.5-lane.dz*1.24);
      expect(start.scale).toBe(0);
      const parked=rolloutPose(lane,lane.delay+1.5,r.pos);
      expect(parked.x).toBeCloseTo(lane.bayX);expect(parked.z).toBeCloseTo(lane.bayZ);
      const remote={x:21.5,y:8.5},end=rolloutPose(lane,ROLLOUT_SECONDS,remote);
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

  // Characterization values recorded from the original framing.ts (before the compact breakpoint) for createSim(411).
  const BASELINE:[number,number,boolean,number,number,number,number,number][]=[
    [1440,900,true,44.94628323385784,18.900488334237654,124.46663049376018,9.078,13.386],
    [1280,800,true,39.952251763429196,16.800434074877916,110.6370048833424,9.078,13.386],
    [1000,700,true,26.663049376017366,11.21215409658166,73.83613673358656,9.078,13.386],
    [1440,900,false,39.06673901247965,32.03472599023331,210.96039066739013,12,12],
    [1280,800,false,34.725990233315244,28.4753119913185,187.52034725990234,12,12],
    [1000,700,false,27.129679869777537,22.246337493217577,146.5002712967987,12,12],
    // The attract hero on tablet and phone sizes.
    [768,1024,false,20.835594139989148,17.0851871947911,112.51220835594141,12,12],
    [844,390,false,17.27957465662384,14.169251218431548,93.30970314576874,12,12],
    [390,844,false,10.580575149213239,8.676071622354856,57.13510580575149,12,12],
  ];
  it("keeps the desktop game and every attract hero framed exactly as before",()=>{
    const {world}=createSim(411);
    for(const [w,h,game,zoom,minZoom,maxZoom,x,z] of BASELINE){
      const f=cameraFrame(world,w,h,game,game);
      expect(f.zoom).toBeCloseTo(zoom,9);expect(f.minZoom).toBeCloseTo(minZoom,9);expect(f.maxZoom).toBeCloseTo(maxZoom,9);
      expect(f.x).toBeCloseTo(x,9);expect(f.z).toBeCloseTo(z,9);expect(f.viewOffsetY).toBe(0);
    }
  });

  // Recorded from HEAD's framing.ts: the non-game interactive view (/dev/world) at every size.
  const DEV_WORLD:[number,number,number,number,number][]=[
    [1440,900,49.22409115572436,32.03472599023331,210.96039066739013],
    [844,390,21.77226406734604,14.169251218431548,93.30970314576874],
    [390,844,20.632121540965816,8.676071622354856,57.13510580575149],
    [768,1024,26.252848616386327,17.0851871947911,112.51220835594141],
    [999,700,34.149213239283775,22.224091155724363,146.3537710255019],
  ];
  it("keeps the non-game interactive view (/dev/world) framed exactly as before",()=>{
    const {world}=createSim(411);
    for(const [w,h,zoom,minZoom,maxZoom] of DEV_WORLD){
      const f=cameraFrame(world,w,h,true,false);
      expect(f.zoom).toBeCloseTo(zoom,9);expect(f.minZoom).toBeCloseTo(minZoom,9);expect(f.maxZoom).toBeCloseTo(maxZoom,9);
      expect(f.x).toBeCloseTo(11.04,9);expect(f.z).toBeCloseTo(12.48,9);expect(f.viewOffsetY).toBe(0);
    }
  });

  it("never produces a zero, negative or non-finite zoom on tiny viewports",()=>{
    const {world}=createSim(411);
    for(const w of [320,390,768,844,999])for(let h=1;h<=196;h++)
      for(const [interactive,game] of [[true,true],[false,false],[true,false]]){
        const f=cameraFrame(world,w,h,interactive,game);
        for(const v of [f.zoom,f.minZoom,f.maxZoom])expect(Number.isFinite(v)&&v>0,`${w}×${h} ${interactive}/${game}`).toBe(true);
        // The camera's offset stays inside the canvas: the focus is never pushed out of view.
        expect(Number.isFinite(f.viewOffsetY)&&f.viewOffsetY>=0&&f.viewOffsetY<h/2).toBe(true);
      }
  });

  it("pins the tracked robot's card to the right edge in the tablet and landscape game only",()=>{
    for(const [w,h] of [[390,844],[360,740],[1440,900],[1000,700]])expect(trackedCardPlacement(w,h,true)).toBeNull();
    expect(trackedCardPlacement(844,390,false)).toBeNull();
    expect(trackedCardPlacement(844,390,true)).toEqual({left:835,top:64,maxHeight:186});
    expect(trackedCardPlacement(768,1024,true)).toEqual({left:759,top:64,maxHeight:820});
    expect(trackedCardPlacement(600,400,true)?.left).toBe(591);
    for(const [w,h] of [[600,400],[768,1024],[844,390],[999,700]]){
      const pin=trackedCardPlacement(w,h,true)!;
      expect(pin.top).toBeGreaterThanOrEqual(COMPACT_TOP);expect(pin.top+pin.maxHeight).toBeLessThanOrEqual(h-COMPACT_BOTTOM);
      // The card (right edge at `left`) never overlaps the open left column.
      expect(pin.left-cardWidth(w)).toBeGreaterThan(sidePanelRight(w));
    }
    // Tiny landscape: still a usable, positive height for the header and its close button.
    expect(trackedCardPlacement(700,196,true)!.maxHeight).toBeGreaterThan(0);
  });

  it("keeps the layout numbers in step with the CSS that draws the column and the card",()=>{
    const css=readFileSync(new URL("../hud/hud.module.css",import.meta.url),"utf8");
    const card=readFileSync(new URL("./RobotCard.tsx",import.meta.url),"utf8");
    expect(css).toContain(`@media (max-width: ${COMPACT_MAX_WIDTH}px)`);
    expect(css).toContain(`@media (max-width: ${SIDE_PANEL_MIN_WIDTH-1}px)`);
    expect(css).toContain("width: clamp(240px, 31vw, 260px)");
    expect(card).toContain("clamp(164px, 17vw, 203px)");
    expect(sidePanelRight(844)).toBeCloseTo(9+Math.min(260,Math.max(240,844*.31)));
  });

  const COMPACT=[[768,1024],[844,390],[390,844]] as const;
  it("drops the side rails at the compact breakpoint and reserves the brand and tab bands only in the game",()=>{
    const {world}=createSim(411),n=world.size,across=n*1.49+1.1,deep=n*.83+2.65;
    expect(COMPACT_MAX_WIDTH).toBe(999);
    // 999px is compact (no rail), 1000px still reserves the desktop rails.
    expect(cameraFrame(world,999,700,true,true).minZoom/.82).toBeCloseTo(Math.min(999/across,(700-COMPACT_TOP-COMPACT_BOTTOM)/deep));
    expect(cameraFrame(world,1000,700,true,true).viewOffsetY).toBe(0);
    for(const [w,h] of COMPACT){
      const game=cameraFrame(world,w,h,true,true),hero=cameraFrame(world,w,h,false,false);
      const overview=game.minZoom/.82;
      expect(overview).toBeCloseTo(Math.min(w/across,(h-COMPACT_TOP-COMPACT_BOTTOM)/deep));
      expect(game.zoom/overview).toBeCloseTo(1.95);
      expect(game.viewOffsetY).toBe((COMPACT_BOTTOM-COMPACT_TOP)/2);
      expect(hero.viewOffsetY).toBe(0);
      expect(hero.zoom).toBeCloseTo(Math.min(w/across,h/deep));
    }
  });

  /** Projects ground points through a canvas-sized orthographic camera posed by World's own placeCamera. */
  const project=(w:number,h:number,pose:{n:number;x:number;z:number;zoom:number;viewOffsetY:number},points:number[][])=>{
    const cam=new OrthographicCamera(-w/2,w/2,h/2,-h/2,.1,600);
    placeCamera(cam,{...pose,width:w,height:h});cam.updateMatrixWorld();
    return points.map(([x,y,z])=>{const v=new Vector3(x,y,z).project(cam);return {x:(v.x+1)/2*w,y:(1-v.y)/2*h};});
  };
  const inBand=(w:number,h:number)=>(p:{x:number;y:number})=>p.x>=0&&p.x<=w&&p.y>=COMPACT_TOP&&p.y<=h-COMPACT_BOTTOM;
  it("keeps the depot and the whole town inside the free band between the compact game chrome",()=>{
    const {world}=createSim(411),n=world.size;
    const depot=[world.warehouse.x+.5,0,world.warehouse.y+.5];
    const corners=[[0,0,0],[n,0,0],[0,0,n],[n,0,n]];
    for(const [w,h] of COMPACT){
      const f=cameraFrame(world,w,h,true,true),fits=inBand(w,h);
      // The overview: the whole town centred in the band.
      const overview=project(w,h,{n,x:n/2,z:n/2,zoom:f.minZoom/.82,viewOffsetY:f.viewOffsetY},[depot,...corners]);
      expect(overview.every(fits),`${w}×${h} overview ${JSON.stringify(overview)}`).toBe(true);
      // The opening street-scale view: the depot is in the band.
      const [opening,focus]=project(w,h,{n,x:f.x,z:f.z,zoom:f.zoom,viewOffsetY:f.viewOffsetY},[depot,[f.x,.45,f.z]]);
      expect(fits(opening),`${w}×${h} opening ${JSON.stringify(opening)}`).toBe(true);
      // The view offset centres the focus in the band, not in the canvas.
      expect(focus.x).toBeCloseTo(w/2,6);expect(focus.y).toBeCloseTo((COMPACT_TOP+h-COMPACT_BOTTOM)/2,6);
      // Zooming all the way out without panning shows the whole town in the band.
      const out=project(w,h,{n,x:f.x,z:f.z,zoom:f.minZoom,viewOffsetY:f.viewOffsetY},[depot,...corners]);
      expect(out.every(fits),`${w}×${h} zoomed out ${JSON.stringify(out)}`).toBe(true);
    }
  });

  it("keeps the depot clear of the open side column and the pinned robot card on tablets and landscape",()=>{
    const {world}=createSim(411),n=world.size,depot=[world.warehouse.x+.5,0,world.warehouse.y+.5];
    for(const [w,h] of [[600,400],[768,1024],[844,390],[999,700]]){
      const f=cameraFrame(world,w,h,true,true);
      // The opening street-scale view, and zooming out to the overview without panning.
      for(const zoom of [f.zoom,f.minZoom/.82]){
        const [p]=project(w,h,{n,x:f.x,z:f.z,zoom,viewOffsetY:f.viewOffsetY},[depot]);
        expect(p.x,`${w}×${h} zoom ${zoom.toFixed(2)}`).toBeGreaterThan(sidePanelRight(w));
        expect(p.x,`${w}×${h} zoom ${zoom.toFixed(2)}`).toBeLessThan(w-9-cardWidth(w));
      }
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
