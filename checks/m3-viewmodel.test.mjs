import assert from "node:assert/strict";
import test from "node:test";
import {
  Bone, CylinderGeometry, Group, HemisphereLight, PerspectiveCamera, Quaternion, Ray, Scene,
  Texture, TextureSource, Vector3,
} from "three/webgpu";
import { closeSleeveRims, createRoomFill, createSupportArm, radioShoulderLimit } from "../src/first-person-rig.js";
import { sampleRoomIrradiance } from "../src/level-gi.js";
import { sightZero, zeroedBore } from "../src/rifle-sockets.js";
import { alignSight, finishMap, immutableShot, projectBore } from "../src/viewmodel.js";
import { createWeaponInteractions } from "../src/weapon-interactions.js";

test("foreground fill tracks the level probe's position, color and energy with damping", () => {
  const sky = new HemisphereLight(), scene = new Scene(), points = [];
  const player = { x: 1, y: 0, z: 2 };
  let power = 0;
  const fill = createRoomFill({
    sampleRoomIrradiance(position) {
      points.push({ ...position });
      return sampleRoomIrradiance(position, power);
    },
  }, sky, scene);
  fill.update(player, 0, .1);
  const off = sampleRoomIrradiance(player);
  assert.ok(sky.color.equals(off.color));
  assert.ok(sky.groundColor.equals(off.groundColor));
  const before = sky.intensity, reflectionsBefore = scene.environmentIntensity;
  player.x = -2;
  power = 1;
  fill.update(player, 1 / 60, .1);
  const on = sampleRoomIrradiance(player, 1);
  assert.deepEqual(points, [{ x: 1, y: 0, z: 2 }, player]);
  assert.ok(sky.intensity > before && sky.intensity < .035 + 1.2 * on.intensity);
  assert.ok(scene.environmentIntensity > reflectionsBefore);
  for (let i = 0; i < 120; i++) fill.update(player, 1 / 60, .1);
  assert.ok(sky.color.toArray().every((value, i) => Math.abs(value - on.color.toArray()[i]) < 1e-6));
  fill.reset();
  power = 0;
  fill.update(player, 0, .1);
  assert.ok(sky.color.equals(sampleRoomIrradiance(player).color));
});

test("processed GLTF texture preserves sampling and leaves the shared source image intact", t => {
  const source = new Texture({ width: 16, height: 8 });
  source.flipY = false;
  source.channel = 1;
  source.repeat.set(2, 3);
  const ctx = {};
  const canvas = { getContext: () => ctx };
  t.mock.method(console, "warn", () => {});
  const original = globalThis.document;
  globalThis.document = { createElement: () => canvas };
  try {
    const map = finishMap(source, (context, image) => {
      assert.equal(context, ctx);
      assert.equal(image, source.image);
    });
    assert.ok(map.source instanceof TextureSource);
    assert.notEqual(map.source, source.source);
    assert.equal(map.image, canvas);
    assert.deepEqual([canvas.width, canvas.height], [16, 8]);
    assert.deepEqual(source.image, { width: 16, height: 8 });
    assert.equal(map.channel, 1);
    assert.equal(map.flipY, false);
    assert.ok(map.repeat.equals(source.repeat));
    assert.equal(console.warn.mock.callCount(), 0);
  } finally {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  }
});

test("ADS centers both landmarks without changing the captured bore's sight zero", () => {
  const camera = new PerspectiveCamera(71, 16 / 9, .01, 10);
  camera.position.set(.7, 1.58, -.6);
  camera.rotation.set(.12, -.38, .06, "YXZ");
  camera.updateMatrixWorld();
  const carrier = new Group();
  carrier.position.set(.11,-.10,-.05);
  const muzzle = new Vector3(.12, -.16, -.61);
  const rear = new Vector3(.12, -.12, -.19), front = new Vector3(.13, -.11, -.54);
  const center = new Vector3(0,0,-1), bore = zeroedBore(muzzle, rear, front);
  const zero = front.clone().addScaledVector(front.clone().sub(rear).normalize(), sightZero);
  carrier.updateMatrixWorld();
  const inverse = carrier.matrixWorld.clone().invert();
  const rearLocal = rear.clone().applyMatrix4(inverse), frontLocal = front.clone().applyMatrix4(inverse);
  const muzzleLocal = muzzle.clone().applyMatrix4(inverse), zeroLocal = zero.clone().applyMatrix4(inverse);
  alignSight(carrier, rear, front, center, 1, new Quaternion(), new Vector3());
  carrier.updateMatrixWorld();
  const rigWorld = camera.matrixWorld.clone().multiply(carrier.matrixWorld);
  for (const sight of [rearLocal, frontLocal]) {
    sight.applyMatrix4(rigWorld).project(camera);
    assert.ok(Math.hypot(sight.x, sight.y) < 1e-9);
  }
  const tip = new Vector3(), direction = new Vector3();
  projectBore(muzzleLocal, bore, rigWorld, tip, direction);
  const shot = immutableShot(1, tip, direction, tip.clone(), .42);
  assert.ok(new Ray(shot.muzzle, shot.bore).distanceToPoint(zeroLocal.applyMatrix4(rigWorld)) < 1e-8);
  assert.ok(Object.isFrozen(shot.bore));
});

test("each environmental interaction reaches contact exactly once and returns to grip", () => {
  for (const [kind, duration, contact] of [["breaker", .55, .17], ["door", .42, .13]]) {
    const actions = createWeaponInteractions();
    const target = new Vector3(1, 2, 3);
    let commits = 0;
    assert.ok(actions.trigger(kind, target, () => commits++));
    const reach = actions.advance(contact / 2);
    assert.equal(reach.kind, kind);
    assert.equal(reach.point, target);
    assert.ok(reach.weight > 0 && reach.weight < 1);
    assert.equal(commits, 0);
    assert.equal(actions.advance(contact / 2).weight, 1);
    assert.equal(commits, 1);
    assert.equal(actions.advance(duration - contact + .001), null);
    assert.equal(actions.active, null);
    assert.equal(commits, 1);
  }
});

test("radio tuning waits for IK contact and keeps its grasp until released", () => {
  const actions = createWeaponInteractions();
  let contacts = 0;
  actions.trigger("radio", new Vector3(), () => contacts++);
  actions.advance(.17);
  actions.confirmRadioContact();
  assert.equal(contacts, 0);
  actions.advance(.03);
  assert.equal(contacts, 0);
  actions.confirmRadioContact();
  assert.equal(contacts, 1);
  assert.equal(actions.advance(1.3).weight, 1);
  actions.confirmRadioContact();
  assert.equal(contacts, 1);
  assert.equal(actions.advance(0, true), null);
});

test("combat releases the support arm immediately and Replay drops queued changes", () => {
  const actions = createWeaponInteractions();
  let committed = 0;
  const target = new Vector3();
  actions.trigger("door", target, () => committed++);
  actions.advance(.05);
  assert.equal(actions.advance(0, true), null);
  assert.equal(committed, 1);
  actions.trigger("radio", target, () => committed++);
  actions.cancel(true);
  assert.equal(committed, 1);
  actions.trigger("breaker", target, () => committed++);
  actions.reset();
  assert.equal(actions.advance(1), null);
  assert.equal(committed, 1);
});

test("support-arm IK keeps the wrist within anatomical reach and restores the animated grip", () => {
  const root = new Group();
  const bone = (name, parent, x, y, z) => {
    const node = new Bone();
    node.name = name;
    node.position.set(x, y, z);
    parent.add(node);
    return node;
  };
  const shoulder = bone("UpArm_L", root, -.11, -.14, -.1);
  const elbow = bone("Forearm_L", shoulder, -.045, -.07, -.15);
  const wrist = bone("Hand_L", root, -.1, -.23, -.33);
  const right = bone("Hand_R", root, .2, -.23, -.38);
  const camera = new PerspectiveCamera();
  const arm = createSupportArm(root);
  const grip = wrist.position.clone(), shoulderStart = shoulder.position.clone(), muzzleHand = right.position.clone();
  const reach = shoulder.position.distanceTo(elbow.getWorldPosition(new Vector3())) +
    elbow.getWorldPosition(new Vector3()).distanceTo(grip);
  arm.pose({ kind: "door", point: new Vector3(-.15,-.1,-1.20), weight: 1, stroke: .2 }, camera);
  assert.ok(wrist.position.distanceTo(shoulder.getWorldPosition(new Vector3())) <= reach);
  assert.ok(wrist.position.z < grip.z);
  assert.ok(right.position.equals(muzzleHand));
  arm.restore();
  assert.ok(wrist.position.equals(grip));
  assert.ok(shoulder.position.equals(shoulderStart));
  assert.ok(shoulder.quaternion.equals(new Quaternion()));
  assert.ok(elbow.quaternion.equals(new Quaternion()));
  arm.pose({ kind: "radio", point: new Vector3(.10,-.23,-.89), weight: 1, stroke: .8 }, camera);
  const shoulderTravel = shoulder.getWorldPosition(new Vector3()).distanceTo(shoulderStart);
  assert.ok(shoulderTravel <= radioShoulderLimit + 1e-9);
  assert.ok(shoulder.getWorldPosition(new Vector3()).z >= shoulderStart.z - .055);
  assert.ok(elbow.position.distanceTo(new Vector3(-.045,-.07,-.15).multiplyScalar(1.15)) < 1e-9);
  arm.restore();
  assert.ok(shoulder.position.equals(shoulderStart));
  assert.ok(elbow.position.equals(new Vector3(-.045,-.07,-.15)));
});

test("open sleeve rims are permanently capped using the original vertices", () => {
  const geometry=new CylinderGeometry(.1,.1,.3,8,1,true);
  const original=geometry.index.count, vertexCount=geometry.attributes.position.count;
  closeSleeveRims(geometry);
  assert.equal(geometry.index.count,original+36);
  assert.equal(geometry.attributes.position.count,vertexCount);
  closeSleeveRims(geometry);
  assert.equal(geometry.index.count,original+36);
});

test("the proximal sleeve extension reaches behind the shoulder without extending the cuff", () => {
  const geometry=new CylinderGeometry(.1,.1,.3,8,1,true).rotateX(Math.PI/2);
  const original=geometry.attributes.position.count;
  closeSleeveRims(geometry,{ extension: .30, width: 1.5 });
  assert.equal(geometry.attributes.position.count,original+8);
  assert.ok(Math.abs(geometry.boundingBox.min.z+.45)<1e-6);
  assert.ok(Math.abs(geometry.boundingBox.max.z-.15)<1e-6);
  assert.ok(Math.abs(geometry.boundingBox.max.x-.15)<1e-6);
});
