import { inYard, yardFloor, yardStep } from "./yard.js";
import { propBounds } from "./prop-bounds.js";
import { CABLE_SHOP, ANNEX_PROPS, inAnnex, blocksAnnex } from "./annex.js";
export const START = { x: -0.25, z: 4.3 };
export const DOOR = { near: -3.2, far: -4.9 };
export const STAIRS = { near: -15.4, far: -20.5, rise: 1.87, steps: 12 };
export const TERMINAL = { x: 1.05, y: 4.97, z: -14.38 };
export const PROPS = [
  ...ANNEX_PROPS,
  {
    model: "mid_century_lounge_chair",
    x: 1.23,
    z: -12.82,
    height: 0.95,
    yaw: -0.52,
    radius: 0.49,
  },
  {
    model: "barrel_03",
    x: 1.6,
    z: -11.75,
    height: 0.82,
    yaw: 1.1,
    radius: 0.32,
  },
  {
    model: "cardboard_box_01",
    x: 3.02,
    z: -6.8,
    height: 0.48,
    yaw: -0.2,
    radius: 0.38,
  },
  {
    model: "barrel_03",
    x: 5.43,
    z: -2.16,
    height: 0.82,
    yaw: 0.4,
    radius: 0.32,
  },
];
const bound = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const flightLength = STAIRS.near - STAIRS.far;
export function floorAt(x, z) {
  if (inYard(x,z)) return yardFloor(x,z);
  if (x < -2 || x > 2 || z > -14.21) return 0;
  if (z < STAIRS.far) return STAIRS.rise;
  const progress = bound((STAIRS.near - z) / flightLength, 0, 1);
  return STAIRS.rise * (x < 0 ? progress : 2 - progress);
}
function footprint(x, z) {
  if (inAnnex(x, z)) return true;
  if (z > -14.2 && z < 5.98 && x > -1.98 && x < 1.98) return true;
  if (x >= 1.95 && x <= 2.29 && z > DOOR.far && z < DOOR.near) return true;
  if (x >= 2.28 && x < 5.98 && z > -7.48 && z < -1.52) return true;
  if (z <= -14.19 && z > -21.98 && x > -1.98 && x < 1.98) {
    if (x > 0 && z > -14.47) return false;
    if (z > STAIRS.far && Math.abs(x) < 0.09) return false;
    return true;
  }
  return false;
}
function blocksProp(p, x, z, r) {
  if (!p.radius) return false;
  const [width, depth] = propBounds[p.model],
    dx = x - p.x,
    dz = z - p.z,
    c = Math.cos(p.yaw),
    s = Math.sin(p.yaw);
  const a = Math.max(0, Math.abs(dx * c - dz * s) - width * p.height),
    b = Math.max(0, Math.abs(dx * s + dz * c) - depth * p.height);
  return a * a + b * b < r * r;
}
export function canStep(from, x, z, units = []) {
  const r = 0.22;
  if (units.some(u => u.hp > 0 && Math.hypot(x-u.root.position.x, z-u.root.position.z) < .45)) return false;
  if (inYard(x,z)) return inYard(from.x,from.z) && yardStep(from,x,z);
  if (inYard(from.x,from.z) || blocksAnnex(x,z,r) || PROPS.some(p => blocksProp(p,x,z,r))) return false;
  if (
    z < 6 &&
    x > 1.98 - r &&
    x < 2.28 + r &&
    (z < DOOR.far + r || z > DOOR.near - r) &&
    (z < CABLE_SHOP.hallDoor[0] + r || z > CABLE_SHOP.hallDoor[1] - r)
  )
    return false;
  return (
    [
      [0, 0],
      [r, r],
      [r, -r],
      [-r, r],
      [-r, -r],
    ].every(([dx, dz]) => footprint(x + dx, z + dz)) &&
    Math.abs(floorAt(from.x, from.z) - floorAt(x, z)) < 0.24
  );
}
export function movePlayer(pos, dx, dz, units = [], blocksFixture) {
  // Slide along obstructions, taking short steps even after a slow frame.
  const count = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.08));
  for (let i = 0; i < count; i++) {
    const x = pos.x + dx / count;
    if (!blocksFixture?.(x, pos.z) && canStep(pos, x, pos.z, units)) pos.x = x;
    const z = pos.z + dz / count;
    if (!blocksFixture?.(pos.x, z) && canStep(pos, pos.x, z, units)) pos.z = z;
  }
}
export function nearTerminal(pos) {
  return (
    floorAt(pos.x, pos.z) > 3.34 &&
    Math.hypot(pos.x - TERMINAL.x, pos.z - TERMINAL.z) < 1.55
  );
}

export function rescueAccess(a, b, blocksFixture) {
  if (Math.hypot(a.x-b.x, a.z-b.z) >= 1.65) return "far";
  return reachable(a,b,blocksFixture) ? "clear" : "blocked";
}

export function withinRescueReach(a, b, blocksFixture) {
  return rescueAccess(a,b,blocksFixture) === "clear";
}

export function reachable(a, b, blocksFixture) {
  const count = Math.max(1, Math.ceil(Math.hypot(a.x - b.x, a.z - b.z) / 0.12));
  let last = a;
  for (let i = 1; i <= count; i++) {
    const p = {
      x: a.x + ((b.x - a.x) * i) / count,
      z: a.z + ((b.z - a.z) * i) / count,
    };
    if (blocksFixture?.(p.x, p.z) || !canStep(last, p.x, p.z)) return false;
    last = p;
  }
  return true;
}
