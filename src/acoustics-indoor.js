import { crossesHouseSolid } from "./house-shot-space.js";
import { DOOR, FLOORS, RISE, STAIRS, WALLS } from "./solo-layout.js";

const AIR_SPEED = 343;
const clamp = (n) => Math.max(0, Math.min(1, n));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const interpolate = (a, b, t) => a + (b - a) * t;
const upperSlabs = FLOORS.filter((floor) => floor.kind === "floor" && floor.y > 0);

const frameModes = [{ hz: 154, q: 4.4, gain: .28 }, { hz: 326, q: 5, gain: .12 }];
const slabModes = [{ hz: 76, q: 5, gain: .42 }, { hz: 211, q: 7, gain: .22 }];

function portalCrossing(a, b) {
  if ((a.z - DOOR.z) * (b.z - DOOR.z) >= 0) return null;
  const t = (DOOR.z - a.z) / (b.z - a.z);
  const x = interpolate(a.x, b.x, t), y = interpolate(a.y, b.y, t);
  return Math.abs(x - DOOR.x) < DOOR.w / 2 && y >= DOOR.y && y < DOOR.y + DOOR.h
    ? { x, y, z: DOOR.z } : null;
}

function doorRoute(a, b, crossing, opening, bent) {
  const range = distance(a, crossing) + distance(crossing, b);
  const detour = Math.max(0, range - distance(a, b));
  const closedToAjar = clamp(opening / .38);
  const ajarToOpen = clamp((opening - .38) / .62);
  const reflect = Math.max(0, 1 - Math.abs(opening - .38) / .38);
  const gain = interpolate(interpolate(.23, .55, closedToAjar), 1, ajarToOpen);
  const cutoff = 570 * Math.pow(2700 / 570, closedToAjar) * Math.pow(16000 / 2700, ajarToOpen);
  const occludedBy = opening <= .08 ? "door-closed" : opening < .86 ? "door-ajar" : bent ? "wall" : null;
  const directWeight = clamp((opening - .36) / .64);
  const arrival = bent || !directWeight ? crossing : directWeight === 1 ? b : {
    x: interpolate(crossing.x, b.x, directWeight),
    y: interpolate(crossing.y, b.y, directWeight),
    z: interpolate(crossing.z, b.z, directWeight),
  };
  return {
    range,
    arrival,
    gain: gain * (bent ? .67 / (1 + .08 * detour) : 1),
    cutoff: bent ? Math.min(cutoff, 4400 / (1 + .1 * detour)) : cutoff,
    shade: bent ? 1 : 1 - opening,
    occludedBy,
    reverb: .18 + .36 * opening,
    early: reflect > 0 ? { delay: .021 + detour / AIR_SPEED, gain: .23 * reflect, cutoff: 2900 } : null,
    modes: opening < .38 ? frameModes.map(mode => ({...mode, gain: mode.gain * (1 - closedToAjar)})) : [],
  };
}

function slabRoute(a, b, slab) {
  const above = b.y > a.y;
  const plane = slab.y + (above ? -1 : 1) * slab.h / 2;
  const t = clamp((plane - a.y) / (b.y - a.y));
  const arrival = { x: interpolate(a.x, b.x, t), y: plane, z: interpolate(a.z, b.z, t) };
  return {
    range: distance(a, b), arrival, gain: .16, cutoff: 355, shade: 1,
    occludedBy: "slab", vertical: above ? "above" : "below", modes: slabModes, reverb: .19,
  };
}

// Positions contain world-space ear/emitter heights in metres. Floor heights
// can be supplied separately for a contact whose sole sits just on the slab.
export function houseSoundRoute(listener, source, doorOpen = false) {
  const opening = clamp(Number(doorOpen) || 0);
  const floorSeparation = Math.abs((source.floorY ?? source.y) - (listener.floorY ?? listener.y));
  const heightSeparation = Math.abs(source.y - listener.y);
  const slab = upperSlabs.find(floor => crossesHouseSolid(listener, source, floor));
  if (slab && (heightSeparation > 2 || floorSeparation > 2)) return slabRoute(listener, source, slab);

  const crossing = portalCrossing(listener, source);
  const wall = WALLS.some(solid => crossesHouseSolid(listener, source, solid));
  if (crossing && !wall) return doorRoute(listener, source, crossing, opening, false);
  if (wall && (listener.z - DOOR.z) * (source.z - DOOR.z) < 0) {
    let best;
    const y = Math.max(.12, Math.min(DOOR.h - .1, (listener.y + source.y) / 2));
    for (const offset of [0, -.34, .34, -.65, .65]) {
      const door = { x: DOOR.x + offset * DOOR.w / 2, y, z: DOOR.z };
      const blocks = solid => crossesHouseSolid(listener, door, solid) || crossesHouseSolid(door, source, solid);
      if (WALLS.some(blocks) || upperSlabs.some(blocks)) continue;
      const route = doorRoute(listener, source, door, opening, true);
      if (!best || route.range < best.range) best = route;
    }
    // A sealed portal and transmission through masonry are competing paths.
    if (best && best.gain > .17) return best;
  }
  if (slab || wall) {
    return { range: distance(listener, source), arrival: source, gain: .17, cutoff: 1030,
      shade: 1, occludedBy: "wall", reverb: .15 };
  }
  return { range: distance(listener, source), arrival: source, gain: 1, cutoff: 16000,
    shade: 0, occludedBy: null, reverb: .48 };
}

export function houseAcousticZone({ x, z, floorY = 0 }) {
  if ((x > STAIRS.minX && z > STAIRS.far - 1 && z < STAIRS.near + .8)
      || (floorY >= RISE - .04 && x > STAIRS.minX - 1.35 && z < STAIRS.far + .8))
    return "stairwell";
  if (z < DOOR.z && floorY < RISE - .04 && x < STAIRS.minX) return "side-room";
  return "corridor";
}
