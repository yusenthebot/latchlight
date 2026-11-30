import test from "node:test";
import assert from "node:assert/strict";
import { packStations } from "../src/chapter.js";
import { Campaign } from "../tools/campaign.mjs";
import { FieldAudio } from "../src/audio.js";
import { baySoundPath } from "../src/bay-acoustics.js";
import { reachable } from "../src/route.js";

function bay() {
  const game = new Campaign(),
    near = game.add(),
    far = game.add();
  const sleeper = game.enemies.find((e) => e.sleeping);
  for (const e of game.enemies) if (e !== sleeper) e.hp = 0;
  Object.assign(near, { x: 11.3, z: -17.3 });
  Object.assign(far, { x: 11.5, z: -14.4 });
  return { game, near, far, sleeper };
}
function command(game, p, kind, patch = {}) {
  game.command(p, { kind, seq: p.seq + 1, life: p.life, ...patch });
}
function step(game, p, input = {}) {
  command(game, p, "input", { dx: 0, dz: 0, yaw: 0, pitch: 0, ...input });
  game.tick(1 / 30);
}
test("interrupted foot noise fades and a silent partner can stay near the cart", () => {
  const { game, near, far, sleeper } = bay();
  Object.assign(near, packStations[near.id]);
  for (let i = 0; i < 90; i++) step(game, near, { use: true, crouch: true });
  assert.equal(near.collected, true);
  assert.equal(sleeper.listening, false);
  for (let i = 0; i < 7; i++) step(game, far, { dz: 1, sprint: true });
  assert.equal(sleeper.listening, true);
  assert.equal(sleeper.sleeping, true);
  for (let i = 0; i < 100; i++) step(game, far, { sprint: true });
  assert.equal(sleeper.suspicion, 0);
  assert.equal(sleeper.listening, false);
  assert.equal(sleeper.sleeping, true);
  assert.equal(game.events.filter((e) => e.cue === "stir").length, 1);
});
test("actual gunfire wakes the sleeper toward the shooter once; empty attempts have no sound", () => {
  const { game, near, far, sleeper } = bay();
  far.yaw = Math.PI;
  far.ammo[far.slot] = 0;
  command(game, far, "shot");
  assert.equal(sleeper.sleeping, true);
  far.ammo[far.slot] = 2;
  command(game, far, "shot");
  command(game, far, "shot");
  assert.equal(sleeper.heardId, far.id);
  assert.equal(sleeper.sleeping, false);
  assert.equal(game.events.filter((e) => e.cue === "wake").length, 1);
  assert.ok(
    Math.hypot(near.x - sleeper.x, near.z - sleeper.z) <
      Math.hypot(far.x - sleeper.x, far.z - sleeper.z),
  );
});
test("open receiving doorway carries sound, masonry muffles it, stairwell stays out of earshot", () => {
  const open = { x: 11.3, z: -7.4 },
    inside = { x: 11.3, z: -13.4 };
  const wall = { x: 14.6, z: -7.4 },
    other = { x: 14.6, z: -13.4 };
  assert.equal(baySoundPath(open, inside), 6);
  assert.ok(baySoundPath(wall, other) > 8 && baySoundPath(wall, other) < 13);
  assert.equal(baySoundPath({ x: 1, z: -18 }, inside), Infinity);
  const a = new FieldAudio(),
    played = [];
  a.sample = (...args) => played.push(args);
  a.listener(open.x, open.z, 0);
  a.sleeper(inside, "breath");
  a.listener(wall.x, wall.z, 0);
  a.sleeper(other, "breath");
  assert.ok(played[0][1] > played[1][1] && played[0][5] > played[1][5]);
  const point = { x: 12, z: -12 };
  a.listener(10, -12, 0);
  a.sleeper(point, "stir");
  a.listener(10, -12, Math.PI);
  a.sleeper(point, "stir");
  assert.ok(played.at(-1)[4] < 0 && played.at(-3)[4] > 0);
  a.listener(1, -18, 0);
  const count = played.length;
  a.sleeper(inside, "wake");
  assert.equal(played.length, count + 1);
  assert.equal(played.at(-1)[1], 0);
  a.listener(11, -12, 0);
  assert.ok(played.at(-1)[7]().volume > 0);
});
test("proximity can wake the sleeper from either player's side even with no footsteps", () => {
  const { game, far, sleeper } = bay();
  Object.assign(far, { x: sleeper.x - 0.65, z: sleeper.z + 0.15 });
  assert.ok(reachable(far, sleeper));
  step(game, far, { crouch: true });
  assert.equal(sleeper.sleeping, false);
  assert.equal(sleeper.heardId, far.id);
});
