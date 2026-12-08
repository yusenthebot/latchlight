import assert from "node:assert/strict";
import test from "node:test";
import { Quaternion, Ray, Vector3 } from "three";
import { Campaign } from "../tools/campaign.mjs";
import { advanceInfectedPose } from "../tools/infected-contact.mjs";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { makeInfected } from "../src/infected.js";
import { infectedState, mateFallPause, mateFallDuration } from "../src/infected-state.js";

const dt = 1 / 30;
function hatch() {
  const game = new Campaign(), host = game.add(), guest = game.add();
  game.enemies = [];
  game.stage = "deliver";
  game.now = 10;
  game.cargo = {carrier: null, arrivalsDue: true,
    response: {gate: 0, at: 8.95, strikeAt: 10, arrival: 10.72, phase: "answer"}};
  game.bringResponders([host, guest]);
  const [first, second] = game.enemies;
  assert.equal(first.mateId, second.id);
  assert.equal(second.mateId, first.id);
  return {game, host, first, second};
}
function shoot(game, player, target) {
  const origin = new Vector3(target.x + 1.2, 1.15, target.z);
  const hit = game.hitActor(player, new Ray(origin, new Vector3(-1, 0, 0)), 2);
  assert.equal(hit?.infectedId, target.id);
  return hit;
}
const tickUntil = (game, time) => { while (game.now < time) game.tick(dt); };

test("一个队友在穿门途中倒地，另一人完整跨出后短暂停步再追赶，只发一次惊动", () => {
  const {game, host, first, second} = hatch();
  tickUntil(game, 11.28);
  assert.ok(first.entry && second.entry);
  first.hp = 2;
  assert.ok(shoot(game, host, first).down);
  assert.equal(host.kills, 1);
  assert.ok(second.fallenMate);
  while (second.entry) {
    game.tick(dt);
    assert.ok(!second.mateFall);
  }
  game.tick(dt);
  const notice = {...second.mateFall};
  assert.ok(Math.abs(notice.turn) > .3);
  assert.equal(notice.x, first.x);
  assert.equal(second.speed, 0);
  const origin = [second.x, second.z];
  for (let i = 0; i < Math.floor(mateFallPause / dt); i++) {
    game.tick(dt);
    assert.deepEqual([second.x, second.z], origin);
    assert.equal(second.attack, 0);
  }
  const frame = game.snapshot();
  assert.deepEqual(frame.campaign.enemies[second.id].mateFall, notice);
  assert.equal(frame.events.filter(e => e.kind === "mate-fall" && e.infectedId === second.id).length, 1);
  tickUntil(game, notice.at + mateFallDuration + .2);
  assert.ok(!second.mateFall && !second.fallenMate);
  assert.ok(Math.hypot(second.x - origin[0], second.z - origin[1]) > .08);
  assert.ok(!game.snapshot().events.some(e => e.kind === "mate-fall"));
});

test("只惊动附近的同闸搭档，墙和落下的闸板遮断反应", () => {
  const {game, host, first, second} = hatch();
  const rejected = (a, b) => {
    Object.assign(first, a); Object.assign(second, b);
    game.downInfected(first, host);
    assert.ok(!second.fallenMate);
  };
  rejected({x: 21, z: 1.2}, {x: 24.1, z: 1.2});
  rejected({x: 15.6, z: 3.5}, {x: 16.4, z: 3.5});
  rejected({x: 16.6, z: 1.2}, {x: 17.5, z: 1.2});
  rejected({x: 20, z: 1.2, mateId: undefined}, {x: 21, z: 1.2});
});

test("已发起的挥击先结算，近身推击致死可惊动同伴，直接中弹立即打断反应", () => {
  const {game, host, first, second} = hatch();
  for (const [i, e] of game.enemies.entries()) {
    delete e.entry;
    Object.assign(e, {x: 21, z: 1.2 + i * .9, yaw: Math.PI / 2});
    advanceInfectedPose(e, 0, game.now);
  }
  Object.assign(host, {x: 21.7, z: 1.2, yaw: Math.PI / 2});
  Object.assign(second, {attack: .53, victimId: host.id});
  first.hp = 1;
  game.shove(host);
  assert.equal(first.hp, 0);
  assert.ok(second.fallenMate);
  for (let i=0; i<14; i++) {
    game.tick(dt);
    assert.ok(second.attack && !second.mateFall);
  }
  tickUntil(game, game.now + .15);
  assert.ok(second.mateFall);
  const struck = shoot(game, host, second);
  assert.ok(!struck.down);
  assert.ok(!second.mateFall && !second.fallenMate);
  tickUntil(game, game.now + 1);
  assert.equal(game.snapshot().events.filter(e => e.kind === "mate-fall").length, 1);
});


function openFloor(x = 21, z = 1.2) {
  const encounter = hatch();
  for (const [i, e] of encounter.game.enemies.entries()) {
    delete e.entry;
    Object.assign(e, {x, z: z + i * .9, yaw: Math.PI / 2});
    advanceInfectedPose(e, 0, encounter.game.now);
  }
  encounter.first.hp = 2;
  assert.ok(shoot(encounter.game, encounter.host, encounter.first).down);
  return encounter;
}

test("目击者在致命命中后先继续追逐，身体开始倒下才出声并停步", () => {
  const {game, first, second} = openFloor();
  const origin = [second.x, second.z];
  tickUntil(game, first.downAt + .34);
  assert.ok(Math.hypot(second.x - origin[0], second.z - origin[1]) > .08);
  assert.ok(second.fallenMate && !second.mateFall);
  assert.ok(!game.events.some(e => e.kind === "mate-fall"));
  tickUntil(game, first.downAt + .44);
  assert.ok(second.mateFall.at >= first.downAt + .40);
  assert.equal(second.speed, 0);
  assert.equal(game.events.filter(e => e.kind === "mate-fall").length, 1);
});

test("等待同伴倒地期间受击、死亡、失去视线或战役结束都不会发出惊动声", () => {
  for (const reason of ["hit", "down", "wall", "range", "finish"]) {
    const {game, host, first, second} = reason === "wall" ? openFloor(16.8, 3.5) : openFloor();
    tickUntil(game, game.now + .12);
    assert.ok(second.fallenMate);
    if (reason === "hit" || reason === "down") {
      if (reason === "down") second.hp = 1;
      assert.equal(shoot(game, host, second).down, reason === "down");
    } else if (reason === "wall") {
      second.x = 15.7;
      second.z = 3.5;
      assert.ok(Math.hypot(first.x - second.x, first.z - second.z) < 2.8);
    } else if (reason === "range") {
      second.x = 25;
    } else game.finishChapter("lost");
    tickUntil(game, game.now + .7);
    assert.ok(!second.fallenMate && !second.mateFall, reason);
    assert.ok(!game.events.some(e => e.kind === "mate-fall"), reason);
  }
});

for (const [kind, asset] of infectionRigs.entries()) {
  test("同伴倒地时头肩朝向尸体，左右变化、回正与倒地优先，骨架 " + kind, () => {
    const left = makeInfected(asset, kind), right = makeInfected(asset, kind);
    const skull = rig => rig.volumes.find(v => v.part === "head").bone.getWorldQuaternion(new Quaternion()).normalize();
    const state = {hp: 3, attack: 0, speed: 0};
    for (const [age, expected] of [[0, false], [.25, true], [.8, true], [.9, false]]) {
      for (const [rig, turn] of [[left, -1.1], [right, 1.1]]) {
        const sample = infectedState({...state, mateFall: {at: 1, turn}}, 1 + age);
        rig.update(dt, sample);
      }
      const arc = skull(left).angleTo(skull(right));
      if (expected) assert.ok(arc > .045);
      else assert.ok(arc < 1e-6);
    }
    assert.equal(infectedState({...state, hp: 0, mateFall: {at: 1, turn: 1}}, 1.25).mateAge, undefined);
  });
}
