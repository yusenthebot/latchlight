// During a stagger preserve the animated support foot, and allow the other
// foot to recoil without driving its sole below the underlying gait.
import { floorAt } from "./route.js";
import { Quaternion, Vector3 } from "three/webgpu";
export function legContact(thigh, calf, foot) {
  const joints = [thigh, calf, foot],
    local = joints.map(() => new Quaternion());
  const hip = new Vector3(),
    knee = new Vector3(),
    ankle = new Vector3(),
    previous = new Vector3(),
    goal = new Vector3(),
    axis = new Vector3(),
    pole = new Vector3(),
    desiredKnee = new Vector3(),
    up = new Vector3(),
    around = new Vector3(),
    from = new Vector3(),
    to = new Vector3();
  const frame = new Quaternion(),
    turn = new Quaternion(),
    orientation = new Quaternion(),
    plantOrientation = new Quaternion();
  let applied = false;
  function aim(joint, child, target) {
    joint.getWorldPosition(from);
    child.getWorldPosition(to).sub(from);
    from.subVectors(target, from);
    joint.parent.getWorldQuaternion(frame).invert();
    turn.setFromUnitVectors(
      to.applyQuaternion(frame).normalize(),
      from.applyQuaternion(frame).normalize(),
    );
    joint.quaternion.premultiply(turn);
  }
  return {
    capture() {
      foot.getWorldPosition(previous);
      foot.getWorldQuaternion(orientation);
      return previous;
    },
    get orientation() { return orientation; },
    pin(anchor, weight, kneeFloor) {
      if (anchor.rotation) orientation.slerp(plantOrientation.fromArray(anchor.rotation),weight);
      this.apply(true,(anchor.x-previous.x)*weight,(anchor.y-previous.y)*weight,
        (anchor.z-previous.z)*weight,false,kneeFloor);
    },
    apply(support, dx = 0, lift = 0, dz = 0, followFloor = true, kneeFloor) {
      thigh.getWorldPosition(hip);
      calf.getWorldPosition(knee);
      foot.getWorldPosition(ankle);
      if (!support && ankle.y >= previous.y) return;
      for (let i = 0; i < 3; i++) local[i].copy(joints[i].quaternion);
      applied = true;
      goal.copy(support ? previous : ankle);
      goal.x += dx;
      goal.y = previous.y + lift;
      goal.z += dz;
      if (followFloor && (dx || dz)) goal.y += floorAt(goal.x,goal.z) - floorAt(previous.x,previous.z);
      const a = hip.distanceTo(knee),
        b = knee.distanceTo(ankle);
      axis.subVectors(goal, hip);
      const d = Math.max(
        Math.abs(a - b) + 1e-5,
        Math.min(a + b - 1e-5, axis.length()),
      );
      axis.normalize();
      pole.subVectors(knee, hip);
      pole.addScaledVector(axis, -pole.dot(axis));
      if (pole.lengthSq() < 1e-8) {
        pole.set(0, 0, 1);
        pole.addScaledVector(axis, -pole.dot(axis));
      }
      pole.normalize();
      const along = (a * a - b * b + d * d) / (2 * d);
      const bend = Math.sqrt(Math.max(0,a*a-along*along));
      desiredKnee
        .copy(hip)
        .addScaledVector(axis, along)
        .addScaledVector(pole,bend);
      if (kneeFloor && bend > .001) {
        // Raise the bend plane while retaining thigh and calf lengths. The
        // reachable floor contact is solved around the hip-to-shoe axis.
        up.set(0,1,0).addScaledVector(axis,-axis.y);
        const span = up.length();
        if (span > .01) {
          up.divideScalar(span);
          for (let step=0;step<2;step++) {
            const minimum = kneeFloor(desiredKnee.x,desiredKnee.z);
            if (desiredKnee.y >= minimum) break;
            const previousDot = pole.dot(up);
            const lift = Math.min(1,previousDot+(minimum-desiredKnee.y)/(bend*span));
            around.copy(pole).addScaledVector(up,-previousDot);
            if (around.lengthSq()<1e-8) around.crossVectors(axis,up);
            around.normalize();
            pole.copy(up).multiplyScalar(lift).addScaledVector(around,Math.sqrt(Math.max(0,1-lift*lift)));
            desiredKnee.copy(hip).addScaledVector(axis,along).addScaledVector(pole,bend);
          }
        }
      }
      aim(thigh, calf, desiredKnee);
      aim(calf, foot, goal);
      foot.parent.getWorldQuaternion(frame).invert();
      foot.quaternion.copy(frame).multiply(orientation);
    },
    restore() {
      if (!applied) return;
      for (let i = 0; i < 3; i++) joints[i].quaternion.copy(local[i]);
      applied = false;
    },
  };
}
