import test from "node:test";
import assert from "node:assert/strict";
import { Group, Vector3 } from "three/webgpu";
import { makeInfected } from "../src/infected.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

function sample(avatar) {
  const values = [];
  avatar.root.traverse((node) => {
    if (node.isBone) values.push(...node.matrixWorld.elements);
    if (node.isSkinnedMesh) {
      const sphere = node.boundingSphere;
      values.push(...sphere.center.toArray(), sphere.radius);
    }
  });
  for (const { pos } of avatar.volumes) values.push(...pos.toArray());
  return values;
}

for (const [index, asset] of infectionRigs.entries()) {
  test(
    "落地后的骨骼、裁切和接触位置保持一致，重连、移动和重用及时刷新 " + index,
    () => {
      assert(asset.clips.some((c) => c.name === "death"));
      const subject = makeInfected(asset, index),
        control = makeInfected(asset, index);
      const avatars = [subject, control];
      const parents = avatars.map((a) => new Group().add(a.root));
      const original = subject.root.updateMatrixWorld.bind(subject.root);
      let traversals = 0;
      subject.root.updateMatrixWorld = (...args) => {
        traversals++;
        return original(...args);
      };
      let frame = 0;
      const tick = (state, forceReference = false) => {
        frame++;
        const previous = traversals;
        subject.update(1 / 60, state);
        control.update(
          1 / 60,
          forceReference ? { ...state, hydrate: true } : state,
        );
        const a = sample(subject),
          b = sample(control);
        assert.equal(a.length, b.length);
        assert(
          a.every((v, i) => Math.abs(v - b[i]) < 1e-8),
          "frame " +
            frame +
            " delta " +
            Math.max(...a.map((v, i) => Math.abs(v - b[i]))),
        );
        return traversals - previous;
      };
      const fallen = { down: true, speed: 0, fallAge: 2 };
      const awake = { down: false, speed: 2 };
      const checkContact = () => {
        for (const h of subject.volumes) {
          const expected = h.bone.getWorldPosition(new Vector3());
          if (h.end) expected.lerp(h.end.getWorldPosition(new Vector3()), 0.5);
          assert(expected.distanceTo(h.pos) < 1e-8);
        }
      };
      parents.forEach((p) => (p.position.z = 6));
      tick(awake);
      checkContact();
      parents.forEach((p) => (p.position.z = 8));
      tick({ ...fallen, fallAge: 0.05 });
      checkContact();
      // A late fall snapshot still has to finish blending out of the running clip.
      for (let i = 0; i < 20; i++) tick(fallen, i > 0);
      assert.equal(tick(fallen, true), 0);
      assert(tick({ ...fallen, hydrate: true }) > 0);
      parents.forEach((p) => {
        p.position.x = 4;
        p.rotation.y = 0.5;
        p.scale.setScalar(1.3);
      });
      assert(tick(fallen, true) > 0);
      assert.equal(tick(fallen, true), 0);
      for (const a of avatars) {
        const limb = a.volumes.find((v) => v.part === "leg");
        a.hit(new Vector3(0.2, 0, 1), "leg", limb.bone, "left");
      }
      assert(tick(fallen, true) > 0);
      for (let i = 0; i < 25; i++) tick(fallen, true);
      assert.equal(tick(fallen, true), 0);
      assert(tick({ ...fallen, fallAge: 0.5 }, true) > 0);
      tick(fallen, true);
      assert(tick({ ...fallen, fallAge: undefined }) > 0);
      avatars.forEach((a) => a.reset());
      tick(awake);
      for (let i = 0; i < 84; i++) tick({ ...fallen, fallAge: i / 60 }, i > 0);
      assert.equal(tick(fallen, true), 0);
    },
  );
}
