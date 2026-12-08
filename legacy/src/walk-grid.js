import { LIFT } from "./annex.js";
import { GALLERY } from "./transfer-gallery.js";
import { inYard, YARD_BOUNDS, YARD_ENTRY } from "./yard.js";
import { canStep, reachable as clearFloor } from "./route.js";

import { blocksResponseFrame } from "./response-footprint.js";

// Leave a small margin at the steel corners when smoothing between grid points.
const blocksPath = (x,z) => blocksResponseFrame(x,z,.235);
export const walkReachable = (a,b) => clearFloor(a,b,blocksPath);

// Flow fields follow player collision, including props and both flights of stairs.
const spacing = 0.25,
  nodes = [],
  byCell = new Map();
export { spacing as walkSpacing };
const cell = (x, z) => Math.round(x / spacing) + "," + Math.round(z / spacing);
const connected = new Set();
function addGrid(left, right, north, south, start) {
  const first = nodes.length;
  for (let i = Math.ceil(left / spacing); i <= Math.floor(right / spacing); i++)
    for (let j = Math.floor(north / spacing); j <= Math.ceil(south / spacing); j++) {
      const n = {
        x: i * spacing,
        z: j * spacing,
        index: nodes.length,
        links: [],
      };
      if (!blocksPath(n.x,n.z) && canStep(n, n.x, n.z)) {
        nodes.push(n);
        byCell.set(cell(n.x, n.z), n);
      }
    }
  for (let index = first; index < nodes.length; index++) {
    const n = nodes[index];
    for (const [i, j] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const dest = byCell.get(cell(n.x + i * spacing, n.z + j * spacing));
      if (
        dest &&
        canStep(n, (n.x + dest.x) / 2, (n.z + dest.z) / 2) &&
        walkReachable(n, dest) &&
        walkReachable(dest, n)
      )
        n.links.push(dest);
    }
  }
  // Narrow gaps can leave isolated samples beside a navigable room.
  const entrance = byCell.get(cell(start.x, start.z));
  const queue = [entrance];
  connected.add(entrance);
  for (let i = 0; i < queue.length; i++)
    for (const n of queue[i].links) {
      if (!connected.has(n)) {
        connected.add(n);
        queue.push(n);
      }
    }
}
addGrid(-2, 36, GALLERY.north, LIFT.rear, {x:0, z:4});
const factoryNodes = nodes.length;
let yardReady = false;
export function nearestWalkNode(x, z, checkPath = false) {
  if (!yardReady && inYard(x,z)) {
    addGrid(YARD_BOUNDS.left, YARD_BOUNDS.right, YARD_BOUNDS.minZ, YARD_BOUNDS.maxZ, YARD_ENTRY);
    yardReady = true;
  }
  const position = { x, z };
  const valid = (n) =>
    connected.has(n) &&
    (checkPath ? walkReachable(position, n) : canStep(position, n.x, n.z));
  const center = byCell.get(cell(x, z));
  if (valid(center)) return center;
  let best = null,
    dist = Infinity;
  // A player can walk along a thin strip between the wall and a rotated
  // prop even when no quarter-metre cell fits beside their feet.
  for (const radius of checkPath ? [2, 8] : [2]) {
    for (let i = -radius; i <= radius; i++)
      for (let j = -radius; j <= radius; j++) {
        if (radius > 2 && Math.abs(i) <= 2 && Math.abs(j) <= 2) continue;
        const n = byCell.get(cell(x + i * spacing, z + j * spacing));
        if (!valid(n)) continue;
        const d = (x - n.x) ** 2 + (z - n.z) ** 2;
        if (d < dist) {
          best = n;
          dist = d;
        }
      }
    if (best) break;
  }
  return best;
}
export function pursuitField(p, prior, checkPath = false) {
  const target = nearestWalkNode(p.x, p.z, checkPath);
  // Infected keep pursuing the last known cell when a player slides into a narrow gap.
  // A navigation arrow needs a current, reachable destination.
  if (!target) return checkPath ? null : prior;
  if (prior?.target === target) return prior;
  const toward = new Int32Array(target.index < factoryNodes ? factoryNodes : nodes.length).fill(-1),
    queue = [target];
  toward[target.index] = target.index;
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    for (const n of cur.links)
      if (toward[n.index] < 0) {
        toward[n.index] = cur.index;
        queue.push(n);
      }
  }
  return { target, toward };
}
export function nextStep(p, target, field, here = nearestWalkNode(p.x, p.z)) {
  if (!here || !field) return p;
  if (here === field.target) return target;
  return nodes[field.toward[here.index]] ?? p;
}

export function mapAnchor(point) {
  const node = nearestWalkNode(point.x, point.z, true);
  if (node) return { node };
  // The divider between stair flights leaves narrow strips off the regular
  // grid. Follow the walkable strip to a place where it joins the grid.
  const rays = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (let step = 1; step <= 28 && rays.length; step++) {
    for (let i = rays.length - 1; i >= 0; i--) {
      const [dx, dz] = rays[i];
      const bend = {
        x: point.x + dx * spacing * step,
        z: point.z + dz * spacing * step,
      };
      if (!walkReachable(point, bend) || !walkReachable(bend, point)) {
        rays.splice(i, 1);
        continue;
      }
      const join = nearestWalkNode(bend.x, bend.z, true);
      if (join && walkReachable(join, bend)) return { node: join, bend };
    }
  }
  return null;
}

// Return a map pencil line to a single doorway or interaction point.
export function mapTrail() {
  let field,
    start,
    end,
    corners = [];
  return (player, target, targetAnchor = null) => {
    if (!target) return [];
    if (end?.x === target.x && end.z === target.z && corners.length) {
      // Retire a cleared corner before reusing the line; otherwise a moving
      // player can be pointed back around the bend on the following frame.
      if (corners.length > 1 &&
          Math.hypot(player.x - corners[0].x, player.z - corners[0].z) < spacing &&
          walkReachable(player, corners[1])) corners.shift();
      const delta = Math.hypot(player.x - start.x, player.z - start.z);
      // A server detour already has a checked connection at the remote end.
      // Carry its next corner along a short stretch of the same visible passage.
      const reuseDistance = targetAnchor ? 1.5 : spacing;
      if (!delta || (delta < reuseDistance && walkReachable(player, corners[0])))
        return [player, ...corners];
    }
    start = { x: player.x, z: player.z };
    end = { x: target.x, z: target.z };
    corners = [];
    if (!canStep(end, end.x, end.z)) return [];
    if (walkReachable(start, end)) {
      corners = [end];
      return [player, end];
    }
    const from = mapAnchor(start),
      to = targetAnchor ?? mapAnchor(end);
    if (!from || !to) return [];
    let node = from.node;
    field = pursuitField(to.node, field, true);
    const points = from.bend ? [from.bend, node] : [node];
    while (node !== field.target) {
      node = nodes[field.toward[node.index]];
      if (!node) return [];
      points.push(node);
    }
    if (to.bend) points.push(to.bend);
    points.push(end);
    // Keep the furthest visible grid point before each turn. Validate from
    // the last retained point so diagonal shortcuts stay clear of shelving.
    let anchor = start;
    for (let i = 1; i < points.length; i++) {
      if (!walkReachable(anchor, points[i])) {
        anchor = points[i - 1];
        corners.push({ x: anchor.x, z: anchor.z });
      }
    }
    corners.push(end);
    return [player, ...corners];
  };
}
