import test from "node:test";
import assert from "node:assert/strict";
import { Arena } from "../tools/arena.mjs";
import { canStep } from "../src/route.js";

function match() {
  const room = new Arena();
  const a = room.add(),
    b = room.add();
  return { room, a, b };
}
function advance(room, n) {
  for (let i = 0; i < n; i++) room.tick(1 / 30);
}
test("墙面先于另一侧人物截住命中，门洞允许命中", () => {
  const { room, a, b } = match();
  Object.assign(a, { x: 1.1, z: -6.1, yaw: -Math.PI / 2 });
  Object.assign(b, { x: 3.6, z: -6.1 });
  room.shoot(a);
  assert.equal(b.hp, 100);
  assert.equal(room.snapshot().events[0].surface, "stone");
  advance(room, 9);
  a.z = b.z = -4.1;
  room.shoot(a);
  assert.equal(b.hp, 75);
});
test("蹲下的实际命中高度降低，不能在掩体后用过期输入造成伤害", () => {
  const { room, a, b } = match();
  b.crouch = true;
  room.shoot(a);
  assert.equal(b.hp, 100);
  advance(room, 6);
  b.crouch = true;
  a.pitch = -0.08;
  room.shoot(a);
  assert.equal(b.hp, 75);
  const life = a.life;
  room.spawn(a);
  room.command(a, { kind: "shot", seq: 8, life });
  assert.equal(a.ammo[a.slot], 24);
});
test("倒地时拒绝操作，复活点被占用时另选可通行位置，保留比分", () => {
  const { room, a, b } = match();
  for (let i = 0; i < 4; i++) {
    room.shoot(a);
    advance(room, 6);
  }
  assert.equal(b.hp, 0);
  const old = b.life;
  room.command(b, { kind: "shot", seq: 5, life: old });
  assert.equal(b.ammo[1], 24);
  Object.assign(a, { x: b.x, z: b.z });
  advance(room, 100);
  assert.equal(b.hp, 100);
  assert.notEqual(b.life, old);
  assert.equal(a.kills, 1);
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 4);
  assert.ok(canStep(b, b.x, b.z));
});
test("弹匣、换弹时钟、重复输入及断线重开独立于渲染", () => {
  const { room, a, b } = match();
  room.shoot(a);
  room.command(a, { kind: "reload", seq: 1, life: a.life });
  room.command(a, { kind: "slot", slot: 0, seq: 1, life: a.life });
  assert.equal(a.slot, 1);
  advance(room, 30);
  assert.equal(a.ammo[1], 23);
  advance(room, 23);
  assert.equal(a.ammo[1], 24);
  room.remove(b);
  assert.equal(a.kills, 0);
  assert.equal(room.players.size, 1);
  assert.equal(room.add().id, 1);
});

test("两盏巡检灯独立同步，倒地熄灭，新生命不会重放旧开关", () => {
  const { room, a, b } = match();
  const flip = (p, seq, life = p.life) => room.command(p, { kind: "lamp", seq, life });
  const lights = () => room.snapshot().players.map(p => p.lamp);
  assert.deepEqual(lights(), [false, false]);
  flip(a, 1);
  flip(a, 1);
  assert.deepEqual(lights(), [true, false]);
  flip(b, 1);
  assert.deepEqual(lights(), [true, true]);
  a.hp = 0;
  flip(a, 2);
  assert.deepEqual(lights(), [false, true]);
  const oldLife = a.life;
  room.spawn(a);
  flip(a, 3, oldLife);
  assert.deepEqual(lights(), [false, true]);
});
