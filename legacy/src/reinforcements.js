import { areaName } from "./annex.js";

// Three workshop doorways. Each pair approaches from the room beyond its curtain.
export const entrances = [
  {
    name: "转运厅",
    x: 21.35,
    z: -8,
    yaw: 0,
    width: 3.5,
    spawn: [
      [21, -13.7],
      [20.5, -14.8],
    ],
  },
  {
    name: "发电机房",
    x: 26,
    z: 0.5,
    yaw: -Math.PI / 2,
    width: 2.6,
    spawn: [
      [30, -2],
      [29, 0.4],
    ],
  },
  {
    name: "装配间",
    x: 16,
    z: -3.6,
    yaw: Math.PI / 2,
    width: 2.6,
    spawn: [
      [10.3, -4.2],
      [10.5, -6.4],
    ],
  },
];
const curtainAxes = entrances.map(gate => ({cos:Math.cos(gate.yaw), sin:Math.sin(gate.yaw)}));

export function curtainContact(index, person) {
  const gate = entrances[index], {cos, sin} = curtainAxes[index];
  const dx = person.x - gate.x, dz = person.z - gate.z;
  const along = dx * cos - dz * sin, across = dx * sin + dz * cos;
  if (Math.abs(across) >= 0.57 || Math.abs(along) > gate.width * 0.5 + 0.48) return null;
  return {along, across};
}

// The signed gate number records which face of the vinyl the body first met.
// Only bodies in contact occupy the packet, including when a client reconnects.
export function occupiedCurtainSides(previous, players, enemies) {
  let next;
  function record(person, kind) {
    if (!person.hp) return;
    for (let i = 0; i < entrances.length; i++) {
      const contact = curtainContact(i, person);
      if (!contact) continue;
      const key = kind + person.id;
      const old = previous?.[key], number = i + 1;
      next ??= {};
      next[key] = Math.abs(old) === number ? old : contact.across >= 0 ? number : -number;
      return;
    }
  }
  for (const player of players) record(player, "player-");
  for (const enemy of enemies) record(enemy, "infected-");
  return next;
}
export const warningSeconds = 2.3;
export const impacts = [0.16, 1.06, 1.77];
function recoil(t, strength) {
  return t >= 0 && t < 1.8 ? strength * Math.exp(-t * 3.4) * Math.sin(t * 12.5) : 0;
}

export function curtainSwing(time, sinceRebound = -1) {
  let angle = 0;
  for (const [index, at] of impacts.entries()) {
    angle += recoil(time - at, 0.49 + 0.2 * index);
  }
  return angle + recoil(sinceRebound, 0.93);
}
export function audibleImpacts(cue, from, to) {
  if (!cue || from == null || from >= to) return [];
  const crossed = at => from < at && at <= to && to - at < 0.3;
  const beats = impacts.flatMap((offset, index) => crossed(cue.at + offset) ? [index] : []);
  if (cue.reboundAt != null && crossed(cue.reboundAt)) beats.push(3);
  return beats;
}

// The near-door radio hint starts with the first audible impact.
export function canReportGate(stage, cue, now, sender) {
  if (
    stage !== "hold" ||
    !cue ||
    !sender.hp ||
    now < cue.at + impacts[0] ||
    now > cue.arrival + 1.4
  )
    return false;
  const gate = entrances[cue.gate];
  const room = areaName(sender.x, sender.z);
  return (
    (room === "维修车间" || room === gate.name) &&
    Math.hypot(sender.x - gate.x, sender.z - gate.z) <= 8
  );
}
