import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { palette } from "../../lib/design";
import { createSplashAssets, createTraceAssets, mountStore } from "./assets";
import { TRACE_KINDS, TRACE_POOL } from "./incidents";

describe("per-mount trace and splash assets", () => {
  it("builds new trace materials and geometries on every call, with the same look and shapes", () => {
    const a=createTraceAssets(),b=createTraceAssets();
    expect(a.geometries).toHaveLength(TRACE_KINDS.length);expect(a.materials).toHaveLength(TRACE_KINDS.length);
    a.geometries.forEach((g,i)=>{
      expect(g).not.toBe(b.geometries[i]);
      expect(g.attributes.instanceAlpha.count).toBe(TRACE_POOL);
      expect(g.attributes.instanceAlpha).not.toBe(b.geometries[i].attributes.instanceAlpha);
      expect(g.attributes.position.array).toEqual(b.geometries[i].attributes.position.array);
    });
    a.materials.forEach((m,i)=>{
      expect(m).not.toBe(b.materials[i]);
      expect(m.onBeforeCompile).not.toBe(b.materials[i].onBeforeCompile);
      expect(m.customProgramCacheKey()).toBe("instance-alpha");
      expect([m.transparent,m.depthWrite,m.polygonOffset,m.polygonOffsetFactor,m.polygonOffsetUnits]).toEqual([true,false,true,-2,-2]);
    });
    expect(new Set(a.materials).size).toBe(TRACE_KINDS.length);
    expect(a.materials.map(m=>[`#${m.color.getHexString()}`,m.opacity]))
      .toEqual([["#5f5a52",.78],["#f0fbff",.86],[palette.damaged.toLowerCase(),.5],["#454845",.42]]);
    // crack: 21 strips, ripple: two 40-segment rings, scuff: four discs, skid: two strips.
    expect(a.geometries.map(g=>g.attributes.position.count)).toEqual([84,164,42,8]);
    expect(createTraceAssets(5).geometries[0].attributes.instanceAlpha.count).toBe(5);
  });

  it("builds a new splash material and geometry on every call, with the same look", () => {
    const a=createSplashAssets(36),b=createSplashAssets(36);
    expect(a.geometry).not.toBe(b.geometry);expect(a.material).not.toBe(b.material);
    expect(a.material.onBeforeCompile).not.toBe(b.material.onBeforeCompile);
    expect(a.geometry.attributes.instanceAlpha.count).toBe(36);
    expect(a.geometry.attributes.position.count).toBe(42);
    const m=a.material;
    expect([`#${m.color.getHexString()}`,m.opacity,m.transparent,m.depthWrite,m.toneMapped]).toEqual(["#9fb8bd",.5,true,false,false]);
  });

  it("disposes every material and geometry it created", () => {
    const trace=createTraceAssets(),splash=createSplashAssets(36);
    const spies=[...trace.geometries,...trace.materials,splash.geometry,splash.material].map(o=>vi.spyOn(o,"dispose"));
    trace.dispose();splash.dispose();
    for(const spy of spies)expect(spy).toHaveBeenCalledTimes(1);
  });

  it("creates on mount, disposes on unmount and builds afresh on a StrictMode remount", () => {
    const created:{dispose:ReturnType<typeof vi.fn>}[]=[];
    const store=mountStore(()=>{const a={dispose:vi.fn()};created.push(a);return a;});
    const notify=vi.fn();
    expect(store.get()).toBeNull();expect(created).toHaveLength(0);
    const unmount=store.subscribe(notify);
    expect(notify).toHaveBeenCalledTimes(1);expect(store.get()).toBe(created[0]);
    unmount();
    expect(created[0].dispose).toHaveBeenCalledTimes(1);expect(store.get()).toBeNull();
    const again=store.subscribe(notify);
    expect(created).toHaveLength(2);expect(store.get()).toBe(created[1]);
    expect(created[1].dispose).not.toHaveBeenCalled();
    again();
    expect(created[1].dispose).toHaveBeenCalledTimes(1);expect(created[0].dispose).toHaveBeenCalledTimes(1);
  });

  it("keeps no Three.js trace or splash objects at module scope", () => {
    const traces=readFileSync(new URL("./Traces.tsx",import.meta.url),"utf8");
    const effects=readFileSync(new URL("./Effects.tsx",import.meta.url),"utf8");
    expect(traces).not.toMatch(/new T\.(?!Object3D)/);
    for(const name of ["splashMat","splashGeom","fadeMaterial","fadeGeometry","MeshBasicMaterial({color:\"#9fb8bd\""])
      expect(effects).not.toContain(name);
  });
});
