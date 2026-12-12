import * as T from "three";

/**
 * Per-instance opacity for an InstancedMesh: the geometry carries an `instanceAlpha` attribute (one float per
 * instance) and the material multiplies its output alpha by it. If a three.js upgrade renames the chunk, the
 * replacement is a no-op and instances simply stay fully opaque until they are dropped from the count.
 */
export function fadeMaterial<M extends T.MeshLambertMaterial|T.MeshBasicMaterial>(material:M) {
  material.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader
      .replace("#include <common>","#include <common>\nattribute float instanceAlpha;\nvarying float vInstanceAlpha;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvInstanceAlpha=instanceAlpha;");
    shader.fragmentShader=shader.fragmentShader
      .replace("#include <common>","#include <common>\nvarying float vInstanceAlpha;")
      .replace("#include <opaque_fragment>","#include <opaque_fragment>\ngl_FragColor.a*=vInstanceAlpha;");
  };
  material.customProgramCacheKey=()=>"instance-alpha";
  return material;
}

/** A per-mount copy of `base` with its own instanceAlpha buffer; dispose it on unmount. */
export function fadeGeometry(base:T.BufferGeometry,count:number) {
  const g=base.clone();
  g.setAttribute("instanceAlpha",new T.InstancedBufferAttribute(new Float32Array(count),1));
  return g;
}
