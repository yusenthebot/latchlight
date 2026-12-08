import test from "node:test";
import assert from "node:assert/strict";
import { makeInfected } from "../src/infected.js";
import { floorAt, STAIRS } from "../src/route.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { surfaceGap } from "./fall-pose.mjs";

// Reconstruct top faces independently from the rendered box dimensions in world.js.
function treadTop(x, z) {
  const depth = (STAIRS.near - STAIRS.far) / STAIRS.steps;
  let top = -Infinity;
  for (let i = 0; i < STAIRS.steps; i++) {
    if (Math.abs(z - (STAIRS.near - (i + 0.5) * depth)) <= depth / 2 + 0.006) {
      const rung = x < 0 ? i + 1 : 2 * STAIRS.steps - i;
      top = Math.max(top, (rung * STAIRS.rise) / STAIRS.steps);
    }
  }
  return Number.isFinite(top) ? top : floorAt(x, z);
}

function fall(actor, fps, restoreAt) {
  const contacts = [];
  for (
    let frame = Math.ceil((restoreAt ?? 0) * fps);
    frame < 2 * fps;
    frame++
  ) {
    const age = frame / fps;
    const point = actor.update(1 / fps, {
      down: true,
      speed: 0,
      fallAge: age,
      hydrate: restoreAt !== undefined && frame === Math.ceil(restoreAt * fps),
    });
    if (point) contacts.push({ age, point: point.clone() });
  }
  return contacts;
}

for (const [kind, rig] of infectionRigs.entries()) {
  test("三种帧率下落地只触发一次，恢复旧尸体保持安静 " + kind, () => {
    const actor = makeInfected(rig, kind);
    for (const fps of [30, 60, 120]) {
      actor.reset();
      actor.update(1 / fps, { speed: 2 });
      const contacts = fall(actor, fps);
      assert.equal(contacts.length, 1);
      const { point, age } = contacts[0];
      assert(age > 1 && age < 1.24);
      assert.equal(point.y, 0);
      assert(Math.hypot(point.x, point.z) > 0.2);
      assert(Math.abs(surfaceGap(actor)) < 0.001);
    }
    for (const age of [0.2, 1.02, 2.1]) {
      actor.reset();
      actor.update(0, { speed: 0 });
      if (age > 2) {
        assert(
          !actor.update(0, {
            speed: 0,
            down: true,
            fallAge: age,
            hydrate: true,
          }),
        );
      } else assert.deepEqual(fall(actor, 60, age), []);
    }
  });
  test("楼梯两段阶梯倒地，接触点落在实际踏面 " + kind, () => {
    for (const x of [-1, 1]) {
      for (const [yaw, z] of [
        [0, -18],
        [Math.PI, -18],
        [0, -17.86],
        [Math.PI, -17.69],
      ]) {
        const actor = makeInfected(rig, kind);
        actor.root.position.set(x, floorAt(x, z), z);
        actor.root.rotation.y = yaw;
        actor.update(1 / 60, { speed: 1 });
        const [contact, ...rest] = fall(actor, 60);
        assert(contact && !rest.length);
        const { point } = contact;
        assert(Math.abs(point.y - treadTop(point.x, point.z)) < 0.001);
        assert(Math.abs(surfaceGap(actor, treadTop)) < 0.001);
      }
    }
  });
}
