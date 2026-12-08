import { DOOR, STAIRS, RISE, WALLS } from "./solo-layout.js";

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
  door: { stepAt:.22, side:1, stride:3.18, corner:{x:1.44, y:0, z:-2.04} },
  stair: { stepAt:.17, side:-1, stride:3.10, corner:{x:3.77, y:RISE, z:-3.72} },
};

function smooth(from, to, value) {
  const x=Math.max(0,Math.min(1,(value-from)/(to-from)));
  return x*x*(3-2*x);
}

// The hand runs along the inside face of the masonry until it finds the jamb.
// Sight, rather than elapsed time alone, releases the stare from that surface.
const insideJamb = {
  normal:{x:0,y:0,z:-1},
  penetration(point) {
    return point.x < DOOR.x-DOOR.w/2+.14 ? point.z-(DOOR.z-.15) : 0;
  },
};

// Keep a continuous path from shoulder to knuckles through the opening. If
// the shoulder is still behind a wall face, the entire arm stays on that face.
const fireWall=WALLS.find(wall=>wall.id==="fire-wall");
const corridorWall = WALLS.find(wall => wall.id === "return-wall");
const jambEdge=fireWall.x+fireWall.w/2;
const wallBase=fireWall.y-fireWall.h/2, wallTop=fireWall.y+fireWall.h/2;
function armBarrier(x,z,edge) {
  return {normal:{x,y:0,z}, edge, penetration(p){return edge+.085-(p.x*x+p.z*z);}};
}
const throughOpening=armBarrier(1,0,jambEdge);
const kitchenSide=armBarrier(0,-1,-(fireWall.z-fireWall.d/2));
const hallSide=armBarrier(0,1,fireWall.z+fireWall.d/2);
export function fireDoorArmBarrier(shoulder,elbow,wrist,floorY) {
  if (floorY>=wallTop || Math.min(shoulder.y,elbow.y,wrist.y)>=wallTop ||
      Math.max(shoulder.y,elbow.y,wrist.y)<=wallBase) return null;
  if (Math.min(shoulder.x,elbow.x,wrist.x)>jambEdge+.28 ||
      Math.max(shoulder.z,elbow.z,wrist.z)<DOOR.z-.31 ||
      Math.min(shoulder.z,elbow.z,wrist.z)>DOOR.z+.31) return null;
  if (shoulder.x>jambEdge+.04 || Math.abs(shoulder.z-DOOR.z)<.095) return throughOpening;
  return shoulder.z<DOOR.z ? kitchenSide : hallSide;
}
export function fireDoorAmbush(age, seen, position, lunge) {
  const phase = lunge?.phase ?? 0;
  const cover = lunge ? 1-smooth(.065,.30,phase) : 1-smooth(1.55,2.08,age);
  const strength = lunge ? 1-smooth(.81,1,phase) : cover;
  if (strength <= 0) return null;
  const lock = smooth(.045,.17,seen);
  const jamb = DOOR.x - DOOR.w/2;
  const gripX = Math.min(jamb+.13,position.x+.39);
  return {
    phase, cover, strength, lock,
    stagger: smooth(.52,.70,phase)*(1-smooth(.83,1,phase)),
    crouch: cover*(.66+.34*(1-smooth(.28,.78,age))),
    peek: smooth(.16,.66,age)*cover,
    grip: cover*(1-smooth(jamb+.26,jamb+.55,position.x))*(1-.16*lock),
    gripX, insideJamb,
    gripZ: DOOR.z-.195+.075*smooth(jamb+.01,jamb+.13,gripX),
    neck: smooth(.095,.29,seen),
  };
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
    wallX: kind==="jamb" ? corridorWall.x - corridorWall.w / 2 - .024 : undefined,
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
