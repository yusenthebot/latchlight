// Seconds on the room clock. Daylight and window fill are on independent sources.
const pickup = [0.12, 0.81, 1.55];
export function powerAge(state, now) {
  if (
    !state ||
    state.chapter === 2 ||
    ["departure", "waiting"].includes(state.stage)
  )
    return Infinity;
  return Number.isFinite(state.poweredAt) ? now - state.poweredAt : -Infinity;
}
export function circuitFor(id, z) {
  return id.startsWith("hall") ? 2 : z < -8 ? 1 : 0;
}
export function circuitLevel(index, age) {
  const t = Math.min(1, Math.max(0, (age - pickup[index]) / 0.36));
  return t * t * (3 - 2 * t);
}
