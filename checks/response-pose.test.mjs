import test from "node:test";
import assert from "node:assert/strict";
import { Quaternion, Raycaster, Vector3 } from "three";
import { makeInfected } from "../src/infected.js";
import { infectedState } from "../src/infected-state.js";
import { advanceInfectedPose, intersectInfected } from "../tools/infected-contact.mjs";
import { Campaign } from "../tools/campaign.mjs";
import { infectionRigs } from "../tools/infected-rigs.mjs";

const point = joint => joint.getWorldPosition(new Vector3());
const head = rig => rig.volumes.find(v => v.part === "head").bone;
const wrist = (rig, side) => rig.volumes.find(v => v.part === "arm" &&
  v.side === (side === 1 ? "left" : "right") && /Hand$|Palm$/.test(v.end.name)).end;
const feet = rig => rig.volumes.filter(v => v.part === "leg" && v.end.name.endsWith("Foot")).map(v => v.end);

for (const [kind, asset] of infectionRigs.entries()) {
  for (const side of [-1, 1]) {
    test("检修门侧肩、护脸、收手与原骨架落脚，模型 " + kind + "，通道 " + side, () => {
      const responder = makeInfected(asset, kind + 3), walker = makeInfected(asset, kind + 3);
      const guard = wrist(responder, side), control = wrist(walker, side);
      const skull = head(responder), otherSkull = head(walker);
      let tuckedHead;
      for (let frame = 0; frame < 72; frame++) {
        const age = -.77 + frame / 30;
        const state = { speed: age <= 0 ? 0 : 1.54, hydrate: frame === 0 };
        responder.update(1 / 30, { ...state, entrySide: side, entryAge: age });
        walker.update(1 / 30, state);
        for (const [n, foot] of feet(responder).entries())
          assert.ok(point(foot).distanceTo(point(feet(walker)[n])) < 1e-7);
        const headOffset = () => otherSkull.getWorldQuaternion(new Quaternion()).invert()
          .multiply(skull.getWorldQuaternion(new Quaternion()));
        if (frame === 18) tuckedHead = headOffset();
        if (frame === 35) {
          const hand = point(guard), face = point(skull);
          assert.ok(hand.y - point(control).y > .36);
          assert.ok(hand.z - face.z > .12 && hand.distanceTo(face) < .30);
          assert.ok(face.distanceTo(point(otherSkull)) > .08);
          assert.ok(headOffset().angleTo(tuckedHead) > .15);
        }
        if (age >= 1.18) {
          assert.ok(point(guard).distanceTo(point(control)) < 1e-7);
          assert.ok(point(skull).distanceTo(point(otherSkull)) < 1e-7);
        }
      }
    });
  }

  test("护脸的前臂在两端蒙皮命中同一位置，模型 " + kind, () => {
    const side = kind ? 1 : -1, yaw = kind ? -Math.PI / 2 : Math.PI / 2;
    const enemy = { id: kind + 3, kind, x: 0, z: 0, yaw, hp: 3, attack: 0, entryAt: 2, entrySide: side };
    const remote = makeInfected(asset, kind + 3);
    remote.root.rotation.y = yaw;
    const skin = [];
    remote.root.traverse(mesh => { if (mesh.isMesh) skin.push(mesh); });
    const cast = new Raycaster(), dt = 1 / 30;
    for (let frame = 0; frame <= 28; frame++) {
      const now = enemy.entryAt - .72 + frame * dt;
      enemy.speed = now < enemy.entryAt ? 0 : 1.54;
      advanceInfectedPose(enemy, dt, now);
      remote.update(dt, { ...infectedState(enemy, now), clipTime: enemy.clipTime });
    }
    const arm = remote.volumes.find(v => v.end === wrist(remote, side));
    const forward = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    cast.ray.origin.copy(arm.pos).addScaledVector(forward, 2);
    cast.ray.direction.copy(forward).negate();
    const native = cast.intersectObjects(skin, false)[0];
    const host = intersectInfected(enemy, cast.ray, 4);
    assert.ok(native && host);
    assert.equal(host.region.part, "arm");
    assert.equal(host.region.side, side === 1 ? "left" : "right");
    assert.ok(Math.abs(native.distance - host.distance) < 1e-5);
  });
}


test("房主快照保留两条错开的起步时钟，越门后客户端仍能衔接追逐", () => {
  const room = new Campaign(), players = [room.add(), room.add()];
  room.stage = "deliver";
  room.cargo = { carrier: null, response: null, arrivalsDue: true };
  room.bringResponders(players);
  const cue = room.cargo.response;
  room.now = cue.at;
  room.bringResponders(players);
  room.now = cue.strikeAt;
  room.bringResponders(players);
  const frame = () => room.snapshot().campaign.enemies;
  const plans = frame().filter(e => e.responder).map(e => [e.entryAt, e.entrySide]);
  assert.deepEqual(plans, [[cue.arrival, -1], [cue.arrival + .18, 1]]);
  assert.ok(frame().filter(e => !e.responder).every(e => !("entryAt" in e)));
  for (let n = 0; n < 68; n++) room.tick(1 / 30);
  assert.ok(room.enemies.filter(e => e.responder).every(e => !e.entry));
  assert.deepEqual(frame().filter(e => e.responder).map(e => [e.entryAt, e.entrySide]), plans);
});
