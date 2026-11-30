import assert from "node:assert/strict";
import test from "node:test";
import { soundRoute } from "../src/room-acoustics.js";
import { FieldAudio } from "../src/audio.js";
const hallway = { x: 0.65, z: -2.72 },
  office = { x: 3.4, z: -2.15 };
test("clear sight through the duty doorway keeps distance, gain and source direction", () => {
  const source = { x: 3.4, z: -4.6 },
    listener = { x: 0.65, z: -3.7 };
  const r = soundRoute(listener, source);
  assert.equal(r.arrival, source);
  assert.equal(r.gain, 1);
  assert.equal(
    r.range,
    Math.hypot(source.x - listener.x, source.z - listener.z),
  );
});
test("a wall moves the sound towards the open doorway and preserves distance reciprocity", () => {
  const r = soundRoute(hallway, office),
    reverse = soundRoute(office, hallway);
  assert(r.gain < 0.65 && r.cutoff < 2600 && r.shade === 1);
  assert(Math.abs(r.range - reverse.range) < 1e-9);
  assert(
    Math.abs(r.arrival.x - 2.14) < 1e-9 && Math.abs(r.arrival.z + 4.05) < 1e-9,
  );
  const jamb = soundRoute({ x: 1, z: -3.09 }, { x: 3, z: -3.09 });
  assert(jamb.shade > 0 && jamb.shade < 1 && jamb.gain > r.gain);
});
test("opposite ends of the factory use different entry doors for the same multi-room route", () => {
  const a = { x: 9, z: -18 },
    b = { x: 32, z: 3 };
  const s = soundRoute(a, b),
    r = soundRoute(b, a);
  assert(
    s.shade === 1 &&
      r.shade === 1 &&
      s.range > Math.hypot(a.x - b.x, a.z - b.z),
  );
  assert.notDeepEqual(s.arrival, r.arrival);
  assert(Math.abs(s.range - r.range) < 1e-8);
});
test("infected voices, steps, incoming shots and wall strikes follow the listener's turn, local reports stay centered", () => {
  const a = new FieldAudio(),
    calls = [];
  a.sample = (...args) => { calls.push(args); };
  const emit = () => {
    a.infected(office, "breath");
    a.distantStep(office, 1);
    a.enemy(office, 1);
    a.surface("stone", office);
    a.report(1);
  };
  a.listener(hallway.x, hallway.z, Math.PI / 2);
  emit();
  a.listener(hallway.x, hallway.z, -Math.PI / 2);
  emit();
  for (let i = 0; i < 4; i++) {
    assert(calls[i][4] > 0.4 && calls[i + 5][4] < -0.4);
    assert.equal(calls[i][5], calls[i + 5][5]);
    assert(calls[i][5] <= 2600);
  }
  assert.equal(calls[4][4], 0);
  assert.equal(calls[9][4], 0);
});
test("a masonry seam stays sealed while the stairway carries sound around the return flight", () => {
  const seam = soundRoute({ x: 1, z: 4.95 }, { x: 3.47619, z: 7.55 });
  assert.equal(seam.shade, 1);
  assert(seam.gain < 0.65);
  const stairs = soundRoute({ x: 0.4, z: -12 }, { x: 0.4, z: -15.1 });
  assert.equal(stairs.shade, 1);
  assert(stairs.arrival.x < 0 && stairs.cutoff < 2600);
  const lower = soundRoute({ x: -1, z: -12 }, { x: -1, z: -16 });
  assert.equal(lower.shade, 0);
});

test("a source directly beside the listener leaves signal for the far headphone channel", () => {
  const audio = new FieldAudio();
  audio.listener(0, -4, 0);
  const right = audio.roomPlacement({ x: 3, z: -4 }),
    left = audio.roomPlacement({ x: -1.2, z: -4 });
  assert(right.pan > 0.7 && right.pan < 0.88);
  assert(left.pan < -0.7 && left.pan > -0.88);
});
