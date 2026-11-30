import { reachable } from "./route.js";
import { PACK } from "./chapter.js";

// The donor reaches the facing side of the vest with the left hand.
export function atVest(donor, buddy) {
  const dx = buddy.x - donor.x, dz = buddy.z - donor.z;
  const range = Math.hypot(dx, dz);
  return range < 0.96 && -Math.sin(donor.yaw) * dx - Math.cos(donor.yaw) * dz > range * 0.55 &&
    reachable(donor, buddy);
}

export function repairPrompt(self, peer, cargo) {
  if (self.fieldPatching > 0 || peer.fieldPatching > 0) {
    const ours = self.fieldPatching > 0;
    const seconds = ours ? self.fieldPatching : peer.fieldPatching;
    return (ours ? "正在修补搭档护甲" : "搭档正在帮你修补") + "　" +
      Math.min(99, Math.floor(100 * seconds / PACK.patchTime)) + "%";
  }
  if (self.patches > 0 && peer.hp > 0 && peer.hp < 100 &&
      cargo?.carrier !== self.id && atVest(self, peer))
    return self.hp < 100 ? "停稳　X 修补搭档 · H 修补自己" : "两人停稳，按住 X 修补搭档护甲";
  return "";
}

export function vestContact(point, donor, buddy, seconds) {
  const heading = Math.atan2(buddy.x-donor.x, buddy.z-donor.z);
  const t = Math.min(1, seconds/PACK.patchTime);
  const side = 0.065 * Math.sin(t * Math.PI * 2);
  const depth = 0.19 + 0.07 * Math.max(0, 1 - t * 5);
  point.set(buddy.x - depth * Math.sin(heading) + side * Math.cos(heading),
    buddy.y + (buddy.crouch ? 0.91 : 1.31) - 0.075*t,
    buddy.z - depth * Math.cos(heading) - side * Math.sin(heading));
  return heading;
}
