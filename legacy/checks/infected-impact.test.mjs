import test from "node:test";
import assert from "node:assert/strict";
import { Ray, Vector3 } from "three";
import { Campaign } from "../tools/campaign.mjs";
import { floorAt } from "../src/route.js";
function room() {
  const c = new Campaign(),
    a = c.add(),
    b = c.add();
  for (const e of c.enemies) e.hp = 0;
  return { c, a, b, enemy: c.enemies[0] };
}
function aim(enemy, y, x) {
  return new Ray(
    new Vector3(enemy.x + x, floorAt(enemy.x, enemy.z) + y, enemy.z + 2),
    new Vector3(0, 0, -1),
  );
}
test("感染者以所在楼层、模型身高和自身朝向区分四类受击", () => {
  for (const z of [-3, -19.8])
    for (const kind of [0, 1])
      for (const yaw of [0, Math.PI]) {
        const { c, a, enemy } = room();
        Object.assign(enemy, { x: -0.6, z, kind, yaw, id: kind });
        for (const [y, x, part] of [
          [1.58, 0, "head"],
          [1.12, 0, "torso"],
          [1.19, 0.23, "arm"],
          [1.19, -0.23, "arm"],
          [0.49, -0.15, "leg"],
          [0.49, 0.15, "leg"],
        ]) {
          enemy.hp = 3;
          enemy.stun = 0;
          const contact = c.hitActor(a, aim(enemy, y, x), 4);
          assert.equal(contact.region.part, part);
          if (part === "leg" || part === "arm")
            assert.equal(
              contact.region.side,
              x * Math.cos(yaw) > 0 ? "left" : "right",
            );
          assert.equal(enemy.hp, 1);
          assert.equal(!!enemy.stun, part === "leg");
        }
      }
});
test("服务器只把最近可见感染者的部位写入本次射击，重连不重放受击", () => {
  const { c, a, enemy } = room();
  Object.assign(a, { x: 0, z: 3, yaw: 0, pitch: -0.025 });
  Object.assign(enemy, { x: 0, z: -1, hp: 3 });
  Object.assign(c.enemies[1], { x: 0, z: -3, hp: 3 });
  assert.equal(c.hitActor(a, aim(enemy, 1.05, 0), 1), null);
  c.shoot(a);
  const shot = c.snapshot().events.find((e) => e.kind === "shot");
  assert.equal(shot.infectedId, enemy.id);
  assert.equal(shot.region.part, "head");
  assert.equal(c.enemies[1].hp, 3);
  assert.equal(c.snapshot().events.filter((e) => e.kind === "shot").length, 0);
  // Reconnect replays environmental breakage only. The room retains its shot
  // endpoint for glass/wire restoration, but that entry must not present actor FX.
  const restored = c.damageHistory.find((e) => e.eid === shot.eid);
  if (restored) assert.equal(restored.infectedId, undefined);
});

test("侧面与背面通过头盔高度的射线都能识别头部，遮挡在头部前时保留外侧接触", () => {
  for (const kind of [0, 1])
    for (const angle of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const { c, a, enemy } = room();
      Object.assign(enemy, { hp: 3, x: 0, z: -1, yaw: 0, kind, id: kind });
      const eye = new Vector3(
        Math.sin(angle) * 2,
        kind ? 1.59 : 1.53,
        -1 + (kind ? 0.16 : 0.08) + Math.cos(angle) * 2,
      );
      const ray = new Ray(
        eye,
        new Vector3(-Math.sin(angle), 0, -Math.cos(angle)),
      );
      assert.equal(c.hitActor(a, ray, 4).region.part, "head");
      enemy.hp = 3;
      assert.notEqual(c.hitActor(a, ray, 1.76)?.region.part, "head");
    }
});

test("a late partner sees the current body recovery without replaying a shot", () => {
  const { c, a, enemy } = room();
  Object.assign(enemy, { x:0, z:-1, yaw:0, hp:7 });
  const frame = () => c.snapshot().campaign.enemies.find(e=>e.id===enemy.id);
  const contact = c.hitActor(a, aim(enemy,1.12,0),4);
  assert.equal(contact.region.part,"torso");
  const first = frame().balance;
  assert.deepEqual(first,{at:c.now,side:1,part:"torso"});
  c.now += .31;
  assert.deepEqual(frame().balance,first);
  assert.equal(c.snapshot().events.filter(e=>e.kind==="shot").length,0);
  c.now += .22;
  assert.equal(frame().balance,undefined);
  c.hitActor(a,aim(enemy,1.58,0),4);
  assert.equal(frame().balance.part,"head");
  c.hitActor(a,aim(enemy,.49,-.15),4);
  assert.equal(frame().balance,undefined);
  c.hitActor(a,aim(enemy,1.12,0),4);
  assert.equal(enemy.hp,0);
  assert.equal(frame().balance,undefined);
});
