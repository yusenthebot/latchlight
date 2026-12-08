import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as T from "three/webgpu";
import { adaptSensorGain, bodycamSmear, createBodycamOptics, createBreakerIris, filterBodycam } from "../src/postfx-bodycam.js";
import { accelerateCollisionMesh } from "../src/near-wall.js";
import { heroWoundUniforms, upgradeHeroMaterials } from "../src/character-shaders.js";
import { createHeroWoundSpots, createSoloBloodV2 } from "../src/solo-blood-v2.js";
import { traceHeroCapsule } from "../src/solo-hero-physics.js";

test("bodycam smear has a deadband and reacts to whip, sprint, and recoil", () => {
  const still = { yaw: 0, pitch: .0003, roll: 0, x: 0, y: 0, z: 0, kick: 0,
    sprint: false, ads: 1, aspect: 16 / 9, dt: 1 / 60, motion: 1 };
  assert.equal(bodycamSmear(still).length(), 0);
  const whip = bodycamSmear({ ...still, yaw: .12, ads: 0 });
  assert.ok(whip.x > .009 && whip.length() <= .010501);
  assert.ok(bodycamSmear({ ...still, yaw: .12 }).x < whip.x);
  assert.ok(bodycamSmear({ ...still, sprint: true, z: .052 }).z > .005);
  assert.ok(bodycamSmear({ ...still, kick: 1 }).y > 0);
  assert.equal(bodycamSmear({ ...still, yaw: 6.27, dt: 0 }).length(), 0);
  assert.ok(bodycamSmear({ ...still, yaw: 2 * Math.PI - .02 }).x < 0);
});

test("depth strength respects the actual rig ADS threshold and disables on pause", () => {
  const camera = new T.PerspectiveCamera();
  const original = function (pose) { assert.equal(this, rig); return pose.ads; };
  const shoot = function (pulse) { assert.equal(this, rig); return pulse; };
  const rig = { update: original, shoot };
  const optics = createBodycamOptics(rig, camera);
  for (const [ads, active, expected] of [[.15, true, 0], [.55, true, .51], [1, true, 1], [1, false, 0]]) {
    assert.equal(rig.update({ ads }), ads);
    optics.advance(1 / 60, 1, active);
    assert.ok(Math.abs(optics.focus.value - expected) < .01);
  }
  assert.equal(rig.shoot(.94), .94);
  assert.equal(optics.advance(1 / 60, 1, true), true);
  assert.equal(optics.advance(1 / 60, 1, true), false);
  optics.dispose();
  assert.equal(rig.update, original);
  assert.equal(rig.shoot, shoot);
});

test("the iris settles after a metered breaker ignition ramp within 0.90 s", () => {
  const start = 1.72, target = .79;
  let gain = start, measured = start;
  for (let frame = 0; frame < 54; frame++) {
    // The ballast takes 0.14 s to ignite and another 0.32 s to ramp up.
    // Poll every three frames and make the HDR result available a frame later.
    if (frame % 3 === 1) {
      const lit = T.MathUtils.smoothstep((frame - 1) / 60, .14, .46);
      measured = T.MathUtils.lerp(start, target, lit);
    }
    const next = adaptSensorGain(gain, measured, 1 / 60);
    assert.ok(next <= gain && next > target);
    assert.ok(gain - next < .12 * (start - target));
    if (frame === 27) assert.ok(next > target + .20 * (start - target));
    gain = next;
  }
  assert.ok((gain - target) / (start - target) <= .05);
  assert.ok(adaptSensorGain(target, start, .90) < start - .20);
  assert.equal(adaptSensorGain(gain, target, 0), gain);
});

test("breaker iris critically damps a sampled ramp and rejects post-ignition undershoot", () => {
  const iris=createBreakerIris(), dt=1/60, initial=1.735, steady=1.51;
  let gain=initial;
  const frames=[];
  for(let frame=0;frame<250;frame++){
    const seconds=frame*dt;
    if(frame===11) iris.start(gain);
    const meter=T.MathUtils.lerp(initial,steady,T.MathUtils.smoothstep(seconds,.235,.747))
      - .025*T.MathUtils.smoothstep(seconds,1.05,1.36)*(1-T.MathUtils.smoothstep(seconds,1.8,2.3));
    const next=iris.advance(gain,meter,dt);
    assert(next>=steady-1e-6 && next<=initial+1e-6);
    assert(Math.abs(next-gain)<.038);
    frames.push(next);
    gain=next;
  }
  const lastOutside=frames.findLastIndex(gain=>gain-steady>(initial-steady)*.05);
  assert((lastOutside+1)*dt<=.85);
  assert.equal(iris.advance(gain,gain+.04,dt),gain);
});

test("accelerated rigid receiver raycasts preserve exact faces and moving transforms", () => {
  const material=new T.MeshBasicMaterial({side:T.DoubleSide});
  const mesh=new T.Mesh(new T.SphereGeometry(.85,32,18),material);
  mesh.position.set(1.3,.2,-.4);
  mesh.scale.set(1.4,.8,1.06);
  mesh.rotation.y=.55;
  mesh.updateMatrixWorld();
  const ray=new T.Raycaster(new T.Vector3(1.17,.32,2),new T.Vector3(0,0,-1),0,5);
  const native=ray.intersectObject(mesh,false);
  assert(native.length>1);
  const indices=Array.from(mesh.geometry.index.array);
  accelerateCollisionMesh(mesh);
  ray.firstHitOnly=true;
  const [hit]=ray.intersectObject(mesh,false);
  assert.equal(hit.object,mesh);
  assert.equal(hit.faceIndex,native[0].faceIndex);
  assert(hit.point.distanceTo(native[0].point)<1e-8);
  assert.deepEqual(Array.from(mesh.geometry.index.array),indices);
});

function woundFixture(name, z, geometry = new T.PlaneGeometry(2, 2, 2, 2)) {
  const actor = { root: new T.Group(), meshes: [] };
  const vertices = geometry.attributes.position.count;
  geometry.setAttribute("skinIndex", new T.Uint16BufferAttribute(new Uint16Array(vertices * 4), 4));
  const weights = new Float32Array(vertices * 4);
  for (let i = 0; i < vertices; i++) weights[i * 4] = 1;
  geometry.setAttribute("skinWeight", new T.BufferAttribute(weights, 4));
  const mesh = new T.SkinnedMesh(geometry, new T.MeshStandardMaterial({ name }));
  const bone = new T.Bone();
  mesh.add(bone);
  mesh.position.z = z;
  actor.root.add(mesh);
  actor.meshes.push(mesh);
  actor.root.updateMatrixWorld(true);
  mesh.bind(new T.Skeleton([bone]));
  upgradeHeroMaterials(actor.root);
  return { actor, mesh, bone, spots: heroWoundUniforms(mesh) };
}

test("pose-inverse projection keeps lateral and descending head entries and exits in separate slots", () => {
  const { actor, mesh, bone, spots } = woundFixture("Hero_Skin", -.30);
  const wounds = createHeroWoundSpots();
  wounds.prepare(actor);
  mesh.raycast = () => assert.fail("wounds must not raycast the animated skin");
  actor.root.position.set(.7, 1.1, -.24);
  bone.position.set(-.18, .23, .12);
  bone.rotation.set(.24, -.35, .13);
  actor.root.updateMatrixWorld(true);
  const toWorld = rest => {
    mesh.applyBoneTransform(0, rest);
    return mesh.localToWorld(rest);
  };
  const center = toWorld(new T.Vector3());
  const capsule = { a: center, b: center, radius: .104, part: "head" };
  for (const direction of [new T.Vector3(1, 0, 0), new T.Vector3(0, -1, 1).normalize()]) {
    const ray = new T.Ray(center.clone().addScaledVector(direction, -.80), direction);
    const hit = traceHeroCapsule(ray, capsule, 2);
    assert.ok(hit.exitPoint && hit.point.distanceTo(hit.exitPoint) > .20);
    assert.ok(wounds.stamp(actor, hit.point, hit.normal, "head", false, bone));
    assert.ok(wounds.stamp(actor, hit.exitPoint, hit.exitNormal, "head", true, bone));
    const active = spots.normals.array.flatMap(({ w }, i) => w ? [i] : []);
    assert.deepEqual(active, [0, 1]);
    assert.equal(spots.normals.array[0].w, .94);
    assert.equal(spots.normals.array[1].w, .82);
    const [entry, exit] = active.map(i => {
      const { x, y, z } = spots.centers.array[i];
      return toWorld(new T.Vector3(x, y, z));
    });
    assert.ok(entry.distanceTo(hit.point) < 1e-8);
    assert.ok(exit.distanceTo(hit.exitPoint) < 1e-8);
    assert.ok(spots.normals.array[0].dot(spots.normals.array[1]) < 0);
    wounds.reset();
  }
});

test("oversized head hit capsules project onto opposite sides of the rest skin envelope", () => {
  const { actor, mesh, bone, spots } = woundFixture("Hero_Skin", -.2, new T.SphereGeometry(.10, 16, 12));
  bone.name = "Head";
  actor.head = bone;
  const wounds = createHeroWoundSpots();
  wounds.prepare(actor);
  const front = new T.Vector3(0, 0, 1), back = front.clone().negate();
  const center = mesh.getWorldPosition(new T.Vector3());
  assert.ok(wounds.stamp(actor, center.clone().addScaledVector(front, .17), front, "head", false, bone));
  assert.ok(wounds.stamp(actor, center.clone().addScaledVector(back, .17), back, "head", true, bone));
  assert.ok(Math.abs(spots.centers.array[0].z - .10) < .002);
  assert.ok(Math.abs(spots.centers.array[1].z + .10) < .002);
  assert.equal(spots.normals.array[0].w, .94);
  assert.equal(spots.normals.array[1].w, .82);
});

test("hit events accumulate up to four rest-space wounds per actor and Replay wipes every pool", () => {
  const scene = new T.Scene();
  const wall = new T.Mesh(new T.BoxGeometry(4, 4, .10));
  const floor = new T.Mesh(new T.BoxGeometry(4, .2, 4));
  wall.position.set(0, 1, -2.05);
  wall.userData.surface = "plaster";
  floor.position.set(0, -.10, -1);
  floor.userData.surface = "tile";
  wall.updateMatrixWorld(true);
  floor.updateMatrixWorld(true);
  const fx = createSoloBloodV2(scene, { colliders: [wall, floor] }, () => .5);
  const skin = woundFixture("Hero_Skin", 0);
  const cloth = woundFixture("Hero_Cloth_Collar", -1);
  const incoming = new T.Vector3(0, 0, -1);
  const hit = (target, x, zone) => fx.emit(new T.Vector3(x, .1, target.mesh.position.z), incoming, null,
    zone, false, null, { actor: target.actor });
  assert.equal(skin.spots.enabled.value, 0);
  hit(skin, -.6, "head");
  hit(skin, -.6, "head");
  assert.equal(skin.spots.normals.array[0].w, 1);
  skin.bone.position.x = .2;
  skin.actor.root.updateMatrixWorld(true);
  hit(skin, -.1, "limb");
  assert.ok(Math.abs(skin.spots.centers.array[1].x + .3) < 1e-5);
  for (const x of [.24, .49, .72]) hit(skin, x, "limb");
  hit(cloth, 0, "chest");
  assert.equal(skin.spots.normals.array.filter(spot => spot.w > 0).length, 4);
  assert.equal(cloth.spots.normals.array.filter(spot => spot.w > 0).length, 1);
  fx.emit(new T.Vector3(0, .1, -1), incoming, null, "torso", false, null,
    { exitPoint: new T.Vector3(0, .1, -1.22) });
  fx.update(.006, new T.Vector3(0, 0, .6));
  assert.ok(scene.children.find(object => object.name.endsWith("ballistic spray")).count > 0);
  const marks = scene.children.filter(object => object.name.endsWith(" · stain"));
  assert.equal(marks.length, 2);
  assert.ok(marks.every(mark => mark.visible && mark.count));
  fx.reset();
  for (const { spots } of [skin, cloth]) {
    assert.equal(spots.enabled.value, 0);
    assert.ok([...spots.centers.array, ...spots.normals.array].every(spot => spot.lengthSq() === 0));
  }
  assert.ok(scene.children.every(mesh => !mesh.visible && mesh.count === 0));
});

test("optics resamples existing bindings and keeps one native fragment texture slot free", async () => {
  // Reusing these nodes prevents an accidental new sampling dependency in the post pass.
  const names = new Set(Array.from(filterBodycam.toString().matchAll(/\b(\w+)\.sample\(/g), match => match[1]));
  assert.deepEqual(names, new Set(["color", "front", "depth"]));
  const capture = process.env.LATCHLIGHT_M3_GPU_REPORT;
  if (capture) {
    const { gpu, errors } = JSON.parse(await readFile(capture, "utf8"));
    assert.ok(gpu.pipelines > 0 && gpu.peak > 0 && gpu.peak <= 15);
    assert.deepEqual(gpu.errors, []);
    assert.deepEqual(errors, []);
  }
});
