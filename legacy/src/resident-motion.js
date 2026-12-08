// The animation consumes displacement after collision, so a shoulder caught on
// a doorway cannot play the same step as a resident crossing it at full pace.
export function advanceStrideLoad(body, dt, stepping, id) {
  if (!stepping) body.gatherAge = Math.hypot(body.x, body.z) > .23 ? .3 : 0;
  else body.gatherAge = Math.min(.3, (body.gatherAge ?? 0) + dt);
  const age = body.gatherAge;
  const delay = .105 + (id % 3) * .027;
  const release = Math.max(0, Math.min(1, (age - delay * .56) / .135));
  body.gatherPace = release * release * (3 - 2 * release);
  const load = stepping ? Math.sin(Math.PI * Math.min(1, age / (delay + .12))) : 0;
  return load * (id % 2 ? -1 : 1);
}

export function moveResidentBody(body, point, wishX, wishZ, dt, mode, move) {
  if (dt <= 0) return 0;
  const response = mode === "fall" ? 16 : mode === "hit" ? 7.2 : mode === "plant" ? 17 : 12;
  const retain = Math.exp(-response * dt);
  const coast = (1 - retain) / response;
  const dx = wishX * dt + (body.x - wishX) * coast;
  const dz = wishZ * dt + (body.z - wishZ) * coast;
  const beforeX = point.x, beforeZ = point.z;
  if (dx || dz) move(point, dx, dz);
  const actualX = point.x - beforeX, actualZ = point.z - beforeZ;
  body.x = Math.abs(dx) > .0001
    ? (wishX + (body.x - wishX) * retain) * Math.min(1, Math.abs(actualX / dx)) : 0;
  body.z = Math.abs(dz) > .0001
    ? (wishZ + (body.z - wishZ) * retain) * Math.min(1, Math.abs(actualZ / dz)) : 0;
  if (!wishX && Math.abs(body.x) < .035) body.x = 0;
  if (!wishZ && Math.abs(body.z) < .035) body.z = 0;
  return Math.hypot(actualX, actualZ) / dt;
}

const strike = {
  head: { retain:.72, shove:.94, recover:.31 },
  torso: { retain:.79, shove:.83, recover:.29 },
  arm: { retain:.9, shove:.48, recover:.21 },
  leg: { retain:.67, shove:.57, recover:.37 },
};

export function interruptResidentBody(body, direction, part, dead) {
  const {retain, shove, recover} = strike[part] ?? strike.torso;
  const approach = Math.hypot(body.x, body.z);
  body.x = body.x * retain + direction.x * shove;
  body.z = body.z * retain + direction.z * shove;
  return {
    recover,
    // A running body takes one last gather step. An upright body folds from
    // the current pose without waiting for a step that was never started.
    buckle: dead ? Math.min(.24, Math.max(0,(approach-.48)*.09)) : 0,
  };
}

export function reachPace(body, x, z, distance, pace) {
  const speed = Math.hypot(body.x, body.z);
  const alignment = speed > .05 ? (body.x*x + body.z*z) / speed : 1;
  const turn = .54 + .46 * Math.max(0, alignment);
  return Math.min(pace*turn, Math.sqrt(2 * 12 * Math.max(0,distance-.07)));
}

const recoveryTiming = {
  brace: { hold:.35, fallRate:11, riseRate:9 },
  kneel: { hold:.63, fallRate:10, riseRate:5 },
  spill: { hold:.80, fallRate:9, riseRate:4.5 },
};

export function startResidentRecovery(prior, motion, direction, part, side, yaw, planted) {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const lateral = (direction.x*cos-direction.z*sin)*.72 + (motion.x*cos-motion.z*sin)*.38;
  const approach = motion.x*sin + motion.z*cos;
  const forward = (direction.x*sin+direction.z*cos)*.48 + approach*.37;
  const type = part === "leg" ? "kneel"
    : part !== "arm" && Math.abs(lateral) > .68 && Math.hypot(motion.x,motion.z) > 1.02 ? "spill" : "brace";
  if (prior) {
    // A body already tilted or on a knee cannot restart from neutral on a
    // second hit. Keep the supporting side and prolong the current load.
    prior.until = Math.max(prior.until,prior.age + recoveryTiming[prior.type].hold*.68);
    return prior;
  }
  const fallSide = part === "leg" && side ? (side==="left" ? 1 : -1) :
    Math.sign(lateral) || (planted==="right" ? 1 : -1);
  const support = type === "kneel" ? (fallSide===1 ? "right" : "left") :
    (planted ?? (fallSide===1 ? "right" : "left"));
  return {
    type, side:fallSide, support, forward:Math.max(-.85,Math.min(.95,forward)),
    age:0, until:recoveryTiming[type].hold, load:0, space:1, contact:false,
  };
}

export function advanceResidentRecovery(recovery, dt, space) {
  if (!recovery) return null;
  recovery.age+=dt;
  const {fallRate,riseRate}=recoveryTiming[recovery.type];
  const lowering=recovery.age<recovery.until;
  recovery.load += ((lowering ? 1 : 0)-recovery.load) *
    (1-Math.exp(-(lowering ? fallRate : riseRate)*dt));
  recovery.space += (space-recovery.space)*(1-Math.exp(-dt*16));
  return lowering || recovery.load>.045 ? recovery : null;
}
