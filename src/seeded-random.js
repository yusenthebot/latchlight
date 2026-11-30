// A local sequence keeps repeatable scene details independent of render and audio timing.
export function seededRandom(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
