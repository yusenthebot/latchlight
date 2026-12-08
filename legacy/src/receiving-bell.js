import { reachable } from "./route.js";

export const bellHandle = { x: 12.9, z: -7.43 };
export const bellGong = { x: 12.9, z: -8.18 };
export const bellStop = { x: 12.9, z: -8.84 };
export const sleeperHome = { x: 12.5, z: -19.5 };

export function atBellHandle(p) {
  return (
    p.z > -7.9 &&
    Math.hypot(p.x - bellHandle.x, p.z - bellHandle.z) < 1.05 &&
    reachable(p, bellHandle)
  );
}
