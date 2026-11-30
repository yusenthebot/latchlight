import { STAIRS, RISE } from "./solo-layout.js";

// All residents occupy their hiding places from the first frame. A cue starts
// their authored rise before pursuit, so a doorway never creates a visible body.
export function advanceHouseStage(stage, doorOpen, player, rise) {
  if (!doorOpen) return 0;
  if (player.y >= rise - .1 && player.x < 3.1 && player.z >= -3.2)
    return 3;
  const approachingLanding = player.x > STAIRS.minX && player.z <= -1.5 && player.y >= rise * .74;
  return Math.max(stage, approachingLanding ? 2 : 1);
}

export const houseAmbush = {
  door: { stepAt:.22, side:1, stride:3.18, corner:{x:1.44, y:0, z:-1.94} },
  stair: { stepAt:.17, side:-1, stride:3.10, corner:{x:3.77, y:RISE, z:-3.72} },
};

function smooth(from, to, value) {
  const x=Math.max(0,Math.min(1,(value-from)/(to-from)));
  return x*x*(3-2*x);
}

export function houseRestPose(id, sleeping, age) {
  const kind = id === 1 ? "heater" : id === 2 ? "jamb" : null;
  if (!kind) return null;
  const load = sleeping ? 1 : 1-smooth(kind==="heater" ? .12 : .06,kind==="heater" ? .72 : .57,age);
  if (load <= 0) return null;
  return {
    kind, load,
    attention: sleeping ? 0 : smooth(.015,.26,age)*(1-smooth(.44,.72,age)),
    // Glove lies just inside the return wall's west face.
    wallX: kind==="jamb" ? 1.027 : undefined,
  };
}

export function rushPose(cue, age, distance, exposed) {
  const windup = 1-smooth(cue.stepAt-.10,cue.stepAt+.20,age);
  const drive = smooth(cue.stepAt,cue.stepAt+.29,age) * (1-smooth(.96,1.8,age));
  const brake = exposed ? drive*(1-smooth(1.05,2.0,distance)) : 0;
  return { windup, drive:drive*(1-brake*.84), brake, side:cue.side };
}

export function houseHears(from, source, radius, blocked) {
  const dy = Math.abs(from.y - source.y);
  const distance = Math.hypot(from.x - source.x, from.z - source.z, dy);
  return distance + (blocked ? 2.1 + dy * 1.8 : 0) <= radius;
}

export function crowdLoad(actor, neighbors, x, z) {
  const p = actor.root.position;
  let load = 0;
  for (const other of neighbors) {
    if (other === actor || !other.hp) continue;
    const q = other.root.position;
    if (Math.abs(q.y - p.y) > .6) continue;
    const dx = q.x - p.x, dz = q.z - p.z;
    const front = dx * x + dz * z, side = Math.abs(dx * z - dz * x);
    if (front > .2 && front < .84 && side < .32)
      load = Math.max(load, (1 - side / .32) * Math.min(1, (.84 - front) / .38));
  }
  return load;
}

// A coat brushing past the next person produces a brief shoulder turn.
// Keep the contact on the same shoulder until the authored release has played.
export function houseShoulder(actor, others, now, moving, clear) {
  const prior = actor.shoulderPass;
  if (prior?.releaseAt != null && now - prior.releaseAt < .24) return prior;
  const held = prior && prior.releaseAt == null ? prior : null;
  const origin = actor.root.position, yaw = actor.root.rotation.y;
  const sn = Math.sin(yaw), cs = Math.cos(yaw);
  let side = 0, nearest = .91;
  if (moving) for (const other of others) {
    if (other === actor || !other.hp || other.sleeping) continue;
    const p = other.root.position;
    const dx = p.x-origin.x, dz = p.z-origin.z, distance = Math.hypot(dx,dz);
    if (distance >= nearest || Math.abs(p.y-origin.y) > .35) continue;
    const ahead = dx*sn+dz*cs, lateral = dx*cs-dz*sn;
    if (ahead < -.18 || ahead > .67 || Math.abs(lateral) < .20) continue;
    if (!clear(origin,p)) continue;
    side = Math.sign(lateral);
    nearest = distance;
    if (side === held?.side) break;
  }
  if (held) return side === held.side ? held : {...held, releaseAt:now};
  return side ? {side,at:now} : null;
}
