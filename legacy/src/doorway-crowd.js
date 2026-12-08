import { CABLE_SHOP, PARTITIONS } from "./annex.js";
import { DOOR, reachable } from "./route.js";

const thresholds = [
  ...PARTITIONS.filter(wall => wall.lintel),
  {axis:"x", at:CABLE_SHOP.left, lo:CABLE_SHOP.hallDoor[0], hi:CABLE_SHOP.hallDoor[1]},
  {axis:"x", at:CABLE_SHOP.left, lo:DOOR.far, hi:DOOR.near},
];
function entering(position, x, z) {
  return thresholds.some(door => {
    const alongX = door.axis === "x";
    const across = alongX ? x : z;
    if (Math.abs(across) < .70) return false;
    const ahead = (door.at-position[door.axis]) * Math.sign(across);
    const lateral = alongX ? position.z : position.x;
    return ahead > -.4 && ahead < 1.5 && lateral >= door.lo && lateral <= door.hi;
  });
}
const clamp = n => Math.min(1, Math.max(0,n));

// A worker approaching an occupied threshold sees the back immediately in its path.
// Crossing shoulders and players do not form a queue. Always retain enough pace
// for the existing collision solver to slide around a stationary leader.
export function doorwayPressure(position, x, z, neighbors) {
  if (!neighbors.length || !entering(position,x,z)) return 0;
  let load = 0;
  for (const neighbor of neighbors) {
    if (!neighbor.hp || neighbor.infected === false) continue;
    const p = neighbor.root.position;
    if (p.sleeping || neighbor.sleeping) continue;
    const dx = p.x-position.x, dz = p.z-position.z;
    const forward = dx*x + dz*z, across = Math.abs(dx*z-dz*x);
    if (forward < .27 || forward >= .94 || across >= .31) continue;
    const yaw = neighbor.root.rotation?.y ?? p.yaw;
    if (Math.sin(yaw)*x+Math.cos(yaw)*z < .45 || !reachable(position,p)) continue;
    load = Math.max(load, clamp((.94-forward)/.44) * clamp((.31-across)/.16));
  }
  return Math.round(load*32)/32;
}

export function advanceDoorwayBrake(previous, target, dt) {
  const change = Math.max(-dt/.16, Math.min(dt/.12, target-previous));
  return Math.round(1000*(previous+change))/1000;
}

export function doorwayPace(speed, pressure) {
  return speed * (1-.55*pressure);
}
