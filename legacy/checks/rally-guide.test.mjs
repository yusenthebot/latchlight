import assert from "node:assert/strict";
import test from "node:test";
import { rallyGuide } from "../src/rally-guide.js";
import { nextStep, pursuitField } from "../src/walk-grid.js";
import { movePlayer, reachable } from "../src/route.js";
import { DEPOT, RECORDER, DOCK, SWITCH, RENDEZVOUS } from "../src/chapter.js";
import { Campaign } from "../tools/campaign.mjs";
test("按屏幕箭头移动能从九处地点互相会合，绕过门框、货架与折返楼梯", () => {
  const points = [
    { x: 0.65, z: 4 },
    { x: 3.6, z: -4 },
    DEPOT,
    { x: 22.55, z: -6.3 },
    RECORDER,
    DOCK,
    SWITCH,
    RENDEZVOUS,
    { x: -0.8, z: -19 },
  ];
  for (const start of points)
    for (const target of points) {
      if (start === target) continue;
      const guide = rallyGuide(),
        call = { ...target, type: "rescue", id: 2, epoch: 3 },
        p = { ...start };
      let arrived = false;
      for (let n = 0; n < 1400; n++) {
        const yaw = Math.sin(n / 63) * Math.PI;
        const cue = guide(p, yaw, call);
        if (cue.text === "已到搭档身边") {
          arrived = true;
          break;
        }
        assert(Number.isFinite(cue.bearing));
        const angle = cue.bearing - yaw;
        movePlayer(p, 0.07 * Math.sin(angle), -0.07 * Math.cos(angle));
      }
      assert(
        arrived &&
          reachable(p, target) &&
          Math.hypot(p.x - target.x, p.z - target.z) < 1.65,
        JSON.stringify({ start, target, p }),
      );
    }
});
test("常规任务无线电保留岗位文字，集合信号使用发布时房主坐标，收听后不会因快照重播", () => {
  const c = new Campaign(),
    p = c.add();
  c.add();
  Object.assign(p, { x: 3.7, z: -4 });
  c.command(p, {
    kind: "radio",
    life: p.life,
    seq: p.seq + 1,
    epoch: c.epoch,
    x: 80,
    z: 70,
  });
  const frame = c.snapshot(),
    event = frame.events.find((e) => e.kind === "radio"),
    call = frame.campaign.calls[0];
  assert.deepEqual([event.type, event.x, event.z], ["meet", p.x, p.z]);
  p.z = -5;
  assert.equal(c.snapshot().campaign.calls[0].z, -4);
  assert.equal(c.snapshot().events.filter((e) => e.kind === "radio").length, 0);
  const cue = rallyGuide(),
    me = { x: 0, z: 2 };
  for (const type of ["power", "supply", "exit", "dock", "switch"])
    assert.equal(cue(me, 0, { ...call, type }), null);
  assert.equal(cue(me, 0, null), null);
  assert.match(cue(me, 0, call).text, /值班室入口/);
  assert.equal(cue({ x: call.x, z: call.z }, 0, call).text, "已到集合点");
});
test("集合发两声，求救发三声，隔墙转身时音源切换声道", async () => {
  const { FieldAudio } = await import("../src/audio.js");
  const audio = new FieldAudio(),
    sounds = [];
  audio.sample = (...args) => sounds.push(args);
  const sender = { x: 3.91, z: -3.98 };
  for (const [type, yaw, count, sign] of [
    ["meet", Math.PI / 2, 2, 1],
    ["rescue", -Math.PI / 2, 3, -1],
  ]) {
    audio.listener(0.65, 4, yaw);
    sounds.length = 0;
    audio.locator({ ...sender, type });
    assert.equal(sounds.length, count);
    for (const [
      index,
      [name, gain, pitch, delay, pan, cutoff],
    ] of sounds.entries()) {
      assert.equal(name, "crew-locator");
      assert(gain > 0 && pitch > 0 && delay > 0);
      assert(pan * sign > 0.6 && cutoff < 3000);
      if (index) assert(delay > sounds[index - 1][3]);
    }
  }
});

test("伤员沿搭档的实时位置会合，失联目标不给出过期箭头", () => {
  const show = rallyGuide();
  const p = { x: 3.8, z: -4.04, hp: 0 };
  const buddy = { x: 0, z: -1.1, hp: 100 };
  const call = { ...p, type: "rescue", id: 7, epoch: 1, ack: false };
  assert.equal(show(p, 0, call, buddy), null);
  call.ack = true;
  assert.match(show(p, 0, call, buddy).text, /会合.*一层走廊入口/);
  assert.equal(show(p, 0, call, { ...buddy, x: 400, z: 400 }).text, "M 查看搭档位置");
  buddy.x = p.x; buddy.z = p.z;
  assert.equal(show(p, 0, call, buddy).text, "搭档已到身边");
  assert.equal(show({ ...p, aid: 0.2 }, 0, call, buddy), null);
  assert.equal(show({ ...p, hp: 45 }, 0, call, buddy), null);
  assert.equal(show(p, 0, call, { ...buddy, hp: 0 }), null);
});

test("两人靠近时采用房主的救援范围，楼梯隔栏两侧仍需绕行", () => {
  const show = rallyGuide(), p = { x: -0.9, z: -16.2, hp: 0 };
  const call = { ...p, type: "rescue", id: 8, epoch: 1, ack: true };
  const buddy = { x: -0.9, z: -17.84, hp: 100 };
  assert.equal(show(p, 0, call, buddy).text, "搭档已到身边");
  assert.equal(show(buddy, 0, call).text, "已到搭档身边");
  const opposite = { ...buddy, x: 0.65, z: -16.2 };
  assert(Number.isFinite(show(p, 0, call, opposite).bearing));
});

test("搭档指引清除失效目标时，感染者仍追到窄缝前的最后落脚点", () => {
  const player = { x: 2.5, z: -6.87 };
  const infected = { x: 0, z: 4 };
  const last = pursuitField(player);
  assert(last);
  movePlayer(player, 0, -0.08);
  assert(Math.abs(player.z + 6.95) < 0.001);
  assert.equal(pursuitField(player, last), last);
  assert.notDeepEqual(nextStep(infected, player, last), infected);
});
