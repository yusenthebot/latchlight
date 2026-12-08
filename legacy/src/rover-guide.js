import { LIFT, aboardLift } from "./annex.js";

// The route keeps a wider turning envelope than the physical chassis.
export const ROVER_RADIUS = 0.60;
const contactRadius = 0.31; // The stowed model sweeps 0.297 m from the centre.
export const ROVER_ROUTE = [
  [20.60, -17.20], [21.10, -12.70], [21.10, -4.90], [19.00, -3.55],
  [11.30, -3.55], [11.15, 5.47], [9.60, 6.45], [9.55, 7.85], [7.55, 8.62],
].map(([x, z]) => ({ x, z }));

const lengths = ROVER_ROUTE.slice(1).map((p, i) =>
  Math.hypot(p.x - ROVER_ROUTE[i].x, p.z - ROVER_ROUTE[i].z));
const distances = [0];
for (const length of lengths) distances.push(distances.at(-1) + length);
const cruise = 1.25, brake = 1.8, turnRate = 1.55;
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export function newRoverGuide() {
  return { ...ROVER_ROUTE[0], yaw: 0, headYaw: 0, speed: 0, phase: "standby", next: 1, waiting: false };
}

export function roverGuideFrame(guide) {
  if (!guide) return null;
  const { x, z, yaw, headYaw, speed, phase } = guide;
  return { x, z, yaw, headYaw, speed, phase };
}

export function roverDeckHeight(x, z) {
  const berth = ROVER_ROUTE[0];
  const t = clamp((Math.hypot(x - berth.x, z - berth.z) - .40) / .27, 0, 1);
  return .022 * (1 - t * t * (3 - 2 * t));
}

export function turnRoverHead(guide, players, dt) {
  let target = 0;
  if (guide.phase === "wait" || guide.phase === "yield") {
    let nearest = Infinity;
    for (const actor of players) {
      const dx = actor.x - guide.x, dz = actor.z - guide.z, range = dx*dx + dz*dz;
      if (range < nearest) {
        nearest = range;
        target = clamp(wrap(Math.atan2(dx, dz) - guide.yaw), -.56, .56);
      }
    }
  }
  guide.headYaw += (target - guide.headYaw) * (1 - Math.exp(-3.5 * dt));
}

export function blocksRoverGuide(guide, x, z, radius = 0.22) {
  return !!guide && Math.hypot(x - guide.x, z - guide.z) < contactRadius + radius;
}

function routePosition(actor) {
  let nearest = Infinity, along = 0;
  for (let i = 0; i < lengths.length; i++) {
    const start = ROVER_ROUTE[i], end = ROVER_ROUTE[i + 1], length = lengths[i];
    const dx = end.x - start.x, dz = end.z - start.z;
    const t = clamp(((actor.x - start.x) * dx + (actor.z - start.z) * dz) / length ** 2, 0, 1);
    const offset = Math.hypot(actor.x - start.x - t * dx, actor.z - start.z - t * dz);
    if (offset < nearest) {
      nearest = offset;
      along = distances[i] + t * length;
    }
  }
  return { along, offset: nearest };
}

function stop(guide, phase) {
  guide.speed = 0;
  guide.phase = phase;
}

function turn(guide, yaw, dt) {
  const error = wrap(yaw - guide.yaw);
  guide.yaw = wrap(guide.yaw + clamp(error, -turnRate * dt, turnRate * dt));
  return Math.abs(wrap(yaw - guide.yaw)) < 0.015;
}

function occupiesLane(guide, actor, dx, dz, range) {
  const ax = actor.x - guide.x, az = actor.z - guide.z;
  const forward = ax * dx + az * dz;
  if (forward <= 0) return false;
  const t = Math.min(forward, range);
  return Math.hypot(ax - dx * t, az - dz * t) < ROVER_RADIUS + 0.30;
}

export function stepRoverGuide(guide, players, enemies, dt) {
  if (!guide || !(dt > 0) || guide.phase === "parked") return;
  const end = ROVER_ROUTE[guide.next];
  if (!end) {
    const facing = Math.atan2(LIFT.x - guide.x, LIFT.z - guide.z);
    stop(guide, turn(guide, facing, dt) ? "parked" : "turn");
    return;
  }

  const dx = end.x - guide.x, dz = end.z - guide.z, remaining = Math.hypot(dx, dz);
  const along = distances[guide.next] - remaining;
  const maxGap = guide.waiting ? 4.2 : 6.4;
  guide.waiting = players.some(p => {
    if (aboardLift(p)) return false;
    if (!p.hp) return true;
    const crew = routePosition(p);
    return crew.along <= along + 1 && along - crew.along + crew.offset > maxGap;
  });
  if (guide.waiting || players.length < 2) return stop(guide, "wait");
  const nx = dx / remaining, nz = dz / remaining;
  if (!turn(guide, Math.atan2(nx, nz), dt)) return stop(guide, "turn");

  const reach = Math.min(remaining, 0.34 + guide.speed * 0.42);
  if (players.some(p => occupiesLane(guide, p, nx, nz, reach)) ||
      enemies.some(e => e.hp > 0 && occupiesLane(guide, e, nx, nz, reach)))
    return stop(guide, "yield");

  guide.phase = "travel";
  guide.speed = Math.min(cruise, guide.speed + 1.5 * dt, Math.sqrt(2 * brake * remaining));
  const step = Math.min(remaining, guide.speed * dt);
  guide.x += nx * step;
  guide.z += nz * step;
  if (step === remaining) {
    guide.x = end.x;
    guide.z = end.z;
    guide.next++;
    guide.speed = 0;
    guide.phase = "turn";
  }
}

export function haltRoverGuide(guide) {
  if (guide && guide.phase !== "parked") stop(guide, "stopped");
}
