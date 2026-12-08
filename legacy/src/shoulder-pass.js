import { shoulderPassRelease } from "./infected-state.js";
import { reachable } from "./route.js";

// Each body faces local +Z. Prefer holding the current shoulder through a squeeze,
// even when a third body briefly comes closer on the opposite side.
function closeSide(actor, group, position, yaw, currentSide) {
  const sn = Math.sin(yaw), cs = Math.cos(yaw);
  let nearest = .98 ** 2, side = 0;
  for (const peer of group) {
    if (peer === actor || !peer.hp || peer.sleeping) continue;
    const other = peer.root?.position ?? peer;
    const dx = other.x-position.x, dz = other.z-position.z;
    const d2 = dx*dx + dz*dz;
    if (d2 > 1.14 ** 2) continue;
    const lateral = dx*cs - dz*sn, ahead = dx*sn + dz*cs;
    const sign = Math.sign(lateral), keeping = currentSide === sign;
    if (Math.abs(lateral) < (keeping ? .11 : .19) || ahead < (keeping ? -.32 : -.09)) continue;
    if (!keeping && d2 >= nearest) continue;
    if (!reachable(position, other)) continue;
    if (keeping) return sign;
    nearest = d2;
    side = sign;
  }
  return side;
}

export function shoulderPassFor(actor, group, position, yaw, now, moving) {
  const prior = actor.shoulderPass;
  if (prior?.releaseAt != null && now < prior.releaseAt + shoulderPassRelease) return prior;
  const active = prior?.releaseAt == null ? prior : null;
  const side = moving ? closeSide(actor, group, position, yaw, active?.side) : 0;
  if (active && active.side !== side) return {...active, releaseAt:now};
  return active ?? (side ? {at:now, side} : null);
}
