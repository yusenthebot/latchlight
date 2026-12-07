import { MathUtils, Quaternion, Vector3 } from "three/webgpu";

function blink(age) {
  if (age <= 0 || age >= .258) return 0;
  return MathUtils.smoothstep(age, 0, .075) * (1 - MathUtils.smoothstep(age, .105, .258));
}

// The porter's separate face skin records the travel in each joint's local
// coordinates, so breath and blinking also survive LAN pose reconstruction.
export function porterExpression(body, id) {
  const jaw = body.getObjectByName("PorterJaw");
  if (!jaw) return null;
  const lids = ["PorterLeftLid", "PorterRightLid"].map(name => body.getObjectByName(name));
  return {
    reset() {
      for (const joint of [jaw, ...lids]) joint.position.set(0, 0, 0);
    },
    pose(state, inhale) {
      const swing = state.attackLength > 0 && Number.isFinite(state.attackRemaining)
        ? 1 - state.attackRemaining / state.attackLength : 0;
      const phase = MathUtils.clamp(state.residentLunge?.phase ?? swing, 0, 1);
      const gape = state.attacking ? .92 * Math.sin(Math.PI * phase) : 0;
      const opening = state.down ? .18 : Math.max(.56 * inhale, gape);
      jaw.position.fromArray(jaw.userData.openOffset).multiplyScalar(opening);
      const blinkPhase = ((state.poseTime ?? 0) + id * .43 + .84) % 4.36;
      for (let i = 0; i < lids.length; i++) {
        const age = blinkPhase - i * .013;
        const blinkAmount = state.attacking ? 0 : blink(age);
        const closed = state.down ? .72 : Math.max(state.dazzled ? .64 : 0, blinkAmount);
        lids[i].position.fromArray(lids[i].userData.closeOffset).multiplyScalar(closed);
      }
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

  function pose(state) {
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
      turn = .34 * MathUtils.clamp(state.gaze || 0, -.85, .85);
      if (state.noiseSide && notice >= 0 && notice < .48) {
        const acquire = MathUtils.smoothstep(notice, 0, .055) * (1 - MathUtils.smoothstep(notice, .22, .48));
        turn = MathUtils.lerp(turn, .29 * Math.sign(state.noiseSide), acquire);
      }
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
