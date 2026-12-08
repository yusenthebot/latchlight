import { mapAnchor, mapTrail, nearestWalkNode, nextStep, walkReachable as reachable, walkSpacing } from "../src/walk-grid.js";
export { pursuitField, nextStep } from "../src/walk-grid.js";

const distances = new WeakMap();
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// All walk-grid links span one cell. Memoize only branches visited by the horde.
function pathLength(here, field) {
  if (!field || !here || field.toward[here.index] < 0) return Infinity;
  let known = distances.get(field);
  if (!known) {
    known = new Map([[field.target.index, 0]]);
    distances.set(field, known);
  }
  let at = here.index, cells = 0;
  while (!known.has(at)) {
    at = field.toward[at];
    cells++;
  }
  const length = known.get(at) + cells;
  at = here.index;
  for (let remaining = length; !known.has(at); remaining--) {
    known.set(at, remaining);
    at = field.toward[at];
  }
  return length;
}

// Narrow strips beside a rail or a rotated prop may have no connected cell at the feet.
const entrances = new WeakMap();
function targetEntrance(player) {
  const cached = entrances.get(player);
  // Small movements along the same strip only extend the final, unobstructed leg.
  if (cached?.anchor && distance(player, cached.point) < 0.65 && reachable(cached.point, player))
    return cached;
  const point = { x: player.x, z: player.z };
  const entrance = { point, anchor: mapAnchor(point) };
  entrances.set(player, entrance);
  return entrance;
}
const detours = new WeakMap();
function detour(enemy, player) {
  let trails = detours.get(enemy);
  if (!trails) {
    trails = new WeakMap();
    detours.set(enemy, trails);
  }
  const entrance = targetEntrance(player);
  if (!entrance.anchor) return null;
  if (!trails.has(player)) trails.set(player, mapTrail());
  const path = trails.get(player)(enemy, entrance.point, entrance.anchor);
  let length = distance(entrance.point, player);
  for (let i = 1; i < path.length; i++) length += distance(path[i - 1], path[i]);
  return path.length > 1 ? { length, waypoint: path[1] } : null;
}

// A group can straddle a single walk-grid cell. Aim farther along the same
// clear corridor so neighbors do not circle that cell from opposing sides.
export function crowdWaypoint(enemy, waypoint, player, field) {
  if (!field) return waypoint;
  for (let i = 0; i < 5 && waypoint?.index != null; i++) {
    if (field.toward[waypoint.index] < 0 && waypoint !== field.target) break;
    const next = nextStep(enemy, player, field, waypoint);
    if (next === waypoint || !reachable(enemy, next)) break;
    waypoint = next;
  }
  return waypoint;
}

function approach(enemy, player, here, field) {
  const direct = distance(enemy, player);
  if (direct < 3 && reachable(enemy, player))
    return { length: direct, waypoint: player };
  if (here && field && field.toward[here.index] >= 0 &&
      reachable(field.target, player) && reachable(enemy, here)) {
    const waypoint = nextStep(enemy, player, field, here);
    if (reachable(enemy, waypoint)) {
      const length = distance(enemy, here) + pathLength(here, field) * walkSpacing
        + distance(field.target, player);
      return { length, waypoint };
    }
  }
  return detour(enemy, player);
}

// A remembered sound takes priority. Otherwise follow the shortest walkable approach,
// keeping the current target when the two routes differ by less than a stride.
export function choosePursuit(enemy, players, fields, heard = null) {
  const here = nearestWalkNode(enemy.x, enemy.z);
  let best = null, bestCost = Infinity, fallback = null, closest = Infinity;
  for (const player of players) {
    if (!player.hp || (heard && player !== heard)) continue;
    const field = fields.get(player.id);
    const plan = approach(enemy, player, here, field);
    if (plan) {
      const cost = plan.length - (player.id === enemy.pursuedId ? 0.65 : 0);
      if (cost < bestCost) {
        best = { target: player, waypoint: plan.waypoint };
        bestCost = cost;
      }
    } else if (distance(enemy, player) < closest) {
      closest = distance(enemy, player);
      fallback = { target: player, waypoint: nextStep(enemy, field?.target ?? enemy, field) };
    }
  }
  return best ?? fallback;
}
