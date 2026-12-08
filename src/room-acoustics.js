import { inYard } from "./yard.js";
import { yardSoundRoute, behindYardCar } from "./yard-acoustics.js";
import { CABLE_SHOP, PARTITIONS } from "./annex.js";
import { DOOR, floorAt } from "./route.js";
export { houseSoundRoute, houseAcousticZone } from "./acoustics-indoor.js";

const office = {
  axis: "x",
  at: 2.14,
  lo: DOOR.far,
  hi: DOOR.near,
  lintel: true,
};
const boundaries = [
  ...PARTITIONS,
  office,
  { axis:"x", at:CABLE_SHOP.left, lo:CABLE_SHOP.hallDoor[0], hi:CABLE_SHOP.hallDoor[1], lintel:true },
  { axis: "z", at: -14.3, lo: -2.08, hi: 0, lintel: true },
  { axis: "z", at: -14.3, lo: 0, hi: 2.08, top: 3.5 },
  { axis: "z", at: -14.15, lo: -2.12, hi: 2.12, bottom: 3.485 },
  { axis: "x", at: 2.14, lo: -22, hi: DOOR.far },
  { axis: "x", at: 2.14, lo: DOOR.near, hi: CABLE_SHOP.hallDoor[0] },
  { axis: "x", at: 2.14, lo: CABLE_SHOP.hallDoor[1], hi: 6 },
  { axis: "z", at: -7.6, lo: 2.14, hi: 6 },
  { axis: "z", at: -1.4, lo: 2.14, hi: 6 },
];
const openings = boundaries.filter((w) => w.lintel);
const walls = boundaries
  .filter((w) => !w.lintel)
  .map((w) => {
    const neighbors = openings.filter(
      (d) => d.axis === w.axis && d.at === w.at,
    );
    return {
      ...w,
      fadeLo: neighbors.some((d) => d.hi === w.lo),
      fadeHi: neighbors.some((d) => d.lo === w.hi),
    };
  });
const doors = boundaries
  .filter((w) => w.lintel)
  .map((w) => {
    const mid = (w.lo + w.hi) / 2;
    return w.axis === "x" ? { x: w.at, z: mid } : { x: mid, z: w.at };
  });
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Near a jamb the direct sound fades over a short distance as the source moves out of view.
function obstruction(a, b) {
  let depth = 0;
  for (const w of walls) {
    const across = w.axis,
      along = across === "x" ? "z" : "x";
    const span = b[across] - a[across];
    if (Math.abs(span) < 1e-6) {
      if (
        Math.abs(a[across] - w.at) < 1e-6 &&
        Math.min(Math.max(a[along], b[along]), w.hi) -
          Math.max(Math.min(a[along], b[along]), w.lo) >
          1e-5 &&
        w.bottom === undefined &&
        w.top === undefined
      )
        return 1;
      continue;
    }
    const t = (w.at - a[across]) / span;
    if (t <= 0 || t >= 1) continue;
    const crossing = a[along] + t * (b[along] - a[along]);
    if (crossing < w.lo || crossing > w.hi) continue;
    // The solid return flight and its upper wall leave a low opening on the left.
    if (w.bottom !== undefined || w.top !== undefined) {
      const earA = floorAt(a.x, a.z) + 1.55,
        earB = floorAt(b.x, b.z) + 1.55;
      const height = earA + (earB - earA) * t;
      if (height < (w.bottom ?? -Infinity) || height > (w.top ?? Infinity))
        continue;
    }
    depth = Math.max(
      depth,
      Math.min(
        w.fadeLo ? (crossing - w.lo) / 0.46 : 1,
        w.fadeHi ? (w.hi - crossing) / 0.46 : 1,
      ),
    );
    if (depth >= 1) return 1;
  }
  return depth;
}
// Fixed costs between mutually visible doorways. Each sounding event only tests its two endpoints.
const routes = doors.map((a) =>
  doors.map((b) =>
    a === b ? 0 : obstruction(a, b) > 0 ? Infinity : distance(a, b),
  ),
);
for (let k = 0; k < doors.length; k++)
  for (let i = 0; i < doors.length; i++)
    for (let j = 0; j < doors.length; j++)
      routes[i][j] = Math.min(routes[i][j], routes[i][k] + routes[k][j]);

// A sightline near an open jamb can still expose part of an arriving actor.
export function behindRoomWall(viewer, point) {
  if (inYard(viewer.x,viewer.z) && inYard(point.x,point.z)) return behindYardCar(viewer,point);
  return obstruction(viewer, point) >= 0.99;
}
// A worker behind a wall can locate the opening that carried the noise.
export function audibleOpening(listener, source, radius) {
  if (radius <= 0 || distance(listener, source) > radius) return null;
  const route = soundRoute(listener, source);
  if (route.range > radius * Math.sqrt(route.gain) || (route.shade && route.arrival === source)) return null;
  return route.arrival;
}

export function soundRoute(listener, source, limit = Infinity) {
  if (inYard(listener.x,listener.z) || inYard(source.x,source.z))
    return yardSoundRoute(listener,source,limit);
  const direct = distance(listener, source),
    shade = obstruction(listener, source);
  if (!shade)
    return { range: direct, shade: 0, arrival: source, gain: 1, cutoff: 20000 };
  const tails = doors.map((door) =>
    obstruction(door, source) === 0 ? distance(door, source) : Infinity,
  );
  let shortest = Infinity,
    entry = null;
  for (const [i, door] of doors.entries()) {
    if (obstruction(listener, door) > 0) continue;
    const lead = distance(listener, door);
    for (let j = 0; j < doors.length; j++) {
      const length = lead + routes[i][j] + tails[j];
      if (length < shortest) {
        shortest = length;
        entry = door;
      }
    }
  }
  const detour = entry ? Math.max(0, shortest - direct) : 14;
  const gain = 1 - shade * (1 - (entry ? 0.64 / (1 + detour * 0.085) : 0.22));
  const muffled = entry ? 2600 / (1 + detour * 0.11) : 900;
  return {
    range: direct + shade * detour,
    arrival: entry ?? source,
    shade,
    gain,
    cutoff: 20000 * Math.pow(muffled / 20000, shade),
  };
}
