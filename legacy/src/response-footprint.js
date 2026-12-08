import { responseEntries } from "./response-entry.js";

export const innerHalf = .90, outerHalf = 1.01, depth = .80;

export function touches(x, z, left, right, back, front, radius) {
  const dx = Math.max(left - x, 0, x - right);
  const dz = Math.max(back - z, 0, z - front);
  return dx * dx + dz * dz < radius * radius;
}

// Permanent side posts and back panel. The rolling leaf has its own live clearance.
export function hitsFrame(across, along, radius) {
  return touches(Math.abs(across), along, innerHalf, outerHalf, -depth, .045, radius) ||
    touches(across, along, -innerHalf, innerHalf, -.805, -.7775, radius);
}

const frames = responseEntries.map(({x,z,yaw}) => ({x,z,cs:Math.cos(yaw),sn:Math.sin(yaw)}));
export function blocksResponseFrame(x, z, radius = .22) {
  for (const f of frames) {
    const dx = x-f.x, dz = z-f.z;
    if (Math.abs(dx) > 1.4+radius || Math.abs(dz) > 1.4+radius) continue;
    if (hitsFrame(dx*f.cs-dz*f.sn, dx*f.sn+dz*f.cs, radius)) return true;
  }
  return false;
}
