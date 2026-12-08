import { Euler, MathUtils, Quaternion, Vector3 } from "three/webgpu";

// A single acknowledgement of a room-timed order. The operator mesh has a
// moulded glove and one wrist joint, so the gesture uses the forearm and palm.
export function partnerHoldPose(root, shoulder, hand, placeLeftHand) {
  const target = new Vector3(), wrist = new Vector3();
  const base = new Quaternion(), parent = new Quaternion(), facing = new Quaternion();
  // The fingers of the operator glove run along its local -Y.
  const palmUp = new Quaternion().setFromEuler(new Euler(-.17,-.24,Math.PI-.16,"YXZ"));
  let lastAge, interrupted = false, posed = false;
  function restore() {
    if (posed) hand.quaternion.copy(base);
    posed = false;
  }
  function sample(age, blocked, speed) {
    if (!Number.isFinite(age) || age < 0) {
      lastAge = undefined;
      interrupted = false;
      return 0;
    }
    if (lastAge === undefined || age < lastAge-.08) interrupted = false;
    lastAge = age;
    if (age >= .82) return 0;
    interrupted ||= blocked;
    if (interrupted || speed > .25) return 0;
    return MathUtils.smootherstep(age,.025,.27) * (1-MathUtils.smootherstep(age,.45,.82));
  }
  function apply(weight) {
    if (!weight) return;
    shoulder.getWorldPosition(target);
    root.worldToLocal(target);
    target.x += .18; target.y += .045; target.z += .21;
    root.localToWorld(target);
    hand.getWorldPosition(wrist).lerp(target,weight);
    placeLeftHand(wrist);
    base.copy(hand.quaternion);
    hand.parent.getWorldQuaternion(parent).invert();
    root.getWorldQuaternion(facing).multiply(palmUp);
    hand.quaternion.slerp(parent.multiply(facing),weight);
    posed = true;
  }
  function reset() { restore(); lastAge=undefined; interrupted=false; }
  return {apply, sample, restore, reset};
}
