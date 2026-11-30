import assert from "node:assert/strict";
import test from "node:test";
import { Campaign } from "../tools/campaign.mjs";
import { Arena } from "../tools/arena.mjs";
import { floorAt } from "../src/route.js";
const dt = 1 / 30;
function setup(Room = Campaign) {
  const room = new Room(),
    injured = room.add(),
    buddy = room.add();
  if (room.enemies) room.enemies = [];
  Object.assign(injured, {
    x: 0,
    z: 0,
    hp: 0,
    downAt: room.now,
    respawnAt: Infinity,
  });
  Object.assign(buddy, { x: 0, z: 3 });
  return { room, injured, buddy };
}
function command(room, p, kind, extra = {}) {
  room.command(p, {
    kind,
    life: p.life,
    seq: p.seq + 1,
    dx: 0,
    dz: 0,
    yaw: 0,
    pitch: 0,
    ...extra,
  });
}
test("fall settles, normalized crawl sees walls, stale input stops, PvP stays down", () => {
  const { room, injured: p } = setup();
  for (let i = 0; i < 30; i++) {
    command(room, p, "input", { dz: 1 });
    room.tick(dt);
  }
  assert.equal(p.z, 0);
  for (let i = 0; i < 35; i++) {
    command(room, p, "input", {
      dx: 1,
      dz: 1,
      sprint: true,
      crouch: true,
      trigger: true,
      patch: true,
      use: true,
    });
    room.tick(dt);
  }
  assert(Math.abs(Math.hypot(p.vx, p.vz) - 0.54) < 1e-6);
  assert.equal(p.fireEvent, 0);
  assert(!p.input.use && !p.input.patch && !p.input.trigger && !p.input.sprint);
  for (let i = 0; i < 20; i++) room.tick(dt);
  assert.equal(p.vz, 0);
  Object.assign(p, { x: 1.8, z: 0 });
  for (let i = 0; i < 80; i++) {
    command(room, p, "input", { dx: 1 });
    room.tick(dt);
  }
  assert(p.x < 2);
  const duel = setup(Arena);
  command(duel.room, duel.injured, "input", { dx: 1 });
  duel.room.tick(dt);
  assert.equal(duel.injured.x, 0);
});
test("rescue call follows without repeating, aid pins and releases, revive rejects old-life input", () => {
  const { room, injured: p, buddy: b } = setup();
  p.downAt = -2;
  command(room, p, "radio", { epoch: room.epoch });
  const call = room.snapshot().campaign.calls[0];
  command(room, b, "radio-ack", { epoch: room.epoch, callId: call.id });
  for (let i = 0; i < 90; i++) {
    command(room, p, "input", { dz: 1 });
    room.tick(dt);
  }
  const moved = room.snapshot().campaign.calls[0];
  assert.equal(moved.id, call.id);
  assert.equal(moved.ack, true);
  assert.equal(moved.z, p.z);
  assert(moved.z - call.z > 1.5);
  for (let i = 0; i < 15; i++) {
    command(room, p, "input", { dz: 1 });
    command(room, b, "input", { use: true });
    room.tick(dt);
  }
  assert(p.aid > 0.4);
  const frozen = p.z;
  command(room, p, "shot");
  command(room, p, "reload");
  command(room, p, "slot", { slot: 0 });
  assert.equal(p.slot, 1);
  assert.equal(p.reloadAt, 0);
  assert.equal(p.fireEvent, 0);
  command(room, b, "input");
  room.tick(dt);
  assert.equal(p.z, frozen);
  assert.equal(p.aid, 0);
  command(room, p, "input", { dz: 1 });
  room.tick(dt);
  assert(p.z > frozen);
  const previousLife = p.life;
  for (let i = 0; i < 62; i++) {
    command(room, b, "input", { use: true });
    room.tick(dt);
  }
  assert.equal(p.hp, 45);
  assert.notEqual(p.life, previousLife);
  assert.equal(b.rescues, 1);
  assert.deepEqual(room.snapshot().campaign.calls, []);
  command(room, p, "input", { life: previousLife, trigger: true, dx: 1 });
  room.tick(dt);
  assert.equal(p.vx, 0);
  assert.equal(p.fireEvent, 0);
});
test("crawling respects stair elevations and cannot cross the central void", () => {
  const { room, injured: p } = setup();
  Object.assign(p, { x: -0.6, z: -15.4, downAt: -2 });
  const y = floorAt(p.x, p.z);
  for (let i = 0; i < 60; i++) {
    command(room, p, "input", { dz: -1 });
    room.tick(dt);
  }
  assert(floorAt(p.x, p.z) > y + 0.15);
  for (let i = 0; i < 90; i++) {
    command(room, p, "input", { dx: 1 });
    room.tick(dt);
  }
  assert(p.x < 0);
});
test("moving rescuer breaks contact and cannot complete aid in a running pose", () => {
  const { room, injured: p, buddy: b } = setup();
  Object.assign(b, { x: 0.8, z: 0.5 });
  for (let i = 0; i < 20; i++) {
    command(room, b, "input", { use: true });
    room.tick(dt);
  }
  assert(p.aid > 0.5);
  for (let i = 0; i < 75; i++) {
    command(room, b, "input", {
      use: true,
      dz: i % 8 < 4 ? 1 : -1,
      sprint: true,
    });
    room.tick(dt);
    assert.equal(p.aid, 0);
  }
  assert.equal(p.hp, 0);
});
