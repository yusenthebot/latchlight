import { PACK } from "./chapter.js";

export const benchActionSeconds = 2.4;

// The rifle pouch holds six rounds. A partial pouch can carry the remaining reserve.
export function handoffCount(item, donor, partner) {
  if (item === "rifle")
    return Math.max(
      0,
      Math.min(6, donor.reserve[1], 1000 - partner.reserve[1]),
    );
  if (
    item === "patch" &&
    donor.patches > 0 &&
    partner.patches < Number.MAX_SAFE_INTEGER
  )
    return 1;
  return 0;
}

export function repairedArmor(hp) {
  return Math.min(100, hp + PACK.repair);
}
