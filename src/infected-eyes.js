import { MathUtils, Quaternion, Vector3 } from "three/webgpu";

function blink(age) {
  if (age <= 0 || age >= .258) return 0;
  return MathUtils.smoothstep(age, 0, .075) * (1 - MathUtils.smoothstep(age, .105, .258));
}

export function fixationTwitch(time, id) {
  if (!Number.isFinite(time)) return 0;
  const age = ((time * 1.67 + id * .618) % 1 + 1) % 1;
  const glance = MathUtils.smootherstep(age,.06,.095) * (1-MathUtils.smootherstep(age,.14,.205));
  const settle = MathUtils.smootherstep(age,.177,.212) * (1-MathUtils.smootherstep(age,.25,.33));
  return (Math.floor(time * 1.67 + id * .618) % 2 ? -.029 : .029) * (glance - .32*settle);
}

function porterGaze(body) {
  const isCustodian = !!body.getObjectByName("Custodian_Head");
  if (!body.getObjectByName("DoorPorterFace") && !isCustodian) return null;
  const eyes=["PorterLeftEye","PorterRightEye"].map(name=>body.getObjectByName(name));
  if (eyes.some(eye=>!eye)) return null;
  const frame=new Quaternion(), direction=new Vector3();
  const joints=eyes.map(eye=>{
    const yaw=new Vector3().fromArray(eye.userData.gazeYawAxis);
    const pitch=new Vector3().fromArray(eye.userData.gazePitchAxis);
    return {eye, yaw, pitch, front:new Vector3().crossVectors(yaw,pitch), rest:eye.quaternion.clone()};
  });
  function reset() {
    for (const joint of joints) joint.eye.quaternion.copy(joint.rest);
  }
  function pose(door, twitch, state = null, eyeOffset = 0) {
    reset();
    if (door) {
      for (let index = 0; index < joints.length; index++) {
        const joint = joints[index];
        const {eye, yaw, pitch, front}=joint;
        const clear=index===0;
        let horizontal=clear ? -.38 : .30, vertical=clear ? -.17 : .10;
        if (door.target && door.lock) {
          eye.getWorldPosition(direction);
          direction.subVectors(door.target,direction).applyQuaternion(eye.getWorldQuaternion(frame).invert());
          const x=-direction.dot(pitch), z=direction.dot(front);
          const targetYaw=MathUtils.clamp(Math.atan2(x,z),-.64,.64);
          const targetPitch=MathUtils.clamp(Math.atan2(direction.dot(yaw),Math.hypot(x,z)),-.39,.40);
          const fixation=door.lock*(clear ? 1 : .13*door.neck);
          horizontal=MathUtils.lerp(horizontal,targetYaw,fixation);
          vertical=MathUtils.lerp(vertical,targetPitch,fixation);
        }
        eye.rotateOnAxis(yaw,(horizontal + twitch * door.lock * (clear ? 1 : .22))*door.strength);
        eye.rotateOnAxis(pitch,vertical*door.strength);
      }
      return;
    }
    if (!isCustodian || !state || state.down || state.sleeping) return;
    // Eyes-first tracking for all corridor, window-peek, and upstairs custodians:
    // eyeballs snap immediately to visual bearing or acoustic cue before neck & shoulders turn.
    let horizontal = MathUtils.clamp(eyeOffset, -.85, .85) * .48;
    const notice = state.noiseAge;
    if (state.noiseSide && notice >= 0 && notice < .48) {
      const acquire = MathUtils.smoothstep(notice, 0, .05) * (1 - MathUtils.smoothstep(notice, .22, .48));
      horizontal = MathUtils.lerp(horizontal, .36 * Math.sign(state.noiseSide), acquire);
    }
    const micro = twitch * Math.min(1, .35 + Math.abs(horizontal) * 4);
    for (let index = 0; index < joints.length; index++) {
      const {eye, yaw, pitch} = joints[index];
      const clear = index === 0;
      const track = clear ? 1 : .82;
      const drift = clear ? 0 : .045;
      eye.rotateOnAxis(yaw, horizontal * track + drift + micro * (clear ? 1 : .55));
      if (state.thresholdPeek > 0) eye.rotateOnAxis(pitch, -.09 * Math.min(1, state.thresholdPeek * 4));
    }
  }
  return {pose, reset};
}

// The porter's separate face skin records the travel in each joint's local
// coordinates, so breath and blinking also survive LAN pose reconstruction.
export function porterExpression(body, id) {
  const jaw = body.getObjectByName("PorterJaw");
  if (!jaw) return null;
  const lids = ["PorterLeftLid", "PorterRightLid"].map(name => body.getObjectByName(name));
  const gaze = porterGaze(body);
  const expressionJoints = [jaw, ...lids];
  return {
    reset() {
      for (const joint of expressionJoints) joint.position.set(0, 0, 0);
      gaze?.reset();
    },
    pose(state, inhale, eyeOffset = 0) {
      const swing = state.attackLength > 0 && Number.isFinite(state.attackRemaining)
        ? 1 - state.attackRemaining / state.attackLength : 0;
      const phase = MathUtils.clamp(state.doorAmbush?.phase ?? state.residentLunge?.phase ?? swing, 0, 1);
      const gape = state.attacking ? .92 * Math.sin(Math.PI * phase) : 0;
      const door=state.doorAmbush;
      let opening = state.down ? .18 : Math.max(.56 * inhale, gape);
      if (door && !state.down) {
        const release=MathUtils.smootherstep(phase,.105,.35)*(1-MathUtils.smoothstep(phase,.49,.67));
        const slack=MathUtils.smoothstep(phase,.59,.72)*(1-MathUtils.smoothstep(phase,.80,.96));
        const drag=.27+.19*inhale+.14*(1-door.lock)+1.24*release+.35*slack;
        opening=MathUtils.lerp(opening,drag,door.strength);
      }
      jaw.position.fromArray(jaw.userData.openOffset).multiplyScalar(opening);
      const blinkPhase = ((state.poseTime ?? 0) + id * .43 + .84) % 4.36;
      for (let i = 0; i < lids.length; i++) {
        const age = blinkPhase - i * .013;
        const blinkAmount = state.attacking ? 0 : blink(age);
        let closed = state.down ? .72 : Math.max(state.dazzled ? .64 : 0, blinkAmount);
        if (door && !state.down) {
          // The imported lid names follow screen-left and screen-right. The
          // porter's clear anatomical left eye lies under PorterRightLid.
          const lid=i===0 ? .43+.15*(1-door.lock) : .37*(1-door.lock);
          closed=MathUtils.lerp(closed,lid,door.strength);
        }
        lids[i].position.fromArray(lids[i].userData.closeOffset).multiplyScalar(closed);
      }
      gaze?.pose(!state.down && door, fixationTwitch(state.poseTime,id), state, eyeOffset);
    },
  };
}

function bindPair(left, right, axis) {
  if (!left || !right) return [];
  return [left, right].map(bone => ({
    bone,
    rest: bone.quaternion.clone(),
    axis: axis.clone().applyQuaternion(bone.getWorldQuaternion(new Quaternion()).invert()),
  }));
}

export function infectedEyes(id, leftLid, rightLid, leftEye, rightEye) {
  // The upper lids roll forward around their authored lateral pivots.
  const lids = bindPair(leftLid, rightLid, new Vector3(1, 0, 0));
  const eyes = bindPair(leftEye, rightEye, new Vector3(0, 1, 0));
  if (!lids.length && !eyes.length) return null;
  const first = 1.17 + .41 * ((id * 7) % 5);
  const second = 3.12 + .23 * (id % 3);
  const period = 7.6 + .33 * (id % 4);

  function reset() {
    for (const joint of lids) joint.bone.quaternion.copy(joint.rest);
    for (const joint of eyes) joint.bone.quaternion.copy(joint.rest);
  }

  function pose(state, gaze = state.gaze, noiseSide = state.noiseSide, microMotion = false) {
    const squint = state.dazzled ? .48 : 0;
    const elapsed = state.poseTime - state.breathOrigin - first;
    const cycle = Number.isFinite(elapsed) && elapsed >= 0 ? elapsed % period : -1;
    const notice = state.noiseAge;
    const listening = Number.isFinite(notice) ? MathUtils.smoothstep(notice, 0, .09) *
      (1 - MathUtils.smoothstep(notice, .40, .62)) : 0;
    // Both authored globes turn about the same anatomical vertical, even
    // when the skull rolls. Sample sound acquisition on the room clock so
    // a newly constructed actor gets the same fixation as a running one.
    let turn = 0;
    if (!state.down && !state.sleeping && !state.listener && state.calling == null) {
      turn = .34 * MathUtils.clamp(gaze || 0, -.85, .85);
      if (noiseSide && notice >= 0 && notice < .48) {
        const acquire = MathUtils.smoothstep(notice, 0, .055) * (1 - MathUtils.smoothstep(notice, .22, .48));
        turn = MathUtils.lerp(turn, .29 * Math.sign(noiseSide), acquire);
      }
      if (microMotion) turn += fixationTwitch(state.poseTime,id) * Math.min(1, Math.abs(turn) * 8);
    }
    for (const eye of eyes) {
      eye.bone.quaternion.copy(eye.rest);
      if (turn) eye.bone.rotateOnAxis(eye.axis, turn);
    }
    for (let index = 0; index < lids.length; index++) {
      const lid = lids[index];
      const t = cycle - index * .009;
      const closing = Math.max(blink(t), blink(t - second)) * (1 - listening);
      const amount = state.down ? .18 : Math.max(squint, closing);
      lid.bone.quaternion.copy(lid.rest);
      if (amount) lid.bone.rotateOnAxis(lid.axis, -.50 * amount);
    }
  }
  return { pose, reset };
}
