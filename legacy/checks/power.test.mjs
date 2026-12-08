import test from "node:test";
import assert from "node:assert/strict";
import * as T from "three/webgpu";
import { Campaign } from "../tools/campaign.mjs";
import { GENERATOR } from "../src/chapter.js";
import { circuitLevel, powerAge } from "../src/factory-power.js";
import { createElectrical } from "../src/electrical.js";

test("the host latches power only after uninterrupted use and resets on restart", () => {
  const room = new Campaign(),
    player = room.add();
  room.add();
  Object.assign(player, GENERATOR);
  const use = (pressed, frames) => {
    for (let i = 0; i < frames; i++) {
      room.command(player, {
        kind: "input",
        seq: player.seq + 1,
        life: player.life,
        dx: 0,
        dz: 0,
        yaw: 0,
        pitch: 0,
        use: pressed,
      });
      room.tick(1 / 30);
    }
  };
  use(true, 18);
  use(false, 1);
  assert.equal(room.progress, 0);
  assert.equal(room.snapshot().campaign.poweredAt, null);
  use(true, 46);
  const stamp = room.snapshot().campaign.poweredAt;
  assert.ok(stamp > 2);
  use(false, 10);
  assert.equal(room.snapshot().campaign.poweredAt, stamp);
  room.finishChapter("lost");
  assert.ok(powerAge(room.snapshot().campaign, room.now) > 0);
  room.begin();
  assert.equal(powerAge(room.snapshot().campaign, room.now), -Infinity);
});
test("chapter two restores settled power from legacy saves, default lighting stays live", () => {
  for (const state of [
    null,
    { chapter: 2, stage: "recover" },
    { chapter: 1, stage: "departure" },
  ])
    assert.equal(powerAge(state, 0), Infinity);
  assert.equal(
    powerAge({ chapter: 1, stage: "lost", poweredAt: null }, 100),
    -Infinity,
  );
  assert.deepEqual(
    [0, 1, 2].map((i) => circuitLevel(i, 0.7)),
    [1, 0, 0],
  );
  assert.deepEqual(
    [0, 1, 2].map((i) => circuitLevel(i, 1.4)),
    [1, 1, 0],
  );
});
test("fixture lens and practical light share the feed, physical damage survives pickup", () => {
  const electric = createElectrical(new T.Scene());
  const lamp = new T.PointLight(0xffffff, 20),
    hall = lamp.clone();
  const lens = new T.MeshStandardMaterial();
  const bounds = new T.Box3(
    new T.Vector3(-0.1, 0, -0.1),
    new T.Vector3(0.1, 1, 0.1),
  );
  electric.lamp("21,-0.5", lamp, bounds, lens);
  electric.lamp("hall2", hall, null);
  electric.update(0, 0, null, null, -Infinity);
  assert.deepEqual(
    [
      lens.emissiveIntensity,
      lamp.intensity,
      hall.intensity,
      electric.darkCount,
    ],
    [0, 0, 0, 0],
  );
  electric.update(0, 0, null, null, 0.7);
  assert.deepEqual(
    [lens.emissiveIntensity, lamp.intensity, hall.intensity],
    [2.8, 20, 0],
  );
  electric.update(0, 0, null, null, -Infinity);
  electric.trace(new T.Vector3(0, 0.5, 2), new T.Vector3(0, 0.5, -1), null);
  electric.update(1, 10, null, null, 20);
  assert.deepEqual(
    [
      lens.emissiveIntensity,
      lamp.intensity,
      hall.intensity,
      electric.darkCount,
    ],
    [0, 0, 20, 1],
  );
});
test("a dead feeder still whips and stays broken without an arc on pickup", () => {
  const electric = createElectrical(new T.Scene()),
    lamp = new T.PointLight(0xffffff, 12);
  const events = [],
    audio = { electric: (p) => events.push(p.clone()) };
  electric.lamp("hall2", lamp, null);
  electric.addWire(
    [
      [-1, 2, 0],
      [0, 1.7, 0],
      [1, 2, 0],
    ],
    0.02,
    new T.MeshStandardMaterial(),
    true,
    ["hall2"],
  );
  electric.update(0, 0, audio, null, -Infinity);
  electric.trace(new T.Vector3(0, 1.7, 2), new T.Vector3(0, 1.7, -1), audio);
  for (let i = 0; i < 40; i++)
    electric.update(0.02, 2 + i * 0.02, audio, null, 3);
  assert.deepEqual(
    [electric.cutCount, electric.darkCount, lamp.intensity, events.length],
    [1, 1, 0, 0],
  );
});

test("控柄者保持优先权，松手、失能、重开后只同步有效的操作席位", () => {
  const room = new Campaign();
  const crew = [room.add(), room.add()];
  for (const [i, p] of crew.entries()) {
    Object.assign(p, {
      x: GENERATOR.x + (i ? 0.5 : -0.5),
      z: GENERATOR.z + 1.25,
    });
  }
  const frame = (a, b) => {
    for (const [i, p] of crew.entries())
      room.command(p, {
        kind: "input",
        seq: p.seq + 1,
        life: p.life,
        dx: 0,
        dz: 0,
        yaw: 0,
        pitch: 0,
        use: [a, b][i],
      });
    room.tick(1 / 30);
    return room.snapshot().campaign;
  };
  assert.equal(frame(false, true).starterSeat, 1);
  assert.equal(frame(true, true).starterSeat, 1);
  assert.equal(frame(true, false).starterSeat, 0);
  let state = frame(false, false);
  assert.equal(state.starterSeat, null);
  assert.equal(state.progress, 0);
  crew[0].interrupted = true;
  assert.equal(frame(true, true).starterSeat, 1);
  crew[1].hp = 0;
  state = frame(false, false);
  assert.equal(state.starterSeat, null);
  crew[1].hp = 100;
  assert(frame(true, false).progress > 0);
  room.remove(crew[1]);
  assert.equal(room.snapshot().campaign.progress, 0);
  assert.equal(room.snapshot().campaign.starterSeat, null);
  room.begin();
  assert.equal(room.snapshot().campaign.starterSeat, null);
});

test("the cable shop task lamp runs dim on battery, brightens on power and stays dark after a hit", () => {
  const electric = createElectrical(new T.Scene());
  const lamp = new T.PointLight(0xffd3a1, 29);
  const bounds = new T.Box3(new T.Vector3(-.1,1,-.1), new T.Vector3(.1,1.2,.1));
  electric.lamp("cable-shop",lamp,bounds,new T.MeshStandardMaterial(),false,.38);
  electric.update(0,0,null,null,-Infinity);
  assert.equal(lamp.intensity,29*.38);
  electric.update(1,1,null,null,1);
  assert.equal(lamp.intensity,29);
  electric.trace(new T.Vector3(0,1.1,1),new T.Vector3(0,1.1,-.5));
  electric.update(.5,1.5,null,null,1.5);
  assert.equal(lamp.intensity,0);
});
