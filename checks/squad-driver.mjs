import { LIFT } from "../src/annex.js";
import { pursuitField, nextStep } from "../tools/pursuit.mjs";
import { floorAt, canStep, withinRescueReach } from "../src/route.js";
import * as chapter from "../src/chapter.js";
import { DEPOT, GENERATOR, DOCK, SWITCH } from "../src/chapter.js";

const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
function sight(a, b) {
  const steps = Math.ceil(distance(a, b) / 0.22);
  let previous = a;
  for (let i = 1; i <= steps; i++) {
    const next = {
      x: a.x + ((b.x - a.x) * i) / steps,
      z: a.z + ((b.z - a.z) * i) / steps,
    };
    if (!canStep(previous, next.x, next.z)) return false;
    previous = next;
  }
  return true;
}
export function squadDriver(
  detour = false,
  bayApproach = "default",
  callerChoice = "default",
  patrol = false,
  leadSeat = null,
  rescueDuringDelivery = false,
) {
  const fields = [];
  let outboundLead;
  const farEnd = [true, true];
  return function controls(game, squad, i, egressGoal) {
    const player = squad[i];
    const other = squad[1 - i];
    const extract = game.stage === "extract";
    let goal = extract ? { x: 1.05, z: -15.3 } : { x: 24, z: -4.8 };
    const gathering =
      detour && game.stage === "search" && squad.some((p) => !p.collected);
    if (gathering) goal = chapter.packStations?.[i] ?? { x: DEPOT.x + 0.22, z: DEPOT.z + 0.15 };
    const follower = leadSeat === null ? (detour && !gathering ? (extract ? 1 : 0) : extract ? 0 : 1) : 1 - leadSeat;
    let stop = 0.12;
    if (
      i === follower &&
      distance(player, goal) > (extract || gathering ? 3.2 : 2)
    ) {
      goal = other;
      stop = 2.4;
    } else if (i === follower && (!gathering || !chapter.packStations)) {
      goal = { x: goal.x + 0.52, z: goal.z };
    }
    if (patrol && game.stage === "hold") {
      const lane = 19.1 + 2 * i;
      const end = farEnd[i] ? 3.1 : -4.3;
      if (Math.hypot(player.x - lane, player.z - end) < 0.75) farEnd[i] = !farEnd[i];
      goal = { x: lane, z: farEnd[i] ? 3.1 : -4.3 };
      stop = 0.2;
    }
    const relay = game.chapter === 2,
      box = game.cargo;
    const caller = relay && callerChoice === "break" &&
      game.enemies.find(e => e.hp && ["dormant","seeking","winding"].includes(e.call));
    const leaving = ["egress","lift"].includes(game.stage);
    if (leaving) {
      goal = egressGoal ?? { x: LIFT.x + (i ? 0.52 : -0.52), z: LIFT.z };
      stop = 0.2;
    } else if (relay) {
      outboundLead ??= leadSeat ?? (squad[0].z < squad[1].z ? 0 : 1);
      if (box.carrier == null) {
        if (box.dropped) outboundLead = 1 - box.droppedBy;
        goal = box;
        stop = 0.45;
        if (i !== outboundLead) {
          goal = box.dropped ? player : other;
          stop = 2.3;
        }
      } else {
        goal = box.carrier === i ? DOCK : SWITCH;
        stop = 0.3;
      }
    }
    // One tester stays with the caller while the partner collects the case.
    const guarding = caller && !leaving && i !== outboundLead;
    if (guarding) {
      goal = { x:caller.x, z:caller.z + 1.05 };
      stop = .14;
    }
    if (game.stage === "yard" && egressGoal) {goal=egressGoal;stop=.16;}
    const rescuing = (game.stage === "yard" || (rescueDuringDelivery && game.stage === "deliver")) && !other.hp;
    if (rescuing) {
      goal = other;
      stop = 1.08;
    }
    const creeping =
      bayApproach === "quiet" &&
      !relay &&
      player.x > 6 &&
      player.z < -9 &&
      player.x < 16;
    const enemy = game.enemies
      .filter(
        (e) =>
          e.hp &&
          e.call !== "dormant" &&
          (!e.sleeping || (gathering && bayApproach === "default")) &&
          distance(player, e) < 13 &&
          sight(player, e),
      )
      .sort((a, b) => {
        if (
          callerChoice !== "default" &&
          (a.call === "winding") !== (b.call === "winding")
        )
          return a.call === "winding" ? -1 : 1;
        return distance(player, a) - distance(player, b);
      })[0];
    const holdFire =
      enemy?.call === "seeking" ||
      (enemy?.call === "winding" &&
        (callerChoice === "allow" ||
          (callerChoice === "break" &&
            (i === box.carrier || enemy.callLeft > 1.35))));
    const holdingForSwap = rescueDuringDelivery && game.stage === "deliver" && box.carrier != null &&
      (box.droppedBy == null || box.droppedBy === box.carrier);
    const use = rescuing ? withinRescueReach(player, other) : holdingForSwap || leaving || guarding ? false : relay
      ? box.carrier == null
        ? i === outboundLead && distance(player, box) < 1.08 && (!caller || distance(other, caller) < 1.45)
        : distance(player, goal) < 0.8
      : gathering
        ? !player.collected && (chapter.atPack ? chapter.atPack(player) : distance(player, DEPOT) < 1.15)
        : game.stage === "search" && distance(player, GENERATOR) < 1.6;
    fields[i] = pursuitField(goal, fields[i]);
    const point = nextStep(player, goal, fields[i]);
    const inspect = use
      ? relay
        ? box.carrier != null
          ? { x: goal.x, z: -20.75 }
          : goal
        : gathering
          ? { x: 8.7, z: -18.1 }
          : GENERATOR
      : null;
    const yaw = inspect
      ? Math.atan2(player.x - inspect.x, player.z - inspect.z)
      : enemy
        ? Math.atan2(player.x - enemy.x, player.z - enemy.z)
        : distance(player, point) > 0.05
          ? Math.atan2(player.x - point.x, player.z - point.z)
          : player.yaw;
    const pitch = inspect
      ? Math.atan2(
          relay && box.carrier != null ? 0.06 : gathering ? -0.32 : -0.63,
          distance(player, inspect),
        )
      : enemy
        ? Math.atan2(
            floorAt(enemy.x, enemy.z) + 1.1 - floorAt(player.x, player.z) - 1.6,
            distance(player, enemy),
          )
        : 0;
    const len = distance(point, player);
    const scale = distance(goal, player) > stop ? 1 / Math.max(0.11, len) : 0;
    let x = (point.x - player.x) * scale,
      z = (point.z - player.z) * scale;
    // Two couriers can reach the same grid corner after passing the case.
    // Walk around the partner using ordinary movement, as a tester would.
    if ((relay || gathering) && other.hp && distance(player, other) < 0.88 && scale) {
      const buddy = [{ hp: other.hp, root: { position: other } }];
      const free = (dx, dz) =>
        canStep(player, player.x + dx * 0.23, player.z + dz * 0.23, buddy);
      if (!free(x, z)) {
        const side =
          (player.x - other.x) * -z + (player.z - other.z) * x >= 0 ? 1 : -1;
        for (const angle of [
          side * 0.8,
          -side * 0.8,
          side * 1.57,
          -side * 1.57,
        ]) {
          const dx = x * Math.cos(angle) - z * Math.sin(angle),
            dz = x * Math.sin(angle) + z * Math.cos(angle);
          if (free(dx, dz)) {
            x = dx;
            z = dz;
            break;
          }
        }
      }
    }
    return {
      dx: x * Math.cos(yaw) - z * Math.sin(yaw),
      dz: x * Math.sin(yaw) + z * Math.cos(yaw),
      sprint: !creeping,
      crouch: creeping,
      trigger: !!enemy && !use && !holdFire,
      use,
      yaw,
      pitch,
    };
  };
}
