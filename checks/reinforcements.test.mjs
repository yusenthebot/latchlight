import test from "node:test";
import assert from "node:assert/strict";
import {
  audibleImpacts,
  curtainSwing,
  impacts,
} from "../src/reinforcements.js";
test("门帘撞击随房间时钟播放一次，过期撞击不会补播", () => {
  const cue = { gate: 0, at: 15 };
  let from = 15;
  const heard = [];
  for (const to of [15.2, 15.2, 15.8, 16.12, 16.3, 16.8, 17.4]) {
    heard.push(...audibleImpacts(cue, from, to));
    from = to;
  }
  assert.deepEqual(heard, [0, 1, 2]);
  assert.deepEqual(audibleImpacts(cue, null, 16.15), []);
  assert.deepEqual(audibleImpacts(cue, 15, 16.12), [1]);
  assert.equal(curtainSwing(0), 0);
  assert(impacts.every((t) => Math.abs(curtainSwing(t + 0.1)) > 0.2));
  assert.equal(curtainSwing(4), 0);
});

test("门帘顺着穿行方向掀开，换局后重设接触方向", async (t) => {
  const { Scene, Matrix4, Vector3 } = await import("three/webgpu");
  const { mountWorkshopCurtains } = await import("../src/workshop-curtains.js");
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { createElement: () => ({ getContext: () => ({ fillRect() {} }) }) },
  });
  t.after(() =>
    descriptor
      ? Object.defineProperty(globalThis, "document", descriptor)
      : delete globalThis.document,
  );
  const scene = new Scene(),
    update = mountWorkshopCurtains(scene),
    strips = scene.getObjectByName("Service bay curtain"),
    state = { enemies: [] };
  function tip() {
    const m = new Matrix4();
    strips.getMatrixAt(3, m);
    return new Vector3(0, -1, 0).applyMatrix4(m).z;
  }
  const rest = tip(),
    x = 21.35 - (3.5 - 0.18) / 16;
  update(state, 1, { x, z: -7.8, hp: 100 });
  assert(tip() < rest - 0.18);
  update(state, 2, { x, z: -8.04, hp: 100 });
  assert(tip() < rest - 0.18);
  update(null, 0);
  assert(Math.abs(tip() - rest) < 0.001);
  update(state, 3, { x, z: -8.2, hp: 100 });
  assert(tip() > rest + 0.18);
});

test("三个增援点与地图标记和车间门洞逐一对应", async () => {
  const { entrances } = await import("../src/reinforcements.js");
  const { areaName, PARTITIONS } = await import("../src/annex.js");
  const { nextPassage } = await import("../src/wayfinding.js");
  for (const gate of entrances) {
    assert(
      PARTITIONS.some((w) => {
        const [axis, along] =
          w.axis === "x" ? [gate.x, gate.z] : [gate.z, gate.x];
        return (
          w.lintel &&
          axis === w.at &&
          Math.abs(along - (w.lo + w.hi) / 2) < 1e-6 &&
          Math.abs(gate.width - (w.hi - w.lo)) < 1e-6
        );
      }),
    );
    for (const [x, z] of gate.spawn) {
      assert.equal(areaName(x, z), gate.name);
      const crossing = nextPassage({ x, z }, { x: 21, z: -4 });
      assert(Math.hypot(crossing.x - gate.x, crossing.z - gate.z) < 0.65);
    }
  }
});

test("side-room occupation changes the order without using a door twice", async () => {
  const { chooseGate } = await import("../tools/wave-entry.mjs");
  const workshop = { x: 23.5, z: -4.5, hp: 100 };
  const split = [workshop, { x: 20, z: -12, hp: 0 }];
  assert.equal(chooseGate([], split), 1);
  assert.equal(chooseGate([1], split), 2);
  assert.equal(chooseGate([1, 2], split), 0);
  assert.equal(chooseGate([], [workshop, workshop]), 0);
});

test("a late rush or a downed partner cannot occupy the actual arrival positions", async () => {
  const { entryPoints, entryClearance } =
    await import("../tools/wave-entry.mjs");
  const { entrances } = await import("../src/reinforcements.js");
  const { areaName, BAYS } = await import("../src/annex.js");
  const { canStep } = await import("../src/route.js");
  const { nearestWalkNode } = await import("../src/walk-grid.js");
  for (const [index, gate] of entrances.entries()) {
    const crew = gate.spawn.map(([x, z], i) => ({
      x,
      z,
      hp: i ? 0 : 100,
      yaw: 0,
    }));
    const [, l, r, n, s] = BAYS.find(([name]) => name === gate.name);
    for (let x = l + 1; x < r; x += 1.7)
      for (let z = n + 1; z < s; z += 2.1) {
        Object.assign(crew[0], { x, z });
        const enemies = [];
        // Existing arrivals remain in the level and block authored reserves.
        for (let round = 0; round < 4; round++) {
          const points = entryPoints(index, crew, enemies);
          assert.equal(points.length, 2);
          for (const [x, z] of points) {
            assert.equal(areaName(x, z), gate.name);
            assert.ok(canStep({ x, z }, x, z) && nearestWalkNode(x, z, true));
            assert.ok(
              crew.every((p) => Math.hypot(x - p.x, z - p.z) >= entryClearance),
            );
            assert.ok(
              enemies.every((p) => Math.hypot(x - p.x, z - p.z) >= 0.55),
            );
            enemies.push({ x, z, hp: 3 });
          }
        }
      }
  }
});

test("an observer looking through the workshop curtain does not see the default pair appear", async () => {
  const { entryPoints, exposedEntry, chooseGate } =
    await import("../tools/wave-entry.mjs");
  const { entrances } = await import("../src/reinforcements.js");
  const crew = [
    { x: 21.35, z: -7.6, yaw: 0, hp: 100 },
    { x: 24, z: -4.5, yaw: Math.PI, hp: 100 },
  ];
  assert.equal(chooseGate([], crew), 1);
  assert.ok(entrances[0].spawn.every((point) => exposedEntry(crew[0], point)));
  const pair = entryPoints(0, crew, []);
  assert.equal(pair.length, 2);
  assert.ok(pair.every((point) => crew.every((p) => !exposedEntry(p, point))));
});
