import { areaName, BAYS } from "../src/annex.js";
import { entrances } from "../src/reinforcements.js";
import { nearestWalkNode } from "../src/walk-grid.js";
import { behindRoomWall } from "../src/room-acoustics.js";
import { canStep } from "../src/route.js";

// Keep reserves in the room beyond the sounding curtain, including when
// the squad enters that room during the warning.
const reserves = [
  [
    [18, -20],
    [18.95, -19.8],
    [25, -17.5],
    [25.85, -17.3],
    [16.45, -8.45],
    [25.55, -8.36],
  ],
  [
    [33.5, 6],
    [34.45, 6.2],
    [34.5, -7.5],
    [35.35, -7.3],
  ],
  [
    [7, 6],
    [7.95, 6.2],
    [14.5, 3],
    [15.45, 3.2],
  ],
];
export const entryClearance = 4;
const gap = ([x, z], p) => Math.hypot(p.x - x, p.z - z);

// The front pair is already in the room. Budget the optional followers against
// every awake infected and the ammunition for the weapons currently in hand.
export function reserveCapacity(wave, players, enemies) {
  if (players.some(p => p.hp <= 45 || p.aid || p.fieldPatching || p.patching)) return 0;
  const awake = enemies.filter(e => e.hp && !e.sleeping).length;
  const rounds = players.reduce((total,p) =>
    total + p.ammo[p.slot] + p.reserve[p.slot], 0);
  return Math.max(0, Math.min(2 + wave * 2, Math.floor((rounds - 2) / 3)) - awake);
}

export function reserveCount(wave, players, enemies) {
  if (!wave) return 0;
  const cleared = enemies.filter(e => e.holdWave === wave - 1 && !e.hp &&
    e.downAt != null && e.downAt - e.spawnedAt <= 6).length;
  return Math.min(cleared * wave, wave * 2, reserveCapacity(wave, players, enemies));
}

export function chooseGate(used, players) {
  const available = entrances.map((_, i) => i).filter((i) => !used.includes(i));
  return (
    available.find((i) =>
      players.every(
        (p) =>
          areaName(p.x, p.z) !== entrances[i].name &&
          !(
            Math.hypot(p.x - entrances[i].x, p.z - entrances[i].z) < 1.6 &&
            entrances[i].spawn.some((pt) => exposedEntry(p, pt))
          ) &&
          entrances[i].spawn.every((point) => gap(point, p) >= entryClearance),
      ),
    ) ?? available[0]
  );
}

// Conservative horizontal view cone; open doors keep the room beyond visible.
export function exposedEntry(p, [x, z]) {
  const dx = x - p.x,
    dz = z - p.z;
  return (
    -dx * Math.sin(p.yaw) - dz * Math.cos(p.yaw) > 0.2 * Math.hypot(dx, dz) &&
    !behindRoomWall(p, { x, z })
  );
}

export function entryPoints(index, players, enemies) {
  const gate = entrances[index];
  const clear = ([x, z]) =>
    canStep({ x, z }, x, z) &&
    players.every((p) => gap([x, z], p) >= entryClearance) &&
    enemies.every((e) => !e.hp || gap([x, z], e) >= 0.55);
  if (
    gate.spawn.every(
      (point) => clear(point) && players.every((p) => !exposedEntry(p, point)),
    )
  )
    return gate.spawn;

  const choices = [];
  function consider(points) {
    for (const point of points) {
      if (!clear(point)) continue;
      choices.push({
        point,
        watched: players.filter((p) => exposedEntry(p, point)).length,
        clearance: Math.min(...players.map((p) => gap(point, p))),
      });
    }
    choices.sort((a, b) => a.watched - b.watched || b.clearance - a.clearance);
    for (const first of choices) {
      const second = choices.find(
        ({ point }) =>
          Math.hypot(point[0] - first.point[0], point[1] - first.point[1]) >=
          0.8,
      );
      if (second) return [first, second];
    }
    return null;
  }
  let pair = consider([...gate.spawn, ...reserves[index]]);
  if (!pair || pair.some((p) => p.watched)) {
    const [, l, r, n, s] = BAYS.find(([name]) => name === gate.name);
    const extra = [];
    for (let x = l + 0.75; x < r - 0.5; x += 1.5)
      for (let z = n + 0.75; z < s - 0.5; z += 1.5)
        if (nearestWalkNode(x, z, true)) extra.push([x, z]);
    pair = consider(extra);
  }
  return pair?.map((choice) => choice.point) ?? null;
}
