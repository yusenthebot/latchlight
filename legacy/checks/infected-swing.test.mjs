import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { chaseHeading, inSwipeLane, lookAlong } from "../src/infected-swing.js";

test("四个朝向只够到身前的目标，绕到侧后方可避开", () => {
  const origin = {x: 3, z: 8};
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    for (const [forward, side, hits] of [[1, 0.3, true], [0.8, 0.65, false], [0.8, -0.65, false], [-0.3, 0, false]]) {
      const target = {x: origin.x + forward * Math.sin(yaw) + side * Math.cos(yaw),
        z: origin.z + forward * Math.cos(yaw) - side * Math.sin(yaw)};
      assert.equal(inSwipeLane(origin, yaw, target), hits);
    }
  }
});

for (const side of [-1, 0, 1]) {
  test("合作挥击在触点复核站位，横移方向 " + side, () => {
    const room = new Campaign(), player = room.add(), buddy = room.add();
    Object.assign(player, {x:-0.35,z:0.86,yaw:0});
    Object.assign(buddy, {x:-0.85,z:2.55});
    const enemy = room.enemies[0];
    room.enemies = [enemy];
    Object.assign(enemy, {x:-0.35,z:0,alert:true,stun:0,cool:0});
    room.tick(1/30);
    assert.equal(enemy.victimId, 0);
    player.input.dx = side;
    for (let i=0;i<9;i++) room.tick(1/30);
    player.input.dx = 0;
    for (let i=0;i<15;i++) room.tick(1/30);
    assert(Math.hypot(player.x-enemy.x,player.z-enemy.z)<1.35);
    assert.equal(player.hp===100, side!==0);
    assert.equal(buddy.hp,100);
    assert.equal(room.snapshot().events.filter(e=>e.kind==="swipe-miss").length, Number(!!side));
    assert(!room.snapshot().events.some(e=>e.kind==="swipe-miss"));
  });
}

test("近身绕到背后会先逐步转身，然后锁定正面出手", () => {
  const room = new Campaign(), player = room.add(), other = room.add();
  Object.assign(player, {x:0,z:0.86});
  Object.assign(other, {x:-0.85,z:2.55});
  const enemy=room.enemies[0];
  room.enemies=[enemy];
  Object.assign(enemy, {x:0,z:0,alert:true,yaw:Math.PI,cool:0});
  for (let i=0;i<19;i++) {
    const prior=enemy.yaw;
    room.tick(1/30);
    assert(Math.abs(enemy.yaw-prior)<=0.161);
    assert.equal(enemy.attack,0);
  }
  room.tick(1/30);
  assert(enemy.attack>0 && enemy.yaw===0);
});

test("追逐转弯先看向下一步，身体沿实际位移走短弧", () => {
  const yaw = Math.PI - 0.02, desired = -Math.PI + 0.08;
  const dx = Math.sin(desired), dz = Math.cos(desired);
  const next = chaseHeading(yaw, dx, dz, 1/30);
  assert(next > yaw && next < yaw + 0.1);
  assert(Math.abs(lookAlong(yaw, dx, dz) - 0.1) < 1e-10);
  for (const dt of [1/20, 1/60, 1/120]) {
    assert(chaseHeading(0, 1, 0, dt) <= 4.8 * dt);
    assert.equal(chaseHeading(yaw, 0, 0, dt), yaw);
  }
  assert.equal(lookAlong(0, 1, 0), 0.85);
  assert.equal(lookAlong(0, 0, 0), 0);
});
