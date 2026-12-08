import { BufferAttribute, Color, Euler, MathUtils, Matrix4, Quaternion, Vector3 } from "three/webgpu";

// Color and energy are filtered together in linear space across room boundaries.
export function createRoomFill(probe, sky, scene) {
  const ceiling = new Color(), floor = new Color();
  let initialized = false;
  let energy = 0;
  return {
    update(position, dt, daylight) {
      const { color, groundColor, intensity } = probe.sampleRoomIrradiance(position);
      if (initialized) {
        const alpha = -Math.expm1(-8 * dt);
        energy = MathUtils.lerp(energy, intensity, alpha);
        ceiling.lerp(color, alpha);
        floor.lerp(groundColor, alpha);
      } else {
        initialized = true;
        energy = intensity;
        ceiling.copy(color);
        floor.copy(groundColor);
      }
      sky.color.copy(ceiling);
      sky.groundColor.copy(floor);
      sky.intensity = .035 + energy * 1.2;
      scene.environmentIntensity = .07 + energy * .40 + daylight * .14;
    },
    reset() { initialized = false; },
  };
}

const handPoses = {
  breaker: { dorsal: [-.12,.57,.82], fingers: [.16,.62,-.76], wrist: .075, curl: .42 },
  door: { dorsal: [0,.13,1], fingers: [.14,1,-.13], wrist: .066, curl: .15 },
  radio: { dorsal: [-.20,.28,.94], fingers: [.55,.82,-.25], wrist: .086, curl: .68 },
};

const sealedSleeves = new WeakSet();
export function closeSleeveRims(geometry, { extension = 0, width = 1 } = {}) {
  const { position } = geometry.attributes;
  if (!geometry.index || sealedSleeves.has(geometry)) return;
  sealedSleeves.add(geometry);
  const welded = new Map(), vertices = [];
  const point = new Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    const key = point.toArray().map(value => Math.round(value * 1e5)).join(",");
    if (!welded.has(key)) welded.set(key, i);
    vertices.push(welded.get(key));
  }
  const indices = Array.from(geometry.index.array);
  const edges = new Map();
  for (let i = 0; i < indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const from = indices[i + j], to = indices[i + (j + 1) % 3];
      const a = vertices[from], b = vertices[to];
      if (a === b) continue;
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      const edge = edges.get(key);
      if (edge) edge.count++;
      else edges.set(key, { a, b, from, count: 1 });
    }
  }
  const rim = new Map();
  for (const edge of edges.values()) if (edge.count === 1) rim.set(edge.a, edge);
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const proximalCut = (geometry.boundingBox.min.z + geometry.boundingBox.max.z) / 2;
  const originalCount = indices.length;
  const extended = [], widened = new Map();
  while (rim.size) {
    const first = rim.keys().next().value;
    const ring = [];
    let next = first;
    while (rim.has(next)) {
      const edge = rim.get(next);
      ring.push(edge.from);
      rim.delete(next);
      next = edge.b;
    }
    if (next !== first) continue;
    let closure = ring;
    if (extension && ring.every(index => position.getZ(index) < proximalCut)) {
      // Open the narrow jacket seam to its cloth width and continue it
      // rearward so the fabric crosses the camera edge during a reach.
      const center = new Vector3();
      for (const index of ring) center.add(point.fromBufferAttribute(position, index));
      center.multiplyScalar(1 / ring.length);
      for (const index of ring) widened.set(vertices[index], center);
      closure = ring.map(index => position.count + extended.push(index) - 1);
      for (let i = 0; i < ring.length; i++) {
        const j = (i + 1) % ring.length;
        indices.push(ring[j], ring[i], closure[i], ring[j], closure[i], closure[j]);
      }
    }
    // Reverse the open edge winding and reuse the authored skin weights on
    // each rim vertex, so the sewn end follows every arm pose.
    for (let i = 1; i + 1 < closure.length; i++) indices.push(closure[0], closure[i + 1], closure[i]);
  }
  if (extended.length) {
    for (const [name, source] of Object.entries(geometry.attributes)) {
      const { itemSize, normalized } = source;
      const array = new source.array.constructor((source.count + extended.length) * itemSize);
      const attribute = new BufferAttribute(array, itemSize, normalized);
      for (let i = 0; i < attribute.count; i++) {
        const from = i < source.count ? i : extended[i - source.count];
        for (let j = 0; j < itemSize; j++) attribute.setComponent(i,j,source.getComponent(from,j));
        if (name !== "position") continue;
        const center = widened.get(vertices[from]);
        if (center) {
          attribute.setX(i, center.x + (source.getX(from) - center.x) * width);
          attribute.setY(i, center.y + (source.getY(from) - center.y) * width);
        }
        if (i >= source.count) attribute.setZ(i, source.getZ(from) - extension);
      }
      geometry.setAttribute(name, attribute);
    }
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  }
  if (indices.length > originalCount) geometry.setIndex(indices);
}

export const radioShoulderLimit = .055;

// The hand is skinned to an IK control separate from the FK sleeve chain.
// Fit both to the same two-bone solution, leaving the right arm and receiver alone.
export function createSupportArm(root, sidearm = false) {
  const upper = root.getObjectByName(sidearm ? "UpArm_L_03" : "UpArm_L");
  const forearm = root.getObjectByName(sidearm ? "Forearm_L_04" : "Forearm_L");
  const wrist = root.getObjectByName(sidearm ? "Hand_L_016" : "Hand_L");
  root.traverse(mesh => {
    if (mesh.isSkinnedMesh && mesh.material?.name?.startsWith("Shift jacket"))
      closeSleeveRims(mesh.geometry, { extension: .65, width: 3.3 });
  });
  const fingers = [];
  let indexTip;
  wrist.traverse(bone => {
    if (/^Bone_L\.?011(?:_\d+)?_end(?:_\d+)?$/.test(bone.name)) indexTip = bone;
    const match = /^Bone_L\.?(\d+)(?:_\d+)?$/.exec(bone.name);
    const joint = Number(match?.[1]);
    if (joint > 0) fingers.push({ bone, joint });
  });
  const bones = [upper, forearm, wrist, ...fingers.map(({ bone }) => bone)];
  const rotations = bones.map(() => new Quaternion());
  const wristLocal = new Vector3(), upperLocal = new Vector3(), forearmLocal = new Vector3();
  let modified = false;
  const shoulder = new Vector3(), elbow = new Vector3(), grip = new Vector3();
  const target = new Vector3(), bend = new Vector3(), reach = new Vector3();
  const control = new Vector3(), tip = new Vector3();
  const reachRay = new Vector3(), wristOffset = new Vector3(), reachCenter = new Vector3();
  const shoulderShift = new Vector3();
  const radioAnchor = new Vector3(), torsoCorrection = new Vector3();
  let radioAnchored = false;
  const nextElbow = new Vector3(), direction = new Vector3(), desired = new Vector3(), lowerDirection = new Vector3();
  const dorsal = new Vector3(), fingertip = new Vector3(), cross = new Vector3();
  const wristRotation = new Quaternion(), parentRotation = new Quaternion(), localRotation = new Quaternion();
  const swing = new Quaternion();
  const open = new Quaternion();
  const matrix = new Matrix4(), angles = new Euler();

  function restore() {
    if (!modified) return;
    modified = false;
    bones.forEach((bone, i) => bone.quaternion.copy(rotations[i]));
    wrist.position.copy(wristLocal);
    upper.position.copy(upperLocal);
    forearm.position.copy(forearmLocal);
  }

  function rotateLimb(bone, from, to) {
    swing.setFromUnitVectors(from.normalize(), to.normalize());
    bone.parent.getWorldQuaternion(parentRotation);
    localRotation.copy(parentRotation).invert().multiply(swing).multiply(parentRotation);
    bone.quaternion.premultiply(localRotation);
    bone.updateWorldMatrix(false, true);
  }

  function anchorRadio() { upper.getWorldPosition(radioAnchor); radioAnchored = true; }

  function pose(gesture, camera) {
    if (!gesture?.point || gesture.weight <= 0) return;
    target.copy(gesture.point).applyMatrix4(camera.matrixWorldInverse);
    if (target.z >= -.045 || Math.abs(target.x) > -target.z * 1.2) return;
    modified = true;
    bones.forEach((bone, i) => rotations[i].copy(bone.quaternion));
    wristLocal.copy(wrist.position);
    upperLocal.copy(upper.position);
    forearmLocal.copy(forearm.position);
    upper.getWorldPosition(shoulder);
    forearm.getWorldPosition(elbow);
    wrist.getWorldPosition(grip);
    const { kind, weight, stroke } = gesture;
    const radio = kind === "radio";
    lowerDirection.subVectors(grip, elbow);
    const finish = handPoses[kind];
    dorsal.fromArray(finish.dorsal);
    fingertip.fromArray(finish.fingers);
    angles.set(kind === "breaker" ? -.58 * stroke : 0, 0, kind === "radio" ? -.95 * stroke : 0);
    dorsal.applyEuler(angles).normalize();
    fingertip.applyEuler(angles).addScaledVector(dorsal, -fingertip.dot(dorsal)).normalize();
    cross.crossVectors(dorsal, fingertip);
    wristRotation.setFromRotationMatrix(matrix.makeBasis(dorsal, fingertip, cross));

    const foreLength = elbow.distanceTo(grip);
    if (radio) {
      // Reach from the torso lean with a small extension on the upper-arm
      // axis, preserving the width and animation of the sleeve.
      forearm.position.multiplyScalar(1 + .15 * weight);
      forearm.getWorldPosition(elbow);
    }
    const upperLength = shoulder.distanceTo(elbow);
    // Barrel retention moves the receiver toward the camera. The support
    // shoulder remains on its captured torso base while the recorder leans.
    if (radio && radioAnchored) {
      torsoCorrection.subVectors(radioAnchor, shoulder);
      shoulder.add(torsoCorrection);
      elbow.add(torsoCorrection);
    }
    // Retention pulls the held weapon toward the recorder near a wall.
    // Keep the reaching shoulder forward and below the lens as it releases.
    const shoulderFloor = kind === "breaker" ? -.286 : -.235;
    shoulderShift.set(sidearm ? -.060 : -.112, Math.min(-.044, shoulderFloor - shoulder.y),
      Math.min(-.018, -.205 - shoulder.z)).multiplyScalar(weight);
    if (radio) shoulderShift.set(-.018, -.042, -.030).multiplyScalar(weight).clampLength(0, radioShoulderLimit);
    shoulder.add(shoulderShift);
    elbow.add(shoulderShift);
    wristOffset.copy(fingertip).multiplyScalar(-finish.wrist).addScaledVector(dorsal, .027);
    if (kind === "door") wristOffset.z -= .06 * stroke;
    if (kind === "breaker") wristOffset.y -= .054;
    const maxReach = (upperLength + foreLength) * .993;
    control.copy(target);
    if (radio && indexTip) {
      // Pose the hand first, then solve the wrist from the index pad.
      // The hand control has its own parent, independent of the sleeve bones.
      wrist.parent.getWorldQuaternion(parentRotation).invert();
      wrist.quaternion.slerp(localRotation.copy(wristRotation).premultiply(parentRotation), weight);
      curlFingers(finish, weight);
      indexTip.getWorldPosition(tip);
      wristOffset.subVectors(grip, tip);
    } else if (!radio) {
      // Stay on the fixture's sightline at the edge of its reach.
      reachRay.copy(target).normalize();
      reachCenter.copy(shoulder).sub(wristOffset);
      const alongRay = reachCenter.dot(reachRay);
      const toEdge = maxReach ** 2 - reachCenter.lengthSq() + alongRay ** 2;
      const maxDepth = alongRay + Math.sqrt(Math.max(0, toEdge));
      if (maxDepth > 0 && target.lengthSq() > maxDepth ** 2) target.copy(reachRay).multiplyScalar(maxDepth);
    }
    target.add(wristOffset);
    target.lerp(grip, 1 - weight);
    target.y -= .053 * Math.sin(Math.PI * weight);

    upper.parent.worldToLocal(upper.position.copy(shoulder));

    reach.subVectors(target, shoulder);
    const distance = MathUtils.clamp(reach.length(), Math.abs(upperLength - foreLength) + .001,
      maxReach);
    reach.normalize();
    target.copy(shoulder).addScaledVector(reach, distance);
    bend.subVectors(elbow, shoulder);
    bend.addScaledVector(reach, -bend.dot(reach)).normalize();
    desired.set(-.9, -.42, .08).addScaledVector(reach, -desired.dot(reach)).normalize();
    bend.lerp(desired, .60 * weight).normalize();
    const along = (upperLength ** 2 - foreLength ** 2 + distance ** 2) / (2 * distance);
    const offset = Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2));
    nextElbow.copy(shoulder).addScaledVector(reach, along).addScaledVector(bend, offset);
    rotateLimb(upper, direction.subVectors(elbow, shoulder), desired.subVectors(nextElbow, shoulder));
    lowerDirection.applyQuaternion(swing);
    rotateLimb(forearm, lowerDirection, desired.subVectors(target, nextElbow));

    wrist.parent.worldToLocal(wrist.position.copy(target));
    if (!radio || !indexTip) {
      wrist.parent.getWorldQuaternion(parentRotation).invert();
      wrist.quaternion.slerp(wristRotation.premultiply(parentRotation), weight);
      curlFingers(finish, weight);
    }
    if (radio && indexTip) return indexTip.getWorldPosition(tip).distanceToSquared(control) <= .010 ** 2;
    return false;
  }

  function curlFingers(finish, weight) {
    for (const { bone, joint } of fingers) {
      if (joint <= 20 && joint % 4 === 0) continue;
      // Relax the distal segments into a push, or curl around the breaker/dial.
      const curl = (joint > 20 ? .43 : .67) * finish.curl;
      open.setFromEuler(angles.set(0, 0, curl));
      bone.quaternion.slerp(open, weight * (joint > 20 ? .55 : .88));
    }
  }

  return { anchorRadio, pose, restore };
}
