/** A seeded 32-bit stream. `state` is a uint32, so it survives JSON and never touches Math.random. */
export interface Stream {
  state: number;
}

/** mulberry32: advances the stream by one draw and returns a float in [0, 1). */
export function random(stream: Stream): number {
  let t = stream.state = (stream.state + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ t >>> 15, t | 1);
  t ^= t + Math.imul(t ^ t >>> 7, t | 61);
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
}
