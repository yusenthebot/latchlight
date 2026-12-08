// Local +Z faces into the room. Both walkers cross the same marked hatch.
function entry(name, x, z, yaw) {
  const nx = Math.sin(yaw), nz = Math.cos(yaw);
  x += 0.83 * nx;
  z += 0.83 * nz;
  const point = (lane, depth) => ({
    x: x + nz * lane + nx * depth,
    z: z - nx * lane + nz * depth,
  });
  const lanes = [-0.34, 0.34];
  return {
    name, x, z, yaw,
    backs: lanes.map(lane => point(lane, -0.55)),
    points: lanes.map(lane => point(lane, 0.84)),
  };
}

export const responseEntries = [
  entry("维修车间", 16.12, 1.2, Math.PI / 2),
  entry("发电机房", 35.88, 2.5, -Math.PI / 2),
  entry("装配间", 6.12, 1.25, Math.PI / 2),
  entry("收货库", 12.2, -20.88, 0),
];
export const responseAnswerDelay = 1.7;
export const responseStrikeDelay = 1.05;
export const responseDoorDelay = 0.72;
const crossingSeconds = 0.9;
const laneDelay = 0.18;
export const responseCrossingSeconds = crossingSeconds + laneDelay;
export const responseHoldOpen = 1.35;
export const responseClosingSeconds = 1.65;

export function crossing(gate, lane, arrival) {
  const { backs, points } = responseEntries[gate];
  return { from: backs[lane], to: points[lane], start: arrival + lane * laneDelay };
}

export function stepThroughHatch(enemy, now) {
  const { from, to, start } = enemy.entry;
  const t = Math.max(0, Math.min(1, (now - start) / crossingSeconds));
  enemy.x = from.x + t * (to.x - from.x);
  enemy.z = from.z + t * (to.z - from.z);
  enemy.speed = t > 0 ? Math.hypot(to.x - from.x, to.z - from.z) / crossingSeconds : 0;
  if (t === 1) delete enemy.entry;
}
