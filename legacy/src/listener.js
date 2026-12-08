import { soundRoute } from "./room-acoustics.js";
import { lookAlong } from "./infected-swing.js";

// The north aisle of Spare Parts gives the squad room to pass on either side.
export const LISTENER_HOME = { x: 30.2, z: -19.4 };
const turnTime = .72, searchTime = 4, memoryTime = 17;
const distance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);

function phase(e, next, now, cue) {
  e.listener = next;
  e.listenerAt = now;
  e.alert = next !== "idle";
  if (next === "orient" || next === "search") cue(e,next);
}

// Copy the audible point. The actor never receives a reference to a player's live position.
export function hearListener(e, point, now, range, loud, cue) {
  if (!e.hp || !e.listener || distance(e,point) > range) return false;
  const sound = soundRoute(e,point);
  if (sound.range > range * sound.gain || (!loud && now < e.loudUntil)) return false;
  if (loud) e.loudUntil = now + .65;
  if (e.listener === "search" && distance(e,point) < .48) return false;
  e.listenPoint = {x:point.x,z:point.z};
  e.soundUntil = now + memoryTime;
  if (e.listener === "idle" || e.listener === "search")
    phase(e,"orient",now,cue);
  return true;
}

// A player running into a wall produces no travelling footfalls.
export function audibleStepRange(speed, crouch) {
  return crouch || speed < .2 ? 0 : speed > 2.8 ? 8.5 : 2.85;
}

export function listenerFootfall(player, dt) {
  const speed = Math.hypot(player.vx,player.vz);
  if (!player.hp || player.crouch || speed < .2) {
    player.listenerStride = 0;
    return 0;
  }
  const sprint = speed > 2.8, length = sprint ? 1.04 : .79;
  player.listenerStride = (player.listenerStride ?? 0) + speed * dt;
  if (player.listenerStride < length) return 0;
  player.listenerStride %= length;
  return audibleStepRange(speed, player.crouch);
}

export function listenForFootsteps(e, players, now, dt, cue) {
  for (const player of players) {
    const range = listenerFootfall(player,dt);
    if (range) hearListener(e,player,now,range,false,cue);
  }
}

export function listenerDestination(e, now, cue) {
  const point = e.listenPoint;
  if (!point || e.listener === "idle") return null;
  if (e.listener === "orient") {
    e.gaze = lookAlong(e.yaw,point.x-e.x,point.z-e.z);
    if (now - e.listenerAt < turnTime) return null;
    phase(e,"track",now,cue);
  }
  if (e.listener === "track") {
    if (distance(e,point) > .27 && now < e.soundUntil) return point;
    phase(e,"search",now,cue);
  }
  if (e.listener === "search") {
    const age = now - e.listenerAt;
    if (age >= searchTime) {
      phase(e,"idle",now,cue);
      e.listenPoint = e.listenerField = null;
    }
  }
  return null;
}
