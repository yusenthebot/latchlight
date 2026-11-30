import { PARTITIONS } from "./annex.js";
import { GALLERY } from "./transfer-gallery.js";

const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const receivingDoors = PARTITIONS.filter(
  (w) =>
    w.lintel &&
    ((w.axis === "z" && w.at === -8 && w.hi < 16) ||
      (w.axis === "x" && w.at === 16 && w.hi < -8)),
).map((w) => {
  const mid = (w.lo + w.hi) / 2;
  return w.axis === "x" ? { x: w.at, z: mid } : { x: mid, z: w.at };
});
const transferDoors = PARTITIONS.filter(
  (w) =>
    w.lintel &&
    ((w.axis === "x" && (w.at === 16 || w.at === 26) && w.hi < -8) ||
      (w.axis === "z" && w.at === -8 && w.lo >= 16 && w.hi <= 26) ||
      (w.axis === "z" && w.at === GALLERY.south)),
).map((w) => {
  const mid = (w.lo + w.hi) / 2;
  return w.axis === "x" ? { x: w.at, z: mid } : { x: mid, z: w.at };
});
function straightCost(a, b, length) {
  let cost = length;
  for (const w of PARTITIONS) {
    if (w.lintel) continue;
    const horizontal = w.axis === "z";
    const from = horizontal ? a.z : a.x;
    const to = horizontal ? b.z : b.x;
    if (from < w.at === to < w.at) continue;
    const t = (w.at - from) / (to - from);
    const along = horizontal ? a.x + t * (b.x - a.x) : a.z + t * (b.z - a.z);
    if (along >= w.lo && along <= w.hi) cost += 7;
  }
  return cost;
}
// A closed partition absorbs sound. An open receiving door also carries sound around its jamb.
function pathThroughDoors(a, b, doors, range) {
  const direct = distance(a, b);
  if (direct > range || Math.min(a.x, b.x) < 5.8) return Infinity;
  let best = straightCost(a, b, direct);
  if (best > direct)
    for (const door of doors) {
      const toDoor = distance(a, door),
        fromDoor = distance(door, b);
      if (toDoor + fromDoor + 1 >= best) continue;
      best = Math.min(
        best,
        straightCost(a, door, toDoor) + straightCost(door, b, fromDoor) + 1,
      );
    }
  return best;
}

export const baySoundPath = (a, b) =>
  pathThroughDoors(a, b, receivingDoors, 17);
export const transferSoundPath = (a, b) =>
  pathThroughDoors(a, b, transferDoors, 24);
