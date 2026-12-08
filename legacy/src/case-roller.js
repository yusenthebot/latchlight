import { ROLLER } from "./transfer-gallery.js";
import { floorAt, reachable } from "./route.js";

export const rackTravelSeconds = 6;
const placingSeconds = 0.34;
const accelerationSeconds = 0.43;
const movingSeconds = rackTravelSeconds - placingSeconds;
const clamp01 = value => Math.max(0, Math.min(1, value));
const mix = (from, to, t) => from + (to - from) * t;

export function rackRollProgress(roller, now) {
  const age = Math.max(0, Math.min(movingSeconds, Math.min(now, roller.stoppedAt ?? Infinity) - roller.at - placingSeconds));
  const ramp = accelerationSeconds;
  const coastDistance = movingSeconds - ramp;
  if (age < ramp) return age * age / (2 * ramp * coastDistance);
  const left = movingSeconds - age;
  if (left < ramp) return 1 - left * left / (2 * ramp * coastDistance);
  return (age - 0.5 * ramp) / coastDistance;
}

export function caseHandPose(holder) {
  const { x, z, yaw } = holder;
  return {
    x: x + 0.34 * Math.cos(yaw) - 0.12 * Math.sin(yaw),
    y: floorAt(x, z) + (holder.crouch ? 0.44 : 0.69),
    z: z - 0.34 * Math.sin(yaw) - 0.12 * Math.cos(yaw),
    yaw,
  };
}

// Interact from the marked aisle beside the table. Line of travel to the
// standing position uses floor collision; the box itself sits above solid steel.
export function atRollerEnd(player, loading) {
  const access = loading ? ROLLER.loadAccess : ROLLER.unloadAccess;
  return Math.hypot(player.x - access.x, player.z - access.z) < 0.62 &&
    reachable(player, access);
}

export function rollerCasePose(roller, now) {
  now = Math.min(now, roller.stoppedAt ?? Infinity);
  const place = clamp01((now - roller.at) / placingSeconds);
  if (place < 1) {
    const from = roller.from;
    const t = place * place * (3 - 2 * place);
    const turn = Math.atan2(Math.sin(-from.yaw), Math.cos(-from.yaw));
    return {
      x: mix(from.x, ROLLER.load.x, t),
      y: mix(from.y, ROLLER.top, t) + Math.sin(Math.PI * t) * 0.18,
      z: mix(from.z, ROLLER.load.z, t),
      yaw: from.yaw + turn * t,
    };
  }
  const along = rackRollProgress(roller, now);
  return { x: mix(ROLLER.load.x, ROLLER.unload.x, along), y: ROLLER.top, z: ROLLER.z, yaw: 0 };
}
