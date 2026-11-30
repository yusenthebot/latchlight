import assert from "node:assert/strict";
import test from "node:test";
import { Box3, Raycaster, Vector3 } from "three";
import { makeInfected } from "../src/infected.js";
import { goggleMaterial } from "../src/goggle-contact.js";
import { infectedState } from "../src/infected-state.js";
import { Campaign } from "../tools/campaign.mjs";
import { advanceInfectedPose, intersectInfected } from "../tools/infected-contact.mjs";
import { infectionRigs } from "../tools/infected-rigs.mjs";

function model(actor) {
  const rig = makeInfected(infectionRigs[actor.kind], actor.id);
  rig.update(0, infectedState(actor, .2));
  const box = new Box3().setFromObject(rig.root.getObjectByName("Grinder goggles"));
  const body = [], gear = [];
  rig.root.traverse(mesh => {
    if (mesh.isMesh) (mesh.userData.goggle ? gear : body).push(mesh);
  });
  return {box, body, gear};
}

function scan(actor, atEye, visit) {
  const {box, body, gear} = model(actor), cast = new Raycaster();
  for (let i = .5; i < 30; i++)
    for (let j = .5; j < 12; j++) {
      const x = box.min.x + (box.max.x-box.min.x)*i/30;
      const y = box.min.y + (box.max.y-box.min.y)*j/12;
      const origin = new Vector3(x, atEye ? 1.6 : y, 1.3);
      cast.set(origin, new Vector3(x,y,box.getCenter(new Vector3()).z).sub(origin).normalize());
      const visible = cast.intersectObjects(gear, false)[0];
      if (!visible) continue;
      const flesh = cast.intersectObjects(body, false)[0];
      if (flesh && flesh.distance < visible.distance) continue;
      visit(cast.ray, visible, flesh, goggleMaterial(visible.object, visible.faceIndex));
    }
}

test("host recovers all 69 native eyewear contacts, including three rays that miss the body", () => {
  const actor = {id:1,kind:1,x:0,z:0,yaw:0,hp:3,speed:0,attack:0,spawnedAt:0};
  advanceInfectedPose(actor, 0, .2);
  const counts = {front:0, only:0, glass:0};
  let lensRay, lensContact;
  scan(actor, false, (ray, visible, flesh, material) => {
    const hit = intersectInfected(actor, ray, 2, .2);
    assert.equal(hit.gear.material, material);
    assert.equal(hit.gear.infectedId, actor.id);
    assert(Math.abs(hit.distance - visible.distance) < .00001);
    assert(new Vector3().fromArray(hit.gear.point).distanceTo(visible.point) < .00001);
    const local = visible.object.worldToLocal(visible.point.clone());
    assert(local.distanceTo(new Vector3().fromArray(hit.gear.local)) < .001);
    assert(new Vector3().fromArray(hit.gear.normal).dot(ray.direction) <= 0);
    if (flesh) assert(Math.abs(hit.bodyDistance-flesh.distance) < .00001);
    else {assert.equal(hit.region,null); counts.only++;}
    assert.equal(intersectInfected(actor, ray, hit.distance-.00001, .2), null);
    counts.front++;
    if (material === "glass") {
      counts.glass++;
      lensRay = ray.clone();
      lensContact = hit.gear;
    }
  });
  assert.deepEqual(counts, {front:69, only:3, glass:19});
  actor.x = 3;
  actor.yaw = Math.PI/3;
  advanceInfectedPose(actor,1/30,.2+1/30);
  assert.equal(intersectInfected(actor,lensRay,2),null);
  const past = intersectInfected(actor,lensRay,2,.2);
  assert.deepEqual(past.gear,lensContact);
});

test("a graze preserves health; a filter hit breaks that lens once and records the real body hit", () => {
  const game = new Campaign(), player = game.add();
  game.add();
  const actor = game.enemies[1];
  Object.assign(actor, {x:0,z:0,yaw:0,hp:5});
  game.enemies = [actor];
  game.now = .2;
  advanceInfectedPose(actor, 0, game.now);
  let frame, glass;
  scan(actor, true, (ray, visible, flesh, material) => {
    if (!flesh && material === "metal") frame ??= ray.clone();
    if (flesh && material === "glass") glass ??= ray.clone();
  });
  assert(frame && glass);
  function fire(ray) {
    Object.assign(player, {x:ray.origin.x, z:ray.origin.z,
      yaw:Math.atan2(-ray.direction.x,-ray.direction.z), pitch:Math.asin(ray.direction.y)});
    game.command(player,{kind:"shot",seq:player.seq+1,life:player.life});
    const event = game.events.at(-1);
    assert.equal(event.kind,"shot");
    game.now += .5;
    return event;
  }
  const graze = fire(frame);
  assert.equal(graze.gear.material, "metal");
  assert.equal(graze.surface, "metal");
  assert.equal(graze.movingFixture, true);
  assert.equal(graze.infectedId, undefined);
  assert.equal(actor.hp, 5);
  assert.equal(actor.hits, 0);
  assert.equal(actor.goggleCrack, undefined);
  const first = fire(glass);
  assert.equal(first.gear.material, "glass");
  assert.equal(first.surface, "infected");
  assert.equal(first.region.part, "head");
  assert.equal(first.infectedId, actor.id);
  assert.equal(actor.hp, 3);
  assert.equal(actor.hits, 1);
  assert(new Vector3().fromArray(first.gear.point).distanceTo(new Vector3().fromArray(first.point)) > .005);
  const saved = game.snapshot().campaign.enemies[0].goggleCrack;
  assert.deepEqual(saved, {local:first.gear.local});
  const historical = intersectInfected(actor,glass,2,.2);
  assert.equal(historical.gear,undefined);
  const second = fire(glass);
  assert.equal(second.gear, undefined);
  assert.equal(second.region.part, "head");
  assert.equal(actor.hp, 1);
  assert.deepEqual(game.snapshot().campaign.enemies[0].goggleCrack,saved);
  const rim = fire(frame);
  assert.equal(rim.gear.material,"metal");
  assert.equal(actor.hp,1);
  game.begin();
  assert.equal(game.snapshot().campaign.enemies[1].goggleCrack, undefined);
});
