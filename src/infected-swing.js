// Local +Z runs through the extended hand. The width includes the survivor's shoulder.
export function inSwipeLane(origin, yaw, target) {
  const dx = target.x - origin.x;
  const dz = target.z - origin.z;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const forward = dx * sin + dz * cos;
  const across = dx * cos - dz * sin;
  return forward >= 0 && Math.abs(across) <= 0.42 + 0.08 * forward;
}

// Turn along the short arc before committing. Once the arm starts, yaw stays locked.
export function turnIntoSwipe(yaw, targetYaw, dt) {
  const difference = Math.atan2(Math.sin(targetYaw - yaw), Math.cos(targetYaw - yaw));
  const step = 4.8 * dt;
  return Math.abs(difference) <= step ? targetYaw : yaw + Math.sign(difference) * step;
}

// World bearing from the survivor to the attacker, sampled at contact.
export function strikeBearing(origin, target, strikeYaw) {
  const dx = origin.x - target.x, dz = origin.z - target.z;
  return Math.hypot(dx, dz) > 0.001 ? Math.atan2(dx, dz) : strikeYaw + Math.PI;
}


// Follow the direction actually travelled. A blocked shoulder or a turn in a
// doorway changes the feet first; the torso catches up on the short arc.
export function chaseHeading(yaw, dx, dz, dt) {
  if (dx * dx + dz * dz < 1e-8) return yaw;
  const desired = Math.atan2(dx, dz);
  const difference = Math.atan2(Math.sin(desired - yaw), Math.cos(desired - yaw));
  const step = Math.min(Math.abs(difference) * (1 - Math.exp(-10 * dt)), 4.8 * dt);
  return yaw + Math.sign(difference) * step;
}

// Within arm's reach, the survivor can also be noticed at the edge of the body.
export function withinSightArc(yaw, dx, dz, range) {
  return range <= 2.1 || Math.sin(yaw) * dx + Math.cos(yaw) * dz >= -.20 * range;
}

export function lookAlong(yaw, dx, dz) {
  if (dx * dx + dz * dz < 1e-8) return 0;
  const delta = Math.atan2(dx, dz) - yaw;
  return Math.max(-0.85, Math.min(0.85, Math.atan2(Math.sin(delta), Math.cos(delta))));
}
