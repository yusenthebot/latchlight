import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three/webgpu";
import { makeInfected } from "../src/infected.js";
import { createResidentDamageArt } from "../src/resident-damage-art.js";
import { createResidentInjuries, woundResident } from "../src/resident-injuries.js";
import { createResidentRegionLookup, createResidentTrace } from "../src/resident-shot-surface.js";
import { houseActorGround } from "../src/solo-actor-ground.js";
import { fireDoorAmbush } from "../src/solo-alert.js";
import { advanceResidentLunge, lungePose, startResidentLunge } from "../src/resident-lunge.js";
import { geometryGLTF } from "../tools/infected-rigs.mjs";

const heroData = await geometryGLTF("infected/custodian_hero.glb");

function heroAsset(variant = 0) {
  return {
    isCustodianHero: true,
    custodianVariant: variant,
    outfit: null,
    goggles: null,
    helmet: null,
    wardrobe: null,
    yardWardrobe: null,
    model: heroData.scene,
    clips: heroData.animations,
    index: 0,
  };
}

test("custodian_hero.glb ships unified meshes, 5 clips, facial rigs, and commercial tri budget", () => {
  const names = new Set();
  let totalTris = 0;
  heroData.scene.traverse((o) => {
    if (o.isSkinnedMesh) {
      names.add(o.name);
      const idx = o.geometry.index;
      totalTris += idx ? idx.count / 3 : o.geometry.attributes.position.count / 3;
    }
  });
  for (const required of [
    "Custodian_Head",
    "Custodian_Hair",
    "Custodian_Coverall",
    "Custodian_Lanyard",
    "Custodian_Hands",
    "Custodian_Boots",
  ]) {
    assert.ok(heroData.scene.getObjectByName(required), "missing unified node: " + required);
  }
  assert.equal(heroData.scene.getObjectByName("zombie_02"), undefined, "legacy zombie_02 mesh must not exist");
  assert.equal(heroData.scene.getObjectByName("DoorPorterFace"), undefined, "legacy detached face mesh must not exist");
  assert.ok(totalTris >= 14000 && totalTris <= 24000, "unexpected tri count: " + totalTris);

  const clipNames = heroData.animations.map((c) => c.name).sort();
  assert.deepEqual(clipNames, ["attack", "death", "idle", "run", "walk"]);

  for (const boneName of ["PorterJaw", "PorterLeftLid", "PorterRightLid", "PorterLeftEye", "PorterRightEye"]) {
    const bone = heroData.scene.getObjectByName(boneName);
    assert.ok(bone, "missing facial bone: " + boneName);
  }
  const leftEye = heroData.scene.getObjectByName("PorterLeftEye");
  assert.ok(Array.isArray(leftEye.userData.gazeYawAxis), "missing gazeYawAxis userData");
  assert.ok(Array.isArray(leftEye.userData.gazePitchAxis), "missing gazePitchAxis userData");
});

test("both grounded custodian variants toggle lanyard/props cleanly and support eyes-first tracking", () => {
  const porter = makeInfected(heroAsset(0), 4, null, false, null, false, houseActorGround, true, true);
  const corridor = makeInfected(heroAsset(1), 1, null, false, null, false, houseActorGround, true, false);

  assert.equal(porter.root.getObjectByName("Custodian_Lanyard").visible, true);
  assert.equal(corridor.root.getObjectByName("Custodian_Lanyard").visible, false);
  assert.equal(porter.root.getObjectByName("Maintenance hard hat"), undefined);
  assert.equal(corridor.root.getObjectByName("Grinder goggles"), undefined);

  // Corridor custodian (not at fire door) snaps eyes before head & shoulders on gaze acquisition.
  const dt = 1 / 60;
  const eye = corridor.root.getObjectByName("PorterLeftEye");
  const head = corridor.volumes[0].bone;
  const spine = corridor.volumes.find((v) => v.part === "torso").bone;
  corridor.update(dt, { speed: 0, poseTime: 0.5, clipTime: 0.3, gaze: 0 });
  const baseEye = eye.quaternion.clone();
  const baseHead = head.quaternion.clone();
  const baseSpine = spine.quaternion.clone();

  corridor.update(dt, { speed: 0, poseTime: 0.5 + dt, clipTime: 0.3, gaze: 0.85 });
  const dEye = eye.quaternion.angleTo(baseEye);
  const dHead = head.quaternion.angleTo(baseHead);
  const dSpine = spine.quaternion.angleTo(baseSpine);
  assert.ok(dEye > 0.04, "corridor custodian eyes should snap first: " + dEye);
  assert.ok(dEye > dHead * 1.4 && dHead > dSpine * 2, `eyes(${dEye}) -> head(${dHead}) -> spine(${dSpine})`);

  // Fire-door porter tracks real target through door ambush and lunge cleanly.
  const lunge = startResidentLunge(0, null, true);
  for (let k = 0; k < 25; k++) {
    advanceResidentLunge(lunge, dt);
    const beat = fireDoorAmbush(0.8 + k * dt, 0.35 + k * dt, porter.root.position, lunge);
    beat.target = new T.Vector3(0.4, 1.58, 1.4);
    beat.strikeTarget = beat.target;
    porter.update(dt, {
      speed: 1.1,
      attacking: true,
      attackLength: lunge.duration,
      attackRemaining: (1 - lunge.phase) * lunge.duration,
      poseTime: 1 + k * dt,
      doorAmbush: beat,
      residentLunge: { ...lungePose(lunge.phase), forward: 1, arm: 0 },
    });
  }
  assert.ok(porter.volumes.length >= 10);
});

test("custodian hero responds to damage art and hides Custodian_Hair on fatal headshots", () => {
  const scene = new T.Scene();
  const actor = makeInfected(heroAsset(0), 2, null, false, null, false, houseActorGround, true, false);
  scene.add(actor.root);
  actor.update(1 / 60, { speed: 0, poseTime: 0.2, down: false });
  const skin = [];
  actor.root.traverse((n) => {
    if (n.isSkinnedMesh) skin.push(n);
  });
  const art = createResidentDamageArt(actor, actor.root, scene, houseActorGround, null, skin);
  const where = createResidentRegionLookup(actor);
  const trace = createResidentTrace();
  const injuries = createResidentInjuries();

  const headVol = actor.volumes.find((v) => v.part === "head");
  const ray = new T.Ray(headVol.pos.clone().add(new T.Vector3(0, 0.06, 0.35)), new T.Vector3(0, 0, -1));
  const hit = trace(skin, ray, 0.8);
  assert.ok(hit, "headshot ray must hit Custodian_Head");
  const vol = where(hit);
  assert.equal(vol.part, "head");
  const injury = woundResident(injuries, vol);
  art.strike(vol, injury, hit, hit.point, ray.direction);

  assert.equal(art.stats.headBroken, true);
  assert.equal(actor.root.getObjectByName("Custodian_Hair").visible, false);
  art.reset();
  assert.equal(actor.root.getObjectByName("Custodian_Hair").visible, true);
});
