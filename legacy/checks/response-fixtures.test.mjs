import assert from "node:assert/strict";
import test from "node:test";
import { Raycaster, Vector3 } from "three";
import { responseEntries } from "../src/response-entry.js";
import { holdResponseDoor, placeResponseFixtures, responseDoorLift } from "../src/response-fixtures.js";

test("the four metal thresholds, side walls and rear panels match the moving shutter", () => {
  const fixtures = placeResponseFixtures();
  for (const [gate, e] of responseEntries.entries()) {
    const cue = {gate, strikeAt: 2, arrival: 2.72};
    const from = new Vector3(e.x, 1.4, e.z);
    const normal = new Vector3(Math.sin(e.yaw), 0, Math.cos(e.yaw));
    const ray = new Raycaster(from.clone().addScaledVector(normal, 2), normal.clone().negate(), 0, 4);
    const hit = () => ray.intersectObjects(fixtures.meshes, false)[0].distance;
    fixtures.update(null, 0);
    assert.ok(Math.abs(hit() - 1.981) < .001);
    assert.equal(fixtures.blocks(e.x, e.z), true);
    fixtures.update(cue, cue.arrival);
    assert.equal(responseDoorLift(cue, cue.arrival), 1);
    assert.equal(fixtures.blocks(e.x, e.z), false);
    assert.ok(Math.abs(hit() - 2.7775) < .001);
    const side = new Vector3(normal.z, 0, -normal.x);
    const jamb = from.clone().addScaledVector(side, .96).addScaledVector(normal, -.38);
    assert.ok(fixtures.blocks(jamb.x, jamb.z));
    assert.ok(fixtures.occupied(gate, {x:e.x, z:e.z}));
    assert.ok(!fixtures.occupied(gate, {x:e.x + 3, z:e.z + 3}));
    fixtures.update({...cue,closeAt:9}, 8);
    assert.equal(fixtures.blocks(e.x, e.z), false);
    fixtures.update({...cue,closeAt:9}, 10.5);
    assert.equal(fixtures.blocks(e.x, e.z), true);
  }
});

test("a late obstruction reverses the descending panel continuously, and a shut door stays latched", () => {
  const cue = {gate:0, strikeAt:2, arrival:2.72};
  const at = 4.40, before = responseDoorLift(cue, at);
  assert(before > 0 && before < 1);
  holdResponseDoor(cue, at);
  assert.equal(responseDoorLift(cue, at), before);
  assert(responseDoorLift(cue, at+.15) > before);
  assert.equal(responseDoorLift(cue, at+.30), 1);
  assert.equal(responseDoorLift(cue, at+2), 0);
  holdResponseDoor(cue, at+2);
  assert.equal(responseDoorLift(cue, at+2), 0);
});
