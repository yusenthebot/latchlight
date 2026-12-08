import assert from "node:assert/strict";
import test from "node:test";
import { Color, DoubleSide, Mesh, MeshPhysicalMaterial, Quaternion, Texture, Vector3 } from "three/webgpu";
import {
  createEyeNodeMaterial, createHairNodeMaterial, createSkinNodeMaterial, upgradeClothMaterial, upgradeHeroMaterials,
} from "../src/character-shaders.js";
import { createRagdollWorld, initializeRagdollPhysics } from "../src/ragdoll-rapier.js";
import { houseActorGround } from "../src/solo-actor-ground.js";
import { createHeroActor, createHeroExpressions } from "../src/solo-hero-actor.js";
import { DOOR, FIRE_DOOR_ANGLES, FLOORS, FURNITURE, SPAWNS, STAIRS, WALLS } from "../src/solo-layout.js";
import { geometryGLTF } from "../tools/infected-rigs.mjs";

const dt = 1 / 60;
const [lowerRig, upperRig] = await Promise.all(SPAWNS.map(spec => geometryGLTF(spec.asset.slice(7))));
const wasm = initializeRagdollPhysics();
await wasm;

function stage(index, x, y, z, yaw) {
  const actor = createHeroActor(SPAWNS[index], index ? upperRig : lowerRig);
  actor.root.position.set(x, y, z);
  actor.root.rotation.y = yaw;
  for (let i = 0; i < 12; i++) actor.update(dt, { state: "idle_sway" });
  return actor;
}

function headHit(actor) {
  const capsule = actor.volumes.find(volume => volume.region === "Head");
  return { capsule, point: capsule.a.clone().lerp(capsule.b, .42) };
}

test("inline Rapier WASM initializes once and mirrors the architectural colliders and hinged door", t => {
  assert.equal(initializeRagdollPhysics(), wasm);
  const layout = { doorAngle: 0 };
  const physics = createRagdollWorld(layout);
  t.after(() => physics.dispose());
  const byId = new Map([...physics.statics.values()].map(spec => [spec.id, spec]));
  assert.equal(byId.size, WALLS.length + FLOORS.length + FURNITURE.length + STAIRS.steps + 1);
  for (const spec of [...WALLS, ...FLOORS, ...FURNITURE]) {
    const point = new Vector3().copy(byId.get(spec.id).collider.translation());
    assert.ok(point.distanceTo(spec) < 1e-6, spec.id);
  }
  for (let i = 1; i <= STAIRS.steps; i++) {
    const tread = byId.get("tread-" + i);
    assert.ok(Math.abs(tread.collider.translation().y * 2 - i * STAIRS.rise / STAIRS.steps) < 1e-6);
  }
  assert.equal(physics.door.isKinematic(), true);
  assert.ok(Math.abs(physics.door.translation().x - DOOR.x) < 1e-6);
  layout.doorAngle = FIRE_DOOR_ANGLES.open;
  physics.reset();
  assert.ok(physics.door.translation().z < DOOR.z - .6);
});

test("a fatal impulse keeps the animated bone pose and applies directional momentum only to the struck body", t => {
  const physics = createRagdollWorld();
  t.after(() => physics.dispose());
  const actor = stage(0, .94, 0, 2.1, Math.PI);
  actor.root.position.x += .018;
  actor.update(dt);
  const direction = new Vector3(1, 0, 0);
  actor.impulse(headHit(actor), direction, "hit_head");
  const handoff = actor.ragdollRig.current.map(pose => [pose.position.clone(), pose.rotation.clone()]);
  actor.die(physics, headHit(actor), direction, 29);
  const parts = [...actor.ragdoll.parts.values()];
  assert.equal(parts.length, 13);
  assert.equal(physics.world.impulseJoints.len(), 12);
  for (const [index, part] of parts.entries()) {
    assert.ok(handoff[index][0].distanceTo(part.body.translation()) < 3e-7, part.name);
    const bodyRotation = new Quaternion().copy(part.body.rotation());
    assert.ok(handoff[index][1].angleTo(bodyRotation.normalize()) < .001, part.name);
    if (part.constraint?.hinged) assert.equal(part.constraint.joint.limitsEnabled(), true);
  }
  assert.equal(parts.filter(part => part.constraint?.hinged).length, 4);
  const head = actor.ragdoll.parts.get("Head").body;
  const hips = actor.ragdoll.parts.get("Hips").body;
  assert.ok(hips.linvel().x > .7, "The torso carries velocity from the previous animated frame");
  assert.ok(head.linvel().x - hips.linvel().x > 4, "The bullet adds head momentum along its travel");
  physics.advance(dt / 2);
  assert.equal(actor.ragdoll.age, 0);
  physics.advance(dt / 2);
  assert.equal(actor.ragdoll.age, dt);
  const pose = parts.map(part => part.bone.getWorldPosition(new Vector3()));
  assert.ok(pose.every((point, i) => point.distanceTo(parts[i].body.translation()) < .0001));

  physics.reset();
  actor.reset();
  assert.equal(physics.world.bodies.len(), 1);
  assert.equal(physics.world.impulseJoints.len(), 0);
  assert.equal(physics.world.colliders.len(), physics.statics.size);
  assert.equal(actor.hp, 1);
  assert.equal(actor.ragdoll, null);
  assert.equal(actor.clip, "idle_sway");
  assert.deepEqual(actor.root.position.toArray(), [actor.spec.x, actor.spec.y, actor.spec.z]);
});

test("gameplay connects the captured ragdoll before its first physics step", t => {
  const physics = createRagdollWorld({}, { deferJoints: true });
  t.after(() => physics.dispose());
  const actor = stage(0, .94, 0, 2.1, Math.PI);
  actor.die(physics, headHit(actor), new Vector3(1, 0, 0), 29);
  assert.equal(actor.ragdoll.parts.size, 13);
  assert.equal(physics.world.impulseJoints.len(), 0);
  physics.advance(dt / 2);
  assert.equal(actor.ragdoll.age, 0);
  physics.advance(dt / 2);
  assert.equal(actor.ragdoll.age, dt);
  assert.equal(physics.world.impulseJoints.len(), 12);
});

for (const [name, pose, direction, floor] of [
  ["wall and corridor", [0, 1.31, 0, 2.1, Math.PI / 2], [.83, -.14, -.56], "tile-bottom"],
  ["stair flight", [1, 4.2, 2.08, -.90, Math.PI], [-.05, -.15, 1], "tread-"],
]) {
  test(`the 13-body ${name} collapse stays connected and sleeps within 2 cm of solids`, t => {
    const physics = createRagdollWorld();
    t.after(() => physics.dispose());
    const actor = stage(...pose);
    actor.die(physics, headHit(actor), new Vector3(...direction), 29);
    const { ragdoll } = actor;
    const events = [];
    let settled = 0, maxJointGap = 0, maxSpin = 0;
    for (let i = 0; i < 720 && !ragdoll.settled; i++) {
      physics.advance(dt, (_actor, type) => events.push(type), () => settled++);
      for (const part of ragdoll.parts.values()) {
        maxSpin = Math.max(maxSpin, new Vector3().copy(part.body.angvel()).length());
        if (!part.parent) continue;
        const parent = ragdoll.parts.get(part.parent).body;
        const anchor = part.constraint.anchor1.clone().applyQuaternion(new Quaternion().copy(parent.rotation()));
        maxJointGap = Math.max(maxJointGap, anchor.add(parent.translation()).distanceTo(part.body.translation()));
      }
    }
    assert.equal(settled, 1, `Body remained active after ${ragdoll.age.toFixed(2)} seconds`);
    const contacts = [...ragdoll.contacts];
    assert(contacts.some(contact => contact.startsWith(floor)), String(contacts));
    if (floor === "tread-") assert(contacts.filter(name => name.startsWith(floor)).length >= 3);
    else assert(contacts.includes("return-wall"), String(contacts));
    assert(ragdoll.maxPenetration < .02, String(ragdoll.maxPenetration));
    assert(maxJointGap < .02, String(maxJointGap));
    assert(maxSpin < 18.01, String(maxSpin));
    assert(events.includes("infected-stumble"), String(events));
    const { body: pelvis } = ragdoll.parts.get("Hips");
    const { x, y, z } = pelvis.translation();
    const clearance = y - houseActorGround.surfaceAt(x, z, actor.root.position.y);
    assert.ok(clearance > .04 && clearance < .63, String(clearance));
    let contactDepth = 0;
    const vertex = new Vector3();
    for (const mesh of actor.meshes) {
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld);
        const floorY = houseActorGround.surfaceAt(vertex.x, vertex.z, actor.root.position.y);
        contactDepth = Math.max(contactDepth, floorY - vertex.y);
      }
    }
    assert(contactDepth < .02, String(contactDepth));
    assert([...ragdoll.parts.values()].every(part => part.body.isSleeping()));
    const still = actor.head.getWorldPosition(new Vector3());
    physics.advance(.5);
    assert.equal(still.distanceTo(actor.head.getWorldPosition(new Vector3())), 0);
  });
}

for (const [name, pose, direction, doorAngle] of [
  ["subvisual flutter near the fire door", [0, 1.46, 0, -.62, 0], [.96, -.14, -.34],
    tick => FIRE_DOOR_ANGLES.open + (tick % 2 ? 1e-15 : -1e-15)],
  ["subvisual flutter during stair seating", [1, 4.2, 2.08, -.90, Math.PI], [-.05, -.15, 1],
    tick => FIRE_DOOR_ANGLES.open + (tick % 2 ? 1e-15 : -1e-15)],
  ["a distant ground-floor swing during stair seating", [1, 4.2, 2.08, -.90, Math.PI], [-.05, -.15, 1],
    tick => -.8 - .5 * Math.sin(tick / 28)],
]) {
  test(`${name} leaves ragdoll seating uninterrupted`, t => {
    const layout = { doorAngle: FIRE_DOOR_ANGLES.open };
    const physics = createRagdollWorld(layout);
    t.after(() => physics.dispose());
    const actor = stage(...pose);
    actor.die(physics, headHit(actor), new Vector3(...direction), 29);
    const { ragdoll } = actor;
    const hips = ragdoll.parts.get("Hips").body;
    const allAsleep = () => [...ragdoll.parts.values()].every(({ body }) => body.isSleeping());
    let tick = 0;
    while (tick++ < 480 && !allAsleep() && !ragdoll.settled) physics.advance(dt);
    assert(allAsleep() && !ragdoll.settled, "the visible mesh seating job is in progress");
    if (pose[0] === 0) {
      const { x, y, z } = hips.translation();
      assert(y < 1.8 && Math.hypot(x - (DOOR.x + DOOR.w / 2), z - DOOR.z) < 2.2,
        `the pelvis must seat near the door: (${x}, ${y}, ${z})`);
    }

    const quiet = ragdoll.quiet;
    // Match the audit failure, where a body woke while the seating job was still running.
    hips.wakeUp();
    for (let i = 0; i < 120 && !ragdoll.settled; i++) {
      layout.doorAngle = doorAngle(i);
      physics.advance(dt);
      assert.equal(ragdoll.quiet, quiet, "door motion canceled the seating job");
    }
    assert(ragdoll.settled && ragdoll.age < 10, `still active at ${ragdoll.age}s`);
    assert(ragdoll.maxPenetration < .02, JSON.stringify(ragdoll.peakContact));
  });
}

for (const index of [0, 1]) {
  for (const stair of [false, true]) {
    test(`Hero ${index + 1} settles within joint limits in the ${stair ? "stairs" : "corridor"}`, t => {
      const physics = createRagdollWorld();
      t.after(() => physics.dispose());
      const actor = stage(index, ...(stair ? [4.2, 2.08, -.90, Math.PI] : [1.46, 0, .75, 0]));
      const direction = new Vector3(...(stair ? [-.05, -.15, 1] : [.96, -.14, -.34])).normalize();
      const hit = headHit(actor);
      actor.impulse(hit, direction, "hit_head", .50);
      actor.die(physics, hit, direction, 29);
      const { ragdoll } = actor;
      const limited = [...ragdoll.parts.values()].filter(part => part.constraint?.frameA);
      assert.equal(limited.length, 8);
      let maxOverrun = 0;
      const measure = () => limited.map(part => {
        const { frameA, frameB } = part.constraint;
        const parent = ragdoll.parts.get(part.parent);
        const frame = new Quaternion().copy(parent.body.rotation()).multiply(frameA).invert()
          .multiply(new Quaternion().copy(part.body.rotation()).multiply(frameB));
        const swing = 2 * Math.atan2(Math.hypot(frame.y, frame.z), Math.hypot(frame.x, frame.w));
        const twist = 2 * Math.atan2(Math.abs(frame.x), Math.abs(frame.w));
        return { name: part.name, swing, twist, limit: part.swing,
          overrun: Math.max(swing - part.swing, twist - part.twist) };
      });
      for (let i = 0; i < 1080 && !ragdoll.settled; i++) {
        physics.advance(dt);
        maxOverrun = Math.max(maxOverrun, ...measure().map(joint => joint.overrun));
      }
      const joints = measure();
      assert(ragdoll.settled, `Active at ${ragdoll.age}s: ${JSON.stringify(joints)}`);
      assert(joints.every(joint => joint.overrun < .002), JSON.stringify(joints));
      assert(maxOverrun <= Math.PI / 60, `Peak overrun ${maxOverrun} rad`);
      assert(ragdoll.maxPenetration < .02, JSON.stringify(ragdoll.peakContact));
      assert([...ragdoll.parts.values()].every(({ body }) => body.isSleeping()));
    });
  }
}

const facs = ("blink_L blink_R eyeWide_L eyeWide_R browDown_L browDown_R browInnerUp noseSneer_L noseSneer_R " +
  "cheekSquint_L cheekSquint_R jawOpen mouthSnarl mouthOpenFrown painWince headTwitchOffset").split(" ");
function face(names = facs) {
  const morphTargetDictionary = Object.fromEntries(names.map((name, index) => [name, index]));
  const morphTargetInfluences = names.map(() => 0);
  return { morphTargetDictionary, morphTargetInfluences };
}

test("FACS writes layered expressions and handles incomplete or missing dictionaries", () => {
  const faceMesh = face(), brows = face(["browDown_L"]);
  const expression = createHeroExpressions([{}, faceMesh, brows], 7);
  const values = () => Object.fromEntries(facs.map((name, i) => [name, faceMesh.morphTargetInfluences[i]]));
  let low = 1, high = 0;
  const blinks = [];
  for (let i = 0; i < 830; i++) {
    const previous = values().blink_L;
    expression.update(dt);
    const { jawOpen, blink_L } = values();
    low = Math.min(low, jawOpen);
    high = Math.max(high, jawOpen);
    if (blink_L > .4 && previous <= .4) blinks.push(i * dt);
  }
  assert(low >= .08 && low < .081 && high <= .26 && high > .259);
  assert(blinks.length >= 3);
  for (const [i, blink] of blinks.entries()) {
    const gap = blink - (blinks[i - 1] ?? 0);
    assert.ok(gap >= 2.35 && gap <= 4.88, String(gap));
  }
  for (let i = 0; i < 340; i++) {
    expression.update(dt, { alert: true, wide: true });
    assert.equal(values().blink_L, 0);
  }
  assert.ok(values().eyeWide_L > .7);
  assert.equal(brows.morphTargetInfluences[0], values().browDown_L);
  for (let i = 0; i < 12; i++) expression.update(dt, { alert: true, lunge: true });
  for (let i = 0; i < 5; i++) {
    expression.update(dt, { alert: true, lunge: true });
    const { jawOpen, mouthSnarl, noseSneer_L, browDown_L } = values();
    assert(jawOpen >= .75 && jawOpen <= .92);
    assert(mouthSnarl > .84 && noseSneer_L > .70 && browDown_L > .89);
  }
  expression.hit();
  assert.equal(values().painWince, .95);
  assert.equal(values().blink_L, .85);
  for (let i = 0; i < 21; i++) expression.update(dt);
  assert.equal(values().painWince, 0);
  expression.die();
  for (let i = 0; i < 300; i++) expression.update(dt, { alert: true, lunge: true });
  assert.deepEqual(faceMesh.morphTargetInfluences, [.45, .45, 0, 0, 0, 0, 0, 0, 0, 0, 0, .35, 0, .5, 0, .4]);
  expression.reset();
  assert.equal(values().painWince, 0);
  assert.equal(values().blink_L, 0);
  assert.doesNotThrow(() => createHeroExpressions([{}]).hit());
});

test("character nodes retain baked textures and add material effects and room fill without sampling extra maps", () => {
  const base = new MeshPhysicalMaterial({
    name: "Hero_Skin", roughness: .72, map: new Texture(), normalMap: new Texture(), roughnessMap: new Texture(),
  });
  const skin = createSkinNodeMaterial(base);
  assert(skin.isMeshPhysicalNodeMaterial);
  assert.equal(skin.roughness, base.roughness);
  assert.equal(skin.clearcoat, .28);
  assert.equal(skin.clearcoatRoughness, .22);
  assert.equal(createEyeNodeMaterial(base).clearcoatRoughness, .04);
  assert.equal(upgradeClothMaterial(base).sheen, .25);
  const hair = createHairNodeMaterial(base);
  assert.equal(hair.alphaHash, false);
  assert.equal(hair.alphaTest, .47);
  assert.equal(hair.side, DoubleSide);
  assert(hair.depthWrite);
  assert.equal(createHairNodeMaterial(new MeshPhysicalMaterial({ alphaTest: .49 })).alphaTest, .49);
  assert(!hair.transparent && hair.anisotropyNode && hair.colorNode);
  for (const material of [skin, hair, createEyeNodeMaterial(base), upgradeClothMaterial(base)]) {
    const textures = Object.values(material).filter(value => value?.isTexture);
    assert.deepEqual(new Set(textures), new Set([base.map, base.normalMap, base.roughnessMap]));
  }

  const mesh = new Mesh(undefined, base);
  mesh.isSkinnedMesh = true;
  mesh.receiveShadow = true;
  let color = new Color(1, .5, .1);
  const lighting = upgradeHeroMaterials(mesh, { levelGI: { sampleRoomIrradiance: () => ({ color, intensity: 1 }) } });
  lighting.update(new Vector3(), 0);
  assert(mesh.material.contextNode.getFlowContextData().getGI().isNode);
  assert.notEqual(mesh.material, base);
  assert.equal(mesh.receiveShadow, false);
  color = new Color(.24, .29, .5);
  assert.doesNotThrow(() => lighting.update(new Vector3(), dt));

  const cap = new Mesh(undefined, new MeshPhysicalMaterial({
    name: "Hero_Hair_Cap", color: 0x39302b, roughness: .68,
    alphaTest: .48, alphaHash: true, transparent: true, depthWrite: false,
  }));
  cap.isSkinnedMesh = true;
  upgradeHeroMaterials(cap);
  assert(cap.material.isMeshPhysicalNodeMaterial && cap.material.contextNode);
  assert.equal(cap.material.alphaTest, 0);
  assert(!cap.material.alphaHash && !cap.material.transparent && cap.material.depthWrite);
  assert.equal(cap.material.color.getHex(), 0x39302b);
  assert.equal(cap.material.roughness, .68);
});
