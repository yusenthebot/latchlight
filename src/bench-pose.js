import { benchActionSeconds } from "./safehouse.js";
import { floorAt } from "./route.js";

// The equipment check is filmed on the level part of the terminal landing.
const z = -15.05;
export const benchPlaces = [0.68, 1.25].map((x, seat) => ({
  x, y: floorAt(x, z), z, heading: seat ? -2.20 : 2.20,
}));

export function benchReach(age) {
  if (!(age >= 0 && age < benchActionSeconds)) return 0;
  const t = Math.min(1, age / 0.68, (benchActionSeconds - age) / 0.65);
  return t * t * (3 - 2 * t);
}

// Position on the vest front, in the same frame as the standing crew mesh.
export function benchVest(out, seat, age) {
  const {x, y, z, heading} = benchPlaces[seat];
  const along = 0.175, across = 0.018 * Math.sin(age * 8);
  return out.set(x + Math.sin(heading) * along + Math.cos(heading) * across,
    y + 1.285 + 0.018 * Math.cos(age * 8), z + Math.cos(heading) * along - Math.sin(heading) * across);
}
