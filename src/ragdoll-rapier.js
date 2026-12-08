import Rapier from "../node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs";
import { MathUtils, Matrix4, Mesh, Quaternion, Vector3 } from "three/webgpu";
import { houseActorGround } from "./solo-actor-ground.js";
import { DOOR, FLOORS, FURNITURE, STAIRS, WALLS } from "./solo-layout.js";

const { clamp } = MathUtils;
const step = 1 / 60;
const up = new Vector3(0, 1, 0);
const fingerCurl = .32;
const right = new Vector3(1, 0, 0);
const rotation = new Quaternion();
const vector = value => new Vector3().copy(value);
const directions = [-1, 0, 1].flatMap(x => [-1, 0, 1].flatMap(y => [-1, 0, 1]
  .filter(z => x || y || z).map(z => new Vector3(x, y, z))));
let ready;
export function initializeRagdollPhysics() {
  return ready ??= Rapier.init();
}

function fitSkinHulls(parts, meshes) {
  const byBone = new Map(parts.map(part => [part.bone, part]));
  const fitted = new Map(parts.filter(({ name }) => /(?:Arm|Leg|Head)$/.test(name)).map(part => [part, {
    inverse: part.bone.getWorldQuaternion(new Quaternion()).invert(),
    origin: part.bone.getWorldPosition(new Vector3()),
    extrema: directions.map(() => ({ score: -Infinity, point: new Vector3() })),
  }]));
  const point = new Vector3(), local = new Vector3();
  for (const mesh of meshes) {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!skinIndex || !skinWeight) continue;
    const owners = mesh.skeleton.bones.map(bone => {
      while (bone && !byBone.has(bone)) bone = bone.parent;
      return byBone.get(bone);
    });
    for (let i = 0; i < skinIndex.count; i++) {
      const contributions = new Map();
      for (let slot = 0; slot < 4; slot++) {
        const bone = mesh.skeleton.bones[skinIndex.getComponent(i, slot)];
        const owner = owners[skinIndex.getComponent(i, slot)];
        if (!fitted.has(owner) || /Hand|Finger|Foot|Toe/i.test(bone.name)) continue;
        contributions.set(owner, (contributions.get(owner) ?? 0) + skinWeight.getComponent(i, slot));
      }
      if (!contributions.size) continue;
      mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
      for (const [part, weight] of contributions) {
        if (weight < .34) continue;
        const { inverse, origin, extrema } = fitted.get(part);
        local.copy(point).sub(origin).applyQuaternion(inverse);
        // Loose shoulders of the hair cards are outside the rigid skull.
        if (part.name === "Head" && local.lengthSq() > .29 ** 2) continue;
        for (const [index, direction] of directions.entries()) {
          const score = local.dot(direction);
          if (score <= extrema[index].score) continue;
          extrema[index].score = score;
          extrema[index].point.copy(local);
        }
      }
    }
  }
  for (const [part, { extrema }] of fitted) {
    const points = extrema.filter(({ score }) => Number.isFinite(score)).flatMap(({ point }) => point.toArray());
    if (points.length >= 12) part.shapes[0].points = new Float32Array(points);
  }
}

const core = [
  // name, attachment, mass, swing and twist limits in radians
  ["Hips", null, 12],
  ["Spine", "Hips", 8, .37, .24],
  ["Spine1", "Spine", 14, .36, .26],
  ["Neck", "Spine1", 1.3, .46, .35],
  ["Head", "Neck", 5, .66, .58],
];
const limbs = ["Left", "Right"].flatMap(side => [
  [side + "Arm", "Spine1", 2.6, 1.46, .91, side + "ForeArm"],
  [side + "ForeArm", side + "Arm", 1.7, 0, 0, side + "Hand"],
  [side + "UpLeg", "Hips", 7.2, .86, .49, side + "Leg"],
  [side + "Leg", side + "UpLeg", 4.4, 0, 0, side + "Foot"],
]);

export function createRagdollRig(root, find, meshes = []) {
  const parts = [...core, ...limbs].map(([name, parent, mass, swing, twist, tip]) => ({
    name, parent, mass, swing, twist, tip, bone: find(name), shapes: [],
  }));
  const byName = new Map(parts.map(part => [part.name, part]));
  const current = parts.map(() => ({ position: new Vector3(), rotation: new Quaternion() }));
  const previous = parts.map(() => ({ position: new Vector3(), rotation: new Quaternion() }));
  const soles = new Map(), palms = new Map();
  let interval = 0;

  function local(bone, world) {
    return world.clone().sub(bone.getWorldPosition(new Vector3()))
      .applyQuaternion(bone.getWorldQuaternion(new Quaternion()).invert());
  }

  // Use the fitted rest rig for dimensions. The shapes are expressed in metres
  // in their bone frames and follow the animated pose at the moment of impact.
  function box(name, center, half, orientation = root.quaternion, frameBone) {
    const part = byName.get(name);
    const bone = frameBone ?? part.bone;
    const frame = bone.getWorldQuaternion(new Quaternion()).invert().multiply(orientation);
    part.shapes.push({ center: local(bone, center), frame, half, frameBone });
  }

  function capsule(name, start, end, radius, frameBone) {
    const part = byName.get(name);
    const bone = frameBone ?? part.bone;
    const a = local(bone, start), b = local(bone, end);
    const axis = b.clone().sub(a);
    part.shapes.push({
      center: a.lerp(b, .5),
      frame: new Quaternion().setFromUnitVectors(up, axis.clone().normalize()),
      halfLength: Math.max(.005, axis.length() * .5 - radius), radius, frameBone,
    });
  }

  const point = name => find(name).getWorldPosition(new Vector3());
  const ahead = new Vector3(0, 0, 1).applyQuaternion(root.quaternion);
  const shoulderWidth = point("LeftArm").distanceTo(point("RightArm"));
  const pelvisWidth = point("LeftUpLeg").distanceTo(point("RightUpLeg"));
  const chest = point("Spine1").lerp(point("Neck"), .36);
  const abdomen = point("Hips").lerp(point("Spine1"), .58);
  const pelvis = point("Hips").addScaledVector(up, -.038);
  box("Hips", pelvis, [pelvisWidth * .77, .125, .12]);
  box("Spine", abdomen, [shoulderWidth * .34, .115, .112]);
  box("Spine1", chest, [shoulderWidth * .41, .13, .128]);
  const neck = point("Neck"), head = point("Head");
  capsule("Neck", neck, head.clone(), .066);
  const headTop = head.clone().addScaledVector(up, .24).addScaledVector(ahead, -.018);
  capsule("Head", head.clone().addScaledVector(up, .015), headTop, .108);

  for (const [name, , , , , tip] of limbs) {
    const start = point(name), end = point(tip);
    const upper = name.endsWith("Arm") && !name.endsWith("ForeArm");
    const forearm = name.endsWith("ForeArm");
    const thigh = name.endsWith("UpLeg");
    const radius = upper ? .077 : forearm ? .061 : thigh ? .108 : .072;
    capsule(name, start.clone().lerp(end, .05), end, radius);
    const side = name.startsWith("Left") ? "Left" : "Right";
    if (forearm) {
      const fingertips = find(side + "HandFinger1", side + "HandMiddle3", side + "HandMiddle1", side + "FingerBase");
      const palmEnd = fingertips?.getWorldPosition(new Vector3()) ?? end.clone().lerp(start, -.48);
      const hand = find(tip);
      capsule(name, end, palmEnd.lerp(end, -.42), .047, hand);
      const palmShape = byName.get(name).shapes.at(-1);
      const handBones = new Set();
      hand.traverse(bone => { if (bone.isBone) handBones.add(bone); });
      const samples = [];
      for (const mesh of meshes) {
        const { skinIndex, skinWeight } = mesh.geometry.attributes;
        if (!skinIndex || !skinWeight) continue;
        for (let i = 0; i < skinIndex.count; i++) {
          let weight = 0;
          for (let joint = 0; joint < 4; joint++)
            if (handBones.has(mesh.skeleton.bones[skinIndex.getComponent(i, joint)]))
              weight += skinWeight.getComponent(i, joint);
          if (weight >= .73) samples.push([mesh, i]);
        }
      }
      if (samples.length >= 4) palms.set(palmShape, samples);
    } else if (!thigh && !upper) {
      const toe = find(side + "ToeBase", side + "Toe");
      const toeEnd = toe?.getWorldPosition(new Vector3()) ?? end.clone().addScaledVector(ahead, .14);
      const sole = end.clone().lerp(toeEnd, .48).addScaledVector(up, -.038);
      const heading = toeEnd.sub(end).setY(0).normalize();
      const frame = heading.lengthSq() ? new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), heading) : root.quaternion;
      const foot = find(tip);
      box(name, sole, [.069, .051, .115], frame, foot);
      const { center, frame: soleFrame, half: [width, height, depth] } = byName.get(name).shapes.at(-1);
      soles.set(foot, [-width, width].flatMap(x => [-height, height].flatMap(y =>
        [-depth, depth].map(z => new Vector3(x, y, z).applyQuaternion(soleFrame).add(center)))));
    }
  }
  fitSkinHulls(parts, meshes);

  // Close the fingers around the palm slowly after handoff. The authored
  // hands stay attached to the forearms and share their contact geometry.
  const fingers = [];
  root.traverse(bone => {
    if (!bone.isBone || !/(?:hand(?:finger|index|middle|ring|pinky)\d|fingerbase)/i.test(bone.name)) return;
    const child = bone.children.find(node => node.isBone);
    const end = child?.getWorldPosition(new Vector3()) ?? bone.getWorldPosition(new Vector3());
    const axis = local(bone, end).normalize().cross(local(bone,
      bone.getWorldPosition(new Vector3()).addScaledVector(up, -1)).normalize());
    if (axis.lengthSq() < .001) axis.copy(right);
    fingers.push({ bone, axis: axis.normalize(), start: new Quaternion(), rest: bone.quaternion.clone() });
  });

  function handHulls() {
    const hulls = new Map([...palms].map(([shape, samples]) => [shape, new Float32Array(samples.length * 6)]));
    const point = new Vector3(), rotation = new Quaternion(), weighted = new Vector3(), skinned = new Vector3();
    function sample(curling) {
      // Each pass has a fixed pose. Compose a skin transform once for each
      // sampled bone instead of multiplying the same matrices per vertex.
      const skinners = new Map();
      for (const [shape, samples] of palms) {
        const points = hulls.get(shape), hand = shape.frameBone;
        const origin = hand.getWorldPosition(new Vector3());
        const inverse = hand.getWorldQuaternion(new Quaternion()).invert();
        let next = curling ? samples.length * 3 : 0;
        for (const [mesh, index] of samples) {
          if (!skinners.has(mesh)) skinners.set(mesh, { matrices: [], morphing: mesh.morphTargetInfluences?.some(Boolean) });
          const { matrices, morphing } = skinners.get(mesh);
          const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
          const { skeleton } = mesh;
          // Use the current facial morphs while sharing the bone matrices with the rest of this palm.
          if (morphing) Mesh.prototype.getVertexPosition.call(mesh, index, point);
          else point.fromBufferAttribute(position, index);
          point.applyMatrix4(mesh.bindMatrix);
          skinned.set(0, 0, 0);
          for (let joint = 0; joint < 4; joint++) {
            const weight = skinWeight.getComponent(index, joint);
            if (weight === 0) continue;
            const bone = skinIndex.getComponent(index, joint);
            matrices[bone] ??= new Matrix4().multiplyMatrices(skeleton.bones[bone].matrixWorld, skeleton.boneInverses[bone]);
            skinned.addScaledVector(weighted.copy(point).applyMatrix4(matrices[bone]), weight);
          }
          point.copy(skinned).applyMatrix4(mesh.bindMatrixInverse);
          point.applyMatrix4(mesh.matrixWorld);
          point.sub(origin).applyQuaternion(inverse);
          points[next++] = point.x;
          points[next++] = point.y;
          points[next++] = point.z;
        }
      }
    }

    // Cover both the animated palm and the final curl to keep fingers above
    // the floor and risers without adding separate bodies to their joints.
    sample(false);
    for (const { bone, axis, start } of fingers) {
      start.copy(bone.quaternion);
      bone.quaternion.multiply(rotation.setFromAxisAngle(axis, fingerCurl));
    }
    for (const shape of palms.keys()) shape.frameBone.updateWorldMatrix(false, true);
    sample(true);
    for (const { bone, start } of fingers) bone.quaternion.copy(start);
    for (const shape of palms.keys()) shape.frameBone.updateWorldMatrix(false, true);
    return hulls;
  }

  function capture(dt, preserveVelocity = false) {
    if (!preserveVelocity) interval = dt;
    const point = new Vector3(), orientation = new Quaternion();
    parts.forEach(({ bone }, index) => {
      const from = previous[index];
      const to = current[index];
      bone.getWorldPosition(point);
      bone.getWorldQuaternion(orientation);
      if (preserveVelocity) {
        // The flinch can change the pose during the same simulation tick.
        // Rebase the previous sample to keep the incoming mocap velocity.
        from.position.add(point.clone().sub(to.position));
        from.rotation.multiply(to.rotation.clone().invert().multiply(orientation));
      } else {
        from.position.copy(to.position);
        from.rotation.copy(to.rotation);
      }
      to.position.copy(point);
      to.rotation.copy(orientation);
    });
  }

  function restore() {
    for (const { bone, rest } of fingers) bone.quaternion.copy(rest);
    for (const { bone, restPosition, restRotation } of parts) {
      bone.position.copy(restPosition);
      bone.quaternion.copy(restRotation);
    }
    interval = 0;
  }

  for (const part of parts) {
    part.restPosition = part.bone.position.clone();
    part.restRotation = part.bone.quaternion.clone();
    if (!/^(?:Spine1?|(?:Left|Right)UpLeg)$/.test(part.name)) continue;
    // Define hip and torso stops in the fitted rest rig. The animated pose at
    // handoff can already be bent, so using it as the limit center permits an
    // extra full swing past the intended anatomical stop.
    const a = byName.get(part.parent).bone;
    const aim = part.tip ? point(part.tip).sub(point(part.name)).normalize() : up;
    const frame = new Quaternion().setFromUnitVectors(right, aim);
    part.restLimitFrames = {
      frameA: a.getWorldQuaternion(new Quaternion()).invert().multiply(frame),
      frameB: part.bone.getWorldQuaternion(new Quaternion()).invert().multiply(frame),
    };
  }
  const footPosition = new Vector3(), footRotation = new Quaternion(), vertex = new Vector3();
  function soleLift(foot, floor, baseY) {
    foot.getWorldPosition(footPosition);
    foot.getWorldQuaternion(footRotation);
    let lift = 0;
    for (const corner of soles.get(foot)) {
      vertex.copy(corner).applyQuaternion(footRotation).add(footPosition);
      lift = Math.max(lift, floor(vertex.x, vertex.z, baseY) - vertex.y);
    }
    return lift;
  }
  return { parts, current, previous, fingers, capture, restore, soleLift, handHulls, get interval() { return interval; } };
}

function angularVelocity(from, to, dt) {
  const delta = to.clone().multiply(from.clone().invert()).normalize();
  const axis = new Vector3(delta.x, delta.y, delta.z);
  const sine = axis.length();
  return sine > 1e-5
    ? axis.multiplyScalar(2 * Math.atan2(sine, Math.abs(delta.w)) * Math.sign(delta.w) / (dt * sine)).clampLength(0, 14)
    : axis.set(0, 0, 0);
}

function attachJoint(world, part, parent, rootRotation) {
  const anchor1 = part.position.clone().sub(parent.position).applyQuaternion(parent.inverse);
  const anchor2 = new Vector3();
  let axis = new Vector3(0, 1, 0).applyQuaternion(part.orientation);
  if (part.tip) axis = part.find(part.tip).getWorldPosition(axis).sub(part.position).normalize();

  if (!part.swing) {
    const upper = part.position.clone().sub(parent.position).normalize();
    const bend = upper.angleTo(axis);
    const flexAxis = new Vector3().crossVectors(upper, axis);
    if (flexAxis.lengthSq() < .001) {
      flexAxis.copy(right).applyQuaternion(rootRotation).addScaledVector(upper,
        -flexAxis.dot(upper));
    }
    flexAxis.normalize();
    const axis1 = flexAxis.clone().applyQuaternion(parent.inverse);
    const axis2 = flexAxis.clone().applyQuaternion(part.inverse);
    const data = Rapier.JointData.revoluteWithAxes(anchor1, anchor2, axis1, axis2);
    const joint = world.createImpulseJoint(data, parent.body, part.body, true);
    const frame = new Quaternion().setFromUnitVectors(right, flexAxis);
    joint.setLocalFrame1(anchor1, parent.inverse.clone().multiply(frame));
    joint.setLocalFrame2(anchor2, part.inverse.clone().multiply(frame));
    joint.setLimits(-bend - .14, Math.max(.10, 2.52 - bend));
    joint.configureMotorVelocity(0, .22);
    joint.setContactsEnabled(false);
    return { joint, anchor1, hinged: true };
  }

  const joint = world.createImpulseJoint(Rapier.JointData.spherical(anchor1, anchor2), parent.body, part.body, true);
  joint.setContactsEnabled(false);
  if (part.restLimitFrames) return { joint, anchor1, ...part.restLimitFrames };
  const frame = new Quaternion().setFromUnitVectors(right, axis);
  const frameA = parent.inverse.clone().multiply(frame);
  const frameB = part.inverse.clone().multiply(frame);
  return { joint, anchor1, frameA, frameB };
}

function ballAngles(part, parent) {
  const { frameA, frameB } = part.constraint;
  const a = new Quaternion().copy(parent.body.rotation()).multiply(frameA);
  const b = new Quaternion().copy(part.body.rotation()).multiply(frameB);
  const relative = a.clone().invert().multiply(b);
  if (relative.w < 0) relative.set(-relative.x, -relative.y, -relative.z, -relative.w);
  const twist = new Quaternion(relative.x, 0, 0, relative.w).normalize();
  const swing = relative.clone().multiply(twist.clone().invert()).normalize();
  return { a, b, swing, angle: 2 * Math.atan2(Math.hypot(swing.y, swing.z), swing.w),
    twist: 2 * Math.atan2(twist.x, twist.w) };
}

function ballTarget({ a, swing, angle, twist }, swingLimit, twistLimit) {
  return a.clone().multiply(new Quaternion().slerp(swing, angle > swingLimit ? swingLimit / angle : 1))
    .multiply(new Quaternion().setFromAxisAngle(right, clamp(twist, -twistLimit, twistLimit)));
}

// A damped angular spring starts inboard of the hard stop so incoming
// momentum is absorbed by the solver before a position correction is needed.
function limitBall(part, parent) {
  const angles = ballAngles(part, parent);
  const swing = part.swing * .96, twist = part.twist * .96;
  if (angles.angle <= swing && Math.abs(angles.twist) <= twist) return;
  const error = angularVelocity(angles.b, ballTarget(angles, swing, twist), step * 3);
  const magnitude = error.length();
  if (magnitude < .005) return;
  const axis = error.divideScalar(magnitude);
  const relativeSpeed = vector(part.body.angvel()).sub(parent.body.angvel()).dot(axis);
  const delta = clamp(magnitude - 1.15 * relativeSpeed, 0, 8);
  if (!delta) return;
  const effective = body => {
    const inverse = body.effectiveWorldInvInertia();
    const { x, y, z } = axis;
    return inverse.m11 * x * x + inverse.m22 * y * y + inverse.m33 * z * z +
      2 * (inverse.m12 * x * y + inverse.m13 * x * z + inverse.m23 * y * z);
  };
  const correction = axis.multiplyScalar(delta / (effective(part.body) + effective(parent.body)));
  part.body.applyTorqueImpulse(correction, true);
  parent.body.applyTorqueImpulse(correction.negate(), true);
}

function projectBall(part, parent) {
  const angles = ballAngles(part, parent);
  if (angles.angle <= part.swing + 1e-6 && Math.abs(angles.twist) <= part.twist + 1e-6) return false;
  const target = ballTarget(angles, part.swing, part.twist);
  const correction = target.clone().multiply(angles.b.clone().invert()).normalize();
  const axis = angularVelocity(angles.b, target, step).normalize();
  const outward = Math.min(0, vector(part.body.angvel()).sub(parent.body.angvel()).dot(axis));
  const pivot = vector(part.body.translation());
  const anchor = part.constraint.anchor1.clone()
    .applyQuaternion(parent.body.rotation()).add(parent.body.translation());
  // Move the child chain about the same joint pivot. Rotating one body in
  // isolation would stretch the next joint or invalidate its revolute limit.
  const orientation = new Quaternion();
  for (const { body } of part.chain) {
    const position = vector(body.translation()).sub(pivot).applyQuaternion(correction).add(anchor);
    body.setTranslation(position, true);
    body.setRotation(orientation.copy(body.rotation()).premultiply(correction), true);
    if (outward) body.setAngvel(vector(body.angvel()).addScaledVector(axis, -outward), true);
  }
  return true;
}

export function createRagdollWorld(layout = {}, { deferJoints = false } = {}) {
  const world = new Rapier.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = step;
  world.numSolverIterations = 12;
  world.numInternalPgsIterations = 2;
  world.maxCcdSubsteps = 4;
  const events = new Rapier.EventQueue(true);
  const statics = new Map();
  const overlapSurfaces = [];
  const movingParts = new Map();
  const active = new Set();
  const seating = new Map();
  const resting = doll => doll.settled || seating.has(doll);
  let accumulator = 0, doorAngle;

  function addBox(spec, fixed) {
    const desc = Rapier.ColliderDesc.cuboid(spec.w / 2, spec.h / 2, spec.d / 2)
      .setFriction(clamp(spec.friction ?? .72, .4, .85)).setRestitution(.025);
    const collider = fixed ? world.createCollider(desc, fixed) :
      world.createCollider(desc.setTranslation(spec.x, spec.y, spec.z));
    statics.set(collider.handle, { ...spec, collider });
    // Each fitted body collider stays within .65 m of its center. Cull
    // distant fixed boxes by axis before asking Rapier for narrow-phase data.
    const margin = fixed ? Math.hypot(spec.w, spec.h, spec.d) / 2 + .65 : .65;
    overlapSurfaces.push({ collider, center: spec,
      x: margin + (fixed ? 0 : spec.w / 2),
      y: margin + (fixed ? 0 : spec.h / 2),
      z: margin + (fixed ? 0 : spec.d / 2) });
    return collider;
  }

  for (const spec of [...WALLS, ...FLOORS, ...FURNITURE]) addBox(spec);
  const depth = (STAIRS.near - STAIRS.far) / STAIRS.steps;
  for (let i = 0; i < STAIRS.steps; i++) {
    const h = (i + 1) * STAIRS.rise / STAIRS.steps;
    addBox({ id: "tread-" + (i + 1), kind: "tread", surface: "concrete",
      w: STAIRS.maxX - STAIRS.minX, h, d: depth + .004, x: (STAIRS.minX + STAIRS.maxX) / 2,
      y: h / 2, z: STAIRS.near - (i + .5) * depth });
  }
  const door = world.createRigidBody(Rapier.RigidBodyDesc.kinematicPositionBased());
  addBox({ ...DOOR, id: "fire-door", kind: "wall", surface: "metal" }, door);
  const doorBounds = overlapSurfaces.at(-1);
  const readDoor = () => layout.physics?.door?.leaf?.rotation.y ?? layout.doorAngle ?? 0;
  function syncDoor(immediate) {
    const angle = readDoor();
    doorAngle = angle;
    const translation = { x: DOOR.x + DOOR.w / 2 * (1 - Math.cos(angle)),
      y: DOOR.y + DOOR.h / 2, z: DOOR.z + DOOR.w / 2 * Math.sin(angle) };
    rotation.setFromAxisAngle(up, angle);
    door.setNextKinematicTranslation(translation);
    door.setNextKinematicRotation(rotation);
    if (immediate) {
      door.setTranslation(translation, false);
      door.setRotation(rotation, false);
    }
  }
  syncDoor(true);

  function clearStaticOverlap(doll) {
    const parts = [...doll.parts.values()];
    doorBounds.center = doorBounds.collider.translation();
    for (let pass = 0; pass < 5; pass++) {
      let deepest = null;
      for (const { colliders } of parts) {
        for (const collider of colliders) {
          const { x, y, z } = collider.translation();
          for (const surface of overlapSurfaces) {
            const center = surface.center;
            if (!center || Math.abs(x - center.x) > surface.x || Math.abs(y - center.y) > surface.y ||
              Math.abs(z - center.z) > surface.z) continue;
            const contact = collider.contactCollider(surface.collider, 0);
            if (contact && contact.distance < (deepest?.distance ?? -.013)) deepest = contact;
          }
        }
      }
      if (!deepest) break;
      const correction = vector(deepest.normal2).multiplyScalar(-deepest.distance - .006);
      // Move all 13 bodies together to preserve captured pose and joint anchors.
      for (const { body } of parts) body.setTranslation(vector(body.translation()).add(correction), true);
      world.propagateModifiedBodyPositionsToColliders();
    }
  }

  function connectJoints(doll) {
    const { actor, parts } = doll;
    for (const part of parts.values()) {
      if (part.parent) part.constraint = attachJoint(world, part, parts.get(part.parent), actor.root.quaternion);
      for (let ancestor = part; ancestor; ancestor = parts.get(ancestor.parent)) ancestor.chain.push(part);
    }
  }

  function spawn(actor, hit, direction, strength) {
    if (!active.size) syncDoor(true);
    const { ragdollRig: rig } = actor;
    const doll = { actor, parts: new Map(), age: 0, quiet: 0, thudAt: 0, impacted: false, settled: false,
      fallHeading: direction.clone().setY(0).normalize(),
      maxPenetration: 0, contacts: new Set() };
    const find = name => actor.ragdollBone(name);
    const hands = rig.handHulls();
    for (const [i, part] of rig.parts.entries()) {
      const { position, rotation: orientation } = rig.current[i];
      const before = rig.previous[i];
      const body = world.createRigidBody(Rapier.RigidBodyDesc.dynamic()
        .setTranslation(position.x, position.y, position.z).setRotation(orientation)
        .setLinearDamping(1.08).setAngularDamping(4.2).setCcdEnabled(true).setSoftCcdPrediction(.055)
        .setAdditionalSolverIterations(3).setCanSleep(false));
      const colliders = [];
      const inverse = orientation.clone().invert();
      for (const shape of part.shapes) {
        const vertices = hands.get(shape) ?? shape.points;
        const hull = vertices && Rapier.ColliderDesc.convexHull(vertices);
        const desc = hull ?? (shape.half ? Rapier.ColliderDesc.cuboid(...shape.half) :
          Rapier.ColliderDesc.capsule(shape.halfLength, shape.radius));
        const center = hull ? new Vector3() : shape.center.clone();
        const frame = hull ? new Quaternion() : shape.frame.clone();
        if (shape.frameBone) {
          const worldRotation = shape.frameBone.getWorldQuaternion(new Quaternion());
          center.applyQuaternion(worldRotation).add(shape.frameBone.getWorldPosition(new Vector3()))
            .sub(position).applyQuaternion(inverse);
          frame.premultiply(worldRotation).premultiply(inverse);
        }
        const { x, y, z } = center;
        const mass = part.mass * (part.shapes.length === 1 ? 1 : colliders.length === 0 ? .85 : .15 / (part.shapes.length - 1));
        const collider = world.createCollider(desc.setTranslation(x, y, z).setRotation(frame)
          .setMass(mass).setFriction(.63).setRestitution(.02).setContactSkin(part.name === "Head" ? .025 : vertices ? .014 : .008)
          .setActiveEvents(Rapier.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(135), body);
        colliders.push(collider);
        movingParts.set(collider.handle, doll);
      }
      if (rig.interval > 0) {
        const angular = angularVelocity(before.rotation, orientation, rig.interval);
        const linear = position.clone().sub(before.position).divideScalar(rig.interval).clampLength(0, 5.5);
        linear.add(angular.clone().cross(vector(body.worldCom()).sub(position)));
        body.setLinvel(linear, true);
        body.setAngvel(angular, true);
      }
      doll.parts.set(part.name, { ...part, position, orientation, inverse, body, colliders, find, chain: [],
        stepPosition: new Vector3(), stepRotation: new Quaternion() });
    }
    if (!deferJoints) connectJoints(doll);
    const mapped = new Map([...doll.parts.values()].map(part => [part.bone, part]));
    let hitBone = hit.capsule.impulseBone ?? hit.capsule.bone;
    while (hitBone && !mapped.has(hitBone)) hitBone = hitBone.parent;
    const part = mapped.get(hitBone) ?? doll.parts.get(hit.capsule.part === "head" ? "Head" : "Spine1");
    const com = vector(part.body.worldCom());
    const point = hit.point.clone().sub(part.position).clampLength(0, .018).add(com);
    part.body.applyImpulseAtPoint(direction.clone().normalize().multiplyScalar(strength), point, true);
    active.add(doll);
    return doll;
  }

  function remove(doll) {
    seating.delete(doll);
    for (const { body, colliders } of doll.parts.values()) {
      for (const collider of colliders) movingParts.delete(collider.handle);
      world.removeRigidBody(body);
    }
    active.delete(doll);
  }

  function writePose(doll) {
    const { actor } = doll;
    if (doll.age === 0) return;
    const q = new Quaternion(), solved = new Quaternion(), p = new Vector3();
    const hips = doll.parts.get("Hips").body.translation();
    // Keep the gameplay root at the corpse for GI, sound and attached effects.
    actor.root.position.set(hips.x, actor.root.position.y, hips.z);
    actor.root.updateMatrixWorld(true);
    // Rigs may place hip joints before the spine. Only parent-before-child
    // ordering is required, including unmapped intermediary glTF bones.
    for (const { bone, body } of doll.parts.values()) {
      bone.position.copy(bone.parent.worldToLocal(p.copy(body.translation())));
      bone.quaternion.copy(bone.parent.getWorldQuaternion(q).invert().multiply(solved.copy(body.rotation())));
      bone.updateMatrixWorld(true);
    }
    const curl = MathUtils.smoothstep(doll.age, 0, .32) * fingerCurl;
    for (const { bone, axis, start } of actor.ragdollRig.fingers)
      bone.quaternion.copy(start).multiply(q.setFromAxisAngle(axis, curl));
    actor.refreshVolumes();
  }

  function* seatVisibleMesh(doll) {
    const { actor } = doll;
    const point = new Vector3(), vertices = [];
    let processed = 0;
    for (const mesh of actor.meshes) {
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
        const floor = houseActorGround.surfaceAt(point.x, point.z, actor.root.position.y);
        if (point.y < floor + .04) vertices.push(point.clone());
        // Sleeping bodies hold the sampled pose fixed. Spread this exact
        // art-mesh scan across callbacks instead of blocking a combat frame.
        if (++processed % 3072 === 0) yield;
      }
    }
    const depthAt = dz => vertices.reduce((depth, p) => Math.max(depth,
      houseActorGround.surfaceAt(p.x, p.z + dz, actor.root.position.y) - p.y), 0);
    const initialDepth = depthAt(0);
    if (initialDepth <= .014) return;
    // The skinned shell can extend beyond a rigid collider at a blended
    // joint. On a stair, prefer sliding off the lip to lifting the whole pose.
    let y = initialDepth - .009, z = 0;
    if ([...doll.contacts].some(contact => contact.startsWith("tread-"))) {
      for (let offset = .008; offset <= .064; offset += .008) {
        const lift = Math.max(0, depthAt(offset) - .009);
        if (lift ** 2 + offset ** 2 < y ** 2 + z ** 2) [y, z] = [lift, offset];
      }
    }
    if (Math.hypot(y, z) > .12) return;
    const correction = new Vector3(0, y, z);
    for (const { body } of doll.parts.values()) body.setTranslation(vector(body.translation()).add(correction), true);
    world.propagateModifiedBodyPositionsToColliders();
    doll.restAdjustment = correction.toArray();
    writePose(doll);
  }

  function advance(dt, onImpact, onSettle) {
    for (const [doll, job] of seating) {
      if (job.next().done) {
        seating.delete(doll);
        doll.settled = true;
        onSettle?.(doll.actor, vector(doll.parts.get("Hips").body.translation()));
      }
      break;
    }
    const doorMoving = Math.abs(readDoor() - doorAngle) > 1e-3;
    if (!active.size || (!doorMoving && ![...active].some(doll => !resting(doll)))) {
      accumulator = 0;
      return;
    }
    accumulator = Math.min(accumulator + dt, step * 6);
    while (accumulator + 1e-8 >= step) {
      accumulator -= step;
      syncDoor(false);
      const moving = [...active].filter(doll => !resting(doll));
      for (const doll of moving) {
        if (doll.age === 0) {
          // During gameplay the hit arrives after the frame's physics step.
          // Connect the captured bodies and clear overlap before their first step.
          if (deferJoints) connectJoints(doll);
          clearStaticOverlap(doll);
        }
        doll.age += step;
        for (const part of doll.parts.values()) {
          part.stepPosition.copy(part.body.translation());
          part.stepRotation.copy(part.body.rotation());
          if (part.constraint?.frameA) limitBall(part, doll.parts.get(part.parent));
        }
      }
      world.step(events);
      if (doorMoving) {
        for (const doll of active) {
          if (!resting(doll)) continue;
          const { x, y, z } = doll.parts.get("Hips").body.translation();
          // Only a body within reach of the ground-floor leaf can lose its seated pose.
          const hingeX = DOOR.x + DOOR.w / 2;
          if (y >= DOOR.y + 1.8 || x >= STAIRS.minX || (x - hingeX) ** 2 + (z - DOOR.z) ** 2 > 2.2 ** 2) continue;
          if ([...doll.parts.values()].every(part => part.body.isSleeping())) continue;
          doll.settled = false;
          seating.delete(doll);
          doll.quiet = 0;
          moving.push(doll);
        }
      }
      for (const doll of moving) {
        let projected = false;
        for (const part of doll.parts.values()) {
          if (part.constraint?.frameA) projected = projectBall(part, doll.parts.get(part.parent)) || projected;
        }
        if (projected) {
          world.propagateModifiedBodyPositionsToColliders();
          clearStaticOverlap(doll);
          // A stopped pose can retain forbidden motion in the solver buffers.
          // Discard only energy the body did not make use of in this step.
          if (doll.age > .45) {
            const motion = new Vector3(), orientation = new Quaternion();
            for (const { body, stepPosition, stepRotation } of doll.parts.values()) {
              const linear = Math.max(.04, stepPosition.distanceTo(body.translation()) / step * 1.12);
              const angular = Math.max(.25, stepRotation.angleTo(orientation.copy(body.rotation())) / step * 1.12);
              const linvel = motion.copy(body.linvel());
              if (linvel.lengthSq() > linear ** 2) body.setLinvel(linvel.setLength(linear), true);
              const angvel = motion.copy(body.angvel());
              if (angvel.lengthSq() > angular ** 2) body.setAngvel(angvel.setLength(angular), true);
            }
          }
        }
      }
      const forces = new Map();
      events.drainContactForceEvents(event => {
        const first = event.collider1(), second = event.collider2();
        const doll = movingParts.get(first) ?? movingParts.get(second);
        const surface = statics.get(first) ?? statics.get(second);
        if (!doll || resting(doll) || !surface || doll.age < .05) return;
        const strength = event.maxForceMagnitude();
        if (strength < 180 || strength <= (forces.get(doll)?.strength ?? 0) ||
            doll.soundedSurfaces?.has(surface.id)) return;
        const position = vector(world.getCollider(movingParts.has(first) ? first : second).translation());
        forces.set(doll, { surface, strength, position });
      });
      const motion = new Vector3();
      for (const doll of moving) {
        const force = forces.get(doll);
        // Resting manifolds keep reporting force under the body's weight.
        // Subsequent impacts need a larger impulse and some remaining motion.
        const impact = force && doll.age >= doll.thudAt && (!doll.impacted ||
          (force.strength >= 360 && [...doll.parts.values()].some(({ body }) =>
            motion.copy(body.linvel()).lengthSq() > .65 ** 2)));
        if (impact) {
          const { surface, strength, position } = force;
          const kind = surface.kind === "wall" || surface.kind === "tread" ? surface.kind : "floor";
          const type = doll.impacted ? "ragdoll-impact" : "infected-stumble";
          onImpact?.(doll.actor, type, position, clamp(strength / 1100, .22, 1), surface.surface, kind);
          (doll.soundedSurfaces ??= new Set()).add(surface.id);
          doll.thudAt = doll.age + .30;
          doll.impacted = true;
        }
        let speed = 0, spin = 0, observedSpeed = 0, observedSpin = 0;
        let mass = 0, translationEnergy = 0, rotationEnergy = 0;
        let supported = false, floorSupported = false, torsoSupported = false, treadSupported = false, braceNormal;
        const orientation = new Quaternion();
        for (const { body, colliders, name, mass: partMass, stepPosition, stepRotation } of doll.parts.values()) {
          speed = Math.max(speed, motion.copy(body.linvel()).lengthSq());
          const angular = motion.copy(body.angvel()).lengthSq();
          spin = Math.max(spin, angular);
          const poseSpeed = stepPosition.distanceToSquared(body.translation()) / step ** 2;
          const poseSpin = (stepRotation.angleTo(orientation.copy(body.rotation())) / step) ** 2;
          observedSpeed = Math.max(observedSpeed, poseSpeed);
          observedSpin = Math.max(observedSpin, poseSpin);
          mass += partMass;
          translationEnergy += poseSpeed * partMass;
          rotationEnergy += poseSpin * partMass;
          if (angular > 18 ** 2) body.setAngvel(motion.setLength(18), false);
          for (const collider of colliders) {
            world.contactPairsWith(collider, other => {
              const surface = statics.get(other.handle);
              if (!surface) return;
              world.contactPair(collider, other, manifold => {
                const supportDistance = Math.max(.013, collider.contactSkin() + other.contactSkin() + .003);
                for (let i = 0; i < manifold.numContacts(); i++) {
                  const distance = manifold.contactDist(i);
                  if (distance < supportDistance) {
                    doll.contacts.add(surface.id);
                    supported ||= surface.kind !== "wall";
                    floorSupported ||= surface.kind === "floor";
                    treadSupported ||= surface.kind === "tread";
                    torsoSupported ||= surface.kind !== "wall" && /^(?:Hips|Spine1?)$/.test(name);
                    if (!braceNormal && surface.kind === "wall") {
                      const contact = collider.contactCollider(other, supportDistance);
                      if (contact) braceNormal = contact.normal2;
                    }
                  }
                  if (-distance > doll.maxPenetration) {
                    doll.maxPenetration = -distance;
                    doll.peakContact = { body: name, surface: surface.id, seconds: doll.age };
                  }
                }
              });
            });
          }
        }
        const pelvis = doll.parts.get("Hips").body.translation();
        const hipClearance = pelvis.y - houseActorGround.surfaceAt(pelvis.x, pelvis.z, doll.actor.root.position.y);
        const chest = doll.parts.get("Spine1").body;
        const chestAt = chest.translation();
        const chestRise = chestAt.y - pelvis.y;
        const chestClearance = chestAt.y - houseActorGround.surfaceAt(chestAt.x, chestAt.z, doll.actor.root.position.y);
        const stairBrace = treadSupported && chestClearance > .52 && doll.age > 1.25;
        const hungUp = doll.age > 2.2 && floorSupported && hipClearance > .62 && chestRise > .12;
        const upright = hungUp || (hipClearance > .68 && chestRise > .23);
        const pushedIntoWall = braceNormal && motion.copy(braceNormal).dot(doll.fallHeading) < -.25;
        if (braceNormal && upright) doll.braceNormal = braceNormal;
        const caughtBrace = floorSupported && pushedIntoWall && !torsoSupported && hipClearance > .44;
        const standing = upright && (supported || braceNormal);
        if ((caughtBrace || standing || stairBrace) && doll.age > .50 &&
            Math.min(speed, observedSpeed) < .42 ** 2) {
          // Rapier can balance a limp skeleton on its heels against a wall.
          // Release that standing brace before allowing the body to sleep.
          const away = braceNormal ?? doll.braceNormal;
          const tip = stairBrace ? motion.set(0, 0, 1) :
            away ? motion.copy(away).setY(0).normalize() : motion.copy(doll.fallHeading).negate();
          if (tip.lengthSq() < 1e-5) tip.set(0, 0, 1).applyQuaternion(doll.actor.root.quaternion);
          if (hungUp || stairBrace) {
            // Release the boot brace when the torso stays suspended between
            // a wall and a fixture. The regular contact solver still owns
            // every subsequent collision and the final pose.
            for (const name of ["LeftLeg", "RightLeg"]) {
              for (const collider of doll.parts.get(name).colliders) collider.setFriction(.12);
            }
            doll.parts.get("Hips").body.applyImpulse(tip.clone().multiplyScalar(stairBrace ? 2.2 : 1.4), true);
          }
          chest.applyImpulse(tip.multiplyScalar(hungUp ? 2.7 : upright || stairBrace ? 1.8 : .92), true);
          doll.quiet = 0;
          continue;
        }
        // Multiple stair contacts can keep an unloaded limb rocking even when
        // the body has stopped travelling. Quench that residual oscillation.
        const residualMotion = doll.age > 2.35 && speed < .43 ** 2;
        const bodySupported = torsoSupported || (supported && hipClearance < .43 && chestClearance < .50);
        const draped = bodySupported && doll.age > .88 && speed < 1.15 ** 2 && spin < 5.5 ** 2;
        const settling = draped || (supported && doll.age > .92 && speed < .48 ** 2 && (spin < 1.65 ** 2 || residualMotion));
        for (const { body } of doll.parts.values()) {
          body.setLinearDamping(draped ? 42 : settling ? 19 : 1.08);
          body.setAngularDamping(draped ? 35 : settling && residualMotion ? 27 : settling ? 18 : 5.2);
        }
        // A small joint can jitter while the mass of the body is at rest.
        // Require both low mass-weighted motion and bounded individual motion.
        const lowPoseMotion = doll.age > 1.4 && translationEnergy < mass * .125 ** 2 &&
          rotationEnergy < mass * 1.15 ** 2 && observedSpeed < .32 ** 2 && observedSpin < 2.7 ** 2;
        const coasting = supported && !upright && !stairBrace && (lowPoseMotion ||
          (speed < (draped ? .23 : .12) ** 2 && spin < (residualMotion || draped ? 1.25 : .95) ** 2));
        doll.quiet = coasting ? doll.quiet + step : 0;
        if (doll.quiet < .15 || (!lowPoseMotion && (speed >= (draped ? .18 : .058) ** 2 ||
            spin >= (residualMotion || draped ? 1.0 : .68) ** 2))) continue;
        const sleepTolerance = Math.PI / 60;
        if ([...doll.parts.values()].some(part => {
          if (!part.constraint?.frameA) return false;
          const { angle, twist } = ballAngles(part, doll.parts.get(part.parent));
          return angle > part.swing + sleepTolerance || Math.abs(twist) > part.twist + sleepTolerance;
        })) continue;
        writePose(doll);
        for (const { body } of doll.parts.values()) body.sleep();
        seating.set(doll, seatVisibleMesh(doll));
      }
    }
    for (const doll of active) if (!resting(doll)) writePose(doll);
  }

  function reset() {
    for (const doll of active) remove(doll);
    accumulator = 0;
    syncDoor(true);
    events.clear();
  }

  return { world, statics, door, spawn, advance, reset, dispose() { reset(); events.free(); world.free(); } };
}
