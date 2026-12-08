import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { choosePursuit, pursuitField } from "../tools/pursuit.mjs";
import { canStep, movePlayer, reachable } from "../src/route.js";

function encounter(enemy, covered, exposed) {
  const room = new Campaign();
  const players = [room.add(), room.add()];
  const infected = room.enemies[0];
  room.enemies = [infected];
  for (const [who, [x, z]] of [[infected, enemy], [players[0], covered], [players[1], exposed]]) {
    Object.assign(who, { x, z });
    assert(canStep(who, x, z));
  }
  Object.assign(infected, { stun: 0, attack: 0, cool: 0, alert: true });
  return { room, players, infected };
}

for (const [place, ...positions] of [
  ["楼梯隔栏", [-0.65,-16.25], [0.65,-16.25], [-0.65,-13.95]],
  ["值班室隔墙", [1.6,-6], [2.55,-6], [-0.8,-6.5]],
  ["备件库货架", [33.6,-12.65], [33.6,-11.35], [31.85,-12.65]],
]) {
  test(place + "旁的感染者先接触同侧队员，对方倒地后会绕行寻找另一人", () => {
    const { room, players: [a,b], infected } = encounter(...positions);
    assert(!reachable(infected, a) && reachable(infected, b));
    for (let n=0; n<90; n++) room.tick(1/30);
    assert.equal(a.hp, 100);
    assert(b.hp < 100);
    b.hp = 0;
    for (let n=0; n<500 && a.hp===100; n++) room.tick(1/30);
    assert(a.hp < 100);
    assert.equal(infected.victimId, a.id);
  });
}

test("接近等距时保留追逐对象，明显拉开距离后再换人", () => {
  const { players: [a,b], infected } = encounter([0,0], [0,-2], [0,2.1]);
  const fields = new Map([a,b].map(p => [p.id, pursuitField(p)]));
  assert.equal(choosePursuit(infected,[a,b],fields).target, a);
  infected.pursuedId=b.id;
  assert.equal(choosePursuit(infected,[a,b],fields).target, b);
  a.z = -0.8;
  assert.equal(choosePursuit(infected,[a,b],fields).target, a);
});

test("声源锁定优先于近路，过期后回到实际追逐路线", () => {
  const { room, players: [a,b], infected } = encounter([-0.65,-16.25], [0.65,-16.25], [-0.65,-13.95]);
  infected.heardId = a.id;
  infected.followSoundUntil = room.now + 0.35;
  room.tick(1/30);
  assert.equal(infected.pursuedId, a.id);
  for (let n=0; n<90; n++) room.tick(1/30);
  assert(b.hp < 100);
  assert.equal(a.hp, 100);
});

test("队员沿平台走入栏边窄道时，感染者先追同侧的人，随后绕平台追入窄道", () => {
  const { room, players: [a,b], infected } = encounter([0.5,-17], [0.1,-21.25], [1.15,-15.75]);
  movePlayer(a, 0, 4.25);
  assert(Math.abs(a.z + 17) < 0.001 && !reachable(infected, a));
  for (let n=0; n<90; n++) room.tick(1/30);
  assert(b.hp < 100);
  assert.equal(a.hp, 100);
  b.hp = 0;
  let viaLanding = false;
  for (let n=0; n<500 && a.hp===100; n++) {
    room.tick(1/30);
    viaLanding ||= infected.z < -20.5;
  }
  assert(viaLanding);
  assert(a.hp < 100);
});

test("四只感染者分处值班室和走廊时，各自压向房间同侧的队员", () => {
  const room = new Campaign(), a = room.add(), b = room.add();
  Object.assign(a, { x: 3.68, z: -5.7 });
  Object.assign(b, { x: -0.4, z: -5.8 });
  room.enemies = room.enemies.slice(0, 4);
  const starts = [[1.56,-6.1], [1.32,-5.48], [2.72,-5.64], [3.1,-4.96]];
  room.enemies.forEach((e,i) => {
    const [x,z] = starts[i];
    Object.assign(e, { x, z, stun: 0, cool: 0, alert: true });
    assert(canStep(e,x,z));
  });
  for (let n=0; n<90; n++) room.tick(1/30);
  assert.deepEqual(room.enemies.map(e => e.victimId), [b.id,b.id,a.id,a.id]);
  assert(a.hp < 100 && b.hp < 100);
});
