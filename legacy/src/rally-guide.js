import { withinRescueReach } from "./route.js";
import { mapArea } from "./wayfinding.js";
import { walkReachable as reachable, nearestWalkNode, nextStep, pursuitField } from "./walk-grid.js";

const directions = [
  "前方",
  "右前方",
  "右侧",
  "右后方",
  "后方",
  "左后方",
  "左侧",
  "左前方",
];
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Aim along the walkable path; guide around shelves and to the correct stair flight.
function routeTurn(player, target, field, label) {
  const area = mapArea(player);
  let at = nearestWalkNode(player.x, player.z, true),
    turn = at && reachable(player, at) ? at : null,
    entrance = null;
  if (!at || field.toward[at.index] < 0) return null;
  for (let n = 0; n < 640; n++) {
    const next = nextStep(at, target, field);
    if (at === next || (next.x === at.x && next.z === at.z)) break;
    if (!entrance && mapArea(next) !== area) entrance = mapArea(next);
    if (distance(player, next) <= 3 && reachable(player, next)) turn = next;
    if (next === target || (turn && entrance && distance(player, next) > 3))
      break;
    at = next;
  }
  if (!turn) return null;
  return { turn, label: entrance ? entrance + "入口" : label };
}
export function rallyGuide(readRescueAccess = () => null) {
  let field, previous, from, route;
  return (player, yaw, call, responder = null) => {
    if (!call || !["meet", "rescue"].includes(call.type)) return null;
    if (responder &&
        (call.type !== "rescue" || !call.ack || player.hp || player.aid || !responder.hp))
      return null;
    const target = responder ?? call;
    const rescue = call.type === "rescue";
    const access = rescue && readRescueAccess();
    const arrived = rescue ? (access ? access === "clear" : withinRescueReach(player,target))
      : distance(player, target) < 1.5 && reachable(player, target);
    if (arrived)
      return { text: responder ? "搭档已到身边" : rescue ? "已到搭档身边" : "已到集合点" };
    if (access === "blocked" && reachable(player,target))
      return {text:"搭档在遮挡另一侧"};
    const changed =
      !previous ||
      previous.id !== call.id ||
      previous.epoch !== call.epoch ||
      previous.returning !== !!responder ||
      distance(previous, target) > 0.16 ||
      mapArea(previous) !== mapArea(target);
    if (
      changed ||
      !from ||
      distance(from, player) > 0.16 ||
      mapArea(from) !== mapArea(player) ||
      (route && distance(player, route.turn) < 0.16)
    ) {
      if (changed) {
        field = pursuitField(target, field, true);
        previous = { id: call.id, epoch: call.epoch, returning: !!responder, x: target.x, z: target.z };
      }
      from = { x: player.x, z: player.z };
      const label = responder ? "搭档" : rescue ? "倒地搭档" : "集合点";
      route = field && routeTurn(player, target, field, label);
    }
    if (!route) return { text: responder ? "M 查看搭档位置" : "M 查看呼叫位置" };
    const cue = directionTo(player, yaw, route.turn, route.label);
    if (responder) cue.text = "会合 · " + cue.text;
    return cue;
  };
}

function directionTo(player, yaw, turn, label) {
  const heading = Math.atan2(turn.x - player.x, player.z - turn.z) + yaw;
  const octant = ((Math.round(heading / (Math.PI / 4)) % 8) + 8) % 8;
  return { text: directions[octant] + " · " + label, bearing: heading };
}

// Follow the same corner and doorway that the open map draws.
export function mapDirection(player, yaw, guide, goal) {
  if (!guide || !goal) return null;
  const point = goal.access ?? goal;
  const subject = guide.focus === "buddy" ? "搭档" : guide.focus === "supplies" ? "补给" : "任务";
  const label = guide.next ? guide.next.room + "入口" : guide.target.label;
  const near = guide.focus === "buddy" ? 1.35 : goal.reach ?? 0.24;
  if (!guide.next && distance(player, point) < near && reachable(player, point))
    return { text: subject + " · 已到" + (guide.focus === "buddy" ? "搭档身边" : label + "附近") };
  const path = guide.trail;
  if (!path || path.length < 2) return { text: subject + " · M 查看路线" };
  const turn = path[1];
  const cue = directionTo(player, yaw, turn, label);
  return { text: subject + " · " + cue.text, bearing: cue.bearing };
}
