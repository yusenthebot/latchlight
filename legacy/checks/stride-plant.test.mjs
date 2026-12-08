import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import { makeInfected } from "../src/infected.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

const point = bone => bone.getWorldPosition(new Vector3());
const slip = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const shoe = (actor, side) => actor.volumes.find(v => v.side === side && v.end?.name.endsWith("Foot")).end;
function markers(actor, side) {
  const ankle = shoe(actor, side);
  // Peter has a dedicated heel bone. The other GLB terminates the calf at the ankle.
  const heel = ankle.children.find(b => b.name.endsWith("Heel")) ?? ankle;
  return [point(heel), point(ankle.children[0])];
}
function samplePair(asset, speed, dt = 1 / 60) {
  const avatars = [makeInfected(asset, asset.index + 3), makeInfected(asset, asset.index + 3)];
  const clip = asset.clips.find(c => c.name === (speed > 1.55 ? "run" : "walk"));
  function step(overrides = {}) {
    for (const [i, avatar] of avatars.entries()) {
      avatar.root.position.x += dt * speed * Math.sin(avatar.root.rotation.y);
      avatar.root.position.z += dt * speed * Math.cos(avatar.root.rotation.y);
      avatar.update(dt, {speed, ...overrides, stridePlant: i === 0});
    }
    return avatars[0].clipTime / clip.duration;
  }
  return {avatars, step};
}

for (const asset of infectionRigs) {
  for (const speed of [1.30, 2.15]) for (const hz of [30, 60]) {
    test(`straight ${speed > 1.55 ? "run" : "walk"} loads each heel then releases both toe and ankle on rig ${asset.index} at ${hz} Hz`, t => {
      const {avatars, step} = samplePair(asset, speed, 1 / hz);
      for (const avatar of avatars) avatar.root.rotation.y = .49;
      let previousSide, anchors, measured = false, n = 0, corrected = 0, raw = 0;
      const contacts = new Set();
      for (let frame = 0; frame < hz * 4.7; frame++) {
        const phase = step(), side = phase < .5 ? "left" : "right", age = phase % .5;
        const [fixed, baseline] = avatars.map(avatar => markers(avatar, side));
        if (frame > hz * .4 && side !== previousSide) {
          anchors = [fixed[0], baseline[0]];
          measured = false;
        }
        previousSide = side;
        if (!anchors) continue;
        if (!measured && age >= .16 && age < .20) {
          measured = true;
          contacts.add(side);
          corrected += slip(fixed[0], anchors[0]);
          raw += slip(baseline[0], anchors[1]);
          n++;
        }
        // The release returns all foot joints to their authored animation before lift-off.
        if (age > .405) {
          assert(fixed[0].distanceTo(baseline[0]) < .00001);
          assert(fixed[1].distanceTo(baseline[1]) < .00001);
        }
      }
      t.diagnostic(`mean horizontal travel at full support (mm): authored ${(1000*raw/n).toFixed(2)}, planted ${(1000*corrected/n).toFixed(2)}; ${n} contacts`);
      assert(contacts.size === 2 && n >= 6);
      assert(raw / n > .002);
      assert(corrected < raw * .28);
    });
  }

  for (const interruption of ["hydrate", "teleport", "turn", "attack", "hit", "reset"]) {
    test(`${interruption} clears the previous straight-step contact on rig ${asset.index}`, () => {
      const {avatars, step} = samplePair(asset, 1.3);
      let side;
      for (let frame = 0; frame < 160; frame++) {
        const phase = step();
        side = phase < .5 ? "left" : "right";
        const [fixed, raw] = avatars.map(actor => markers(actor, side)[0]);
        if (phase % .5 > .10 && phase % .5 < .17 && fixed.distanceTo(raw) > .003) break;
        assert(frame < 159);
      }
      const state = {corner: null};
      for (const avatar of avatars) {
        if (interruption === "teleport") avatar.root.position.x += 3;
        if (interruption === "hydrate") state.hydrate = true;
        if (interruption === "turn") avatar.root.rotation.y += .20;
        if (interruption === "attack") Object.assign(state, {attacking: true, attackLength: .64});
        if (interruption === "hit") avatar.hit({x: 1, z: 0}, "head");
        if (interruption === "reset") avatar.reset();
      }
      step(state);
      for (const side of ["left", "right"]) {
        const [fixed, raw] = avatars.map(actor => markers(actor, side));
        fixed.forEach((position, i) => assert(position.distanceTo(raw[i]) < .00001));
      }
    });
  }
}
