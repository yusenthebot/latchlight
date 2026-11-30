import { TRANSFER_BENCH } from "./annex.js";
import { canStep, floorAt, reachable } from "./route.js";

export function droppedCase(state) {
  return state?.stage === "deliver" && state.cargo?.carrier == null && state.cargo?.dropped;
}

function clearRest(player, point) {
  return reachable(player, point) && [-0.065, 0.065].every(dx =>
    [-0.065, 0.065].every(dz => canStep(point, point.x + dx, point.z + dz)));
}

function restingPoint(player, candidates) {
  for (const point of candidates) {
    if (clearRest(player, point)) return point;
  }
  // Corners and stair landings can admit a boot but not the wider case.
  for (const radius of [0.18, 0.36, 0.45, 0.6, 0.85]) {
    for (let i = 0; i < 64; i++) {
      const angle = i * Math.PI / 32;
      const point = { x: player.x + radius * Math.cos(angle), z: player.z + radius * Math.sin(angle) };
      if (clearRest(player, point)) return point;
    }
  }
  return { x: player.x, z: player.z };
}

export function releaseCase(player, at, docked) {
  const yaw = player.yaw, c = Math.cos(yaw), s = Math.sin(yaw);
  const offset = (side, forward) => ({
    x: player.x + side * c - forward * s,
    z: player.z - side * s - forward * c,
  });
  const hand = offset(0.34, 0.12);
  let from = reachable(player, hand) ? hand : player;
  let height = floorAt(player.x, player.z) + (player.crouch ? 0.44 : 0.69);
  let lip = from, slide = 0;
  const candidates = [];
  if (docked) {
    from = TRANSFER_BENCH;
    height = from.height + 0.088;
    const dx = player.x - from.x, dz = player.z - from.z;
    // Distance along the release line to the edge of the 0.96 x 0.57 m roller bed.
    const fraction = Math.min(1, 0.49 / Math.abs(dx), 0.30 / Math.abs(dz));
    lip = { x: from.x + dx * fraction, z: from.z + dz * fraction };
    slide = 0.24;
    for (const ratio of [0.48, 0.61, 0.74, 0.88]) {
      const point = { x: from.x + dx * ratio, z: from.z + dz * ratio };
      if (Math.hypot(point.x - player.x, point.z - player.z) < 1.1) candidates.push(point);
    }
  }
  candidates.push(offset(0.34, 0.21), offset(-0.26, 0.18), offset(0, 0.24), offset(0, -0.24));
  const rest = restingPoint(player, candidates);
  const ground = floorAt(rest.x, rest.z) + 0.01;
  const impact = slide + Math.sqrt(2 * Math.max(0.02, height - ground) / 9.8);
  return { ...rest, release: { at, x: from.x, z: from.z, y: height,
    lipX: lip.x, lipZ: lip.z, yaw: docked ? 0 : yaw, slide, impact } };
}

export const caseRebound = 0.17;

export function fallingCasePose(cargo, age) {
  const r = cargo.release;
  age = Math.max(0, age);
  const glide = r.slide ? Math.min(1, age / r.slide) : 1;
  const fall = Math.min(1, Math.max(0, (age - r.slide) / (r.impact - r.slide)));
  const bounce = Math.min(1, Math.max(0, (age - r.impact) / caseRebound));
  const hop = 4 * bounce * (1 - bounce);
  const ground = floorAt(cargo.x, cargo.z) + 0.01;
  const roll = fall < 1 ? -0.19 * fall : -0.19 * (1 - bounce) + 0.10 * hop;
  return {
    x: r.x + (r.lipX - r.x) * glide + (cargo.x - r.lipX) * fall,
    z: r.z + (r.lipZ - r.z) * glide + (cargo.z - r.lipZ) * fall,
    y: r.y + (ground - r.y) * fall * fall + 0.035 * hop + 0.219 * Math.abs(Math.sin(roll)),
    yaw: r.yaw + 0.17 * fall, roll,
  };
}
