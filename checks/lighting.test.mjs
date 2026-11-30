import test from "node:test";
import assert from "node:assert/strict";
import { Scene, Vector3 } from "three/webgpu";
import { eveningSky, fillAt, shotLight } from "../src/lighting.js";

test("a shot retains its peak for the first rendered frame and fades independently of frame rate", () => {
  for (const hz of [12, 30, 60, 144]) {
    const scene = new Scene(),
      pulse = shotLight(scene),
      lamp = scene.children[0];
    pulse.fire(new Vector3(1, 2, 3), 1);
    const peak = lamp.intensity;
    pulse.update(0);
    pulse.update(1 / hz);
    assert.equal(lamp.intensity, peak);
    pulse.update(1 / hz);
    assert.ok(lamp.intensity < peak);
    for (let t = 0; t < 0.18; t += 1 / hz) pulse.update(1 / hz);
    assert.equal(lamp.intensity, 0);
    pulse.fire(new Vector3(-1, 0, 4), 0);
    assert.deepEqual(lamp.position.toArray(), [-1, 0, 4]);
    assert.ok(lamp.intensity > 0 && lamp.intensity < peak);
    assert.equal(scene.children.length, 1);
    pulse.reset();
    assert.equal(lamp.intensity, 0);
  }
});

test("roof daylight tracks the projected opening at standing and crouched eye heights", () => {
  const off = { level: () => 0 };
  for (const y of [1.07, 1.6]) {
    const ray = (4.75 - y) / eveningSky.y;
    const x = 18.925 - ray * eveningSky.x;
    const z = -1 - ray * eveningSky.z;
    const direct = fillAt(x, z, 1, off, y);
    assert(direct.sky > fillAt(x - 3, z, 1, off, y).sky + 0.25);
    assert(direct.sky > fillAt(x, 6.8, 1, off, y).sky + 0.25);
    assert.equal(direct.lamp, 0);
    assert.equal(fillAt(x, z, 1, { level: () => 1 }, y).sky, direct.sky);
  }
});

test("foreground practical light uses the same powered or broken fixture as the room", () => {
  const floor = fillAt(21, -0.5, 2, { level: () => 0 });
  const live = fillAt(21, -0.5, 2, { level: (id) => Number(id === "21,-0.5") });
  assert.equal(floor.lamp, 0);
  assert(live.lamp > 1 && live.dy > 0);
  assert.equal(live.sky, floor.sky);
  assert.equal(live.color, 0xffe2b9);
  const dark = { level: () => 0 };
  assert(
    Math.abs(fillAt(15.99, -4, 0, dark).sky - fillAt(16.01, -4, 0, dark).sky) <
      0.005,
  );
});

test("service lights fade continuously across the three walkable doorways", () => {
  const off = { level: () => 0 };
  for (const [x, z, dx, dz] of [
    [9.5, 10, 0, 0.001],
    [0, 6, 0, 0.001],
    [6, -4.1, 0.001, 0],
  ]) {
    const a = fillAt(x - dx, z - dz, 0, off),
      b = fillAt(x + dx, z + dz, 0, off);
    assert(a.lamp > 0.025 && b.lamp > 0.025);
    assert(Math.abs(a.lamp - b.lamp) < 0.002);
  }
});
