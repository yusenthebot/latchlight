import test from "node:test";
import assert from "node:assert/strict";
import { Group, Vector3 } from "three/webgpu";
import { makeInfected } from "../src/infected.js";
import { stairSkin } from "../src/stair-skin.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

// Compare the ordered set of all world positions against Three's skinning,
// including roots rotated and scaled by a parent. Identical coordinates matter
// at tread lips, where a rounding difference can change the selected step.
for (const rig of infectionRigs) {
  test("楼梯支撑点与逐顶点蒙皮完全一致 " + rig.index, () => {
    const point = new Vector3();
    for (let id = rig.index; id < 6; id += 2) {
      const actor = makeInfected(rig, id);
      const parent = new Group().add(actor.root);
      parent.rotation.y = 2.37;
      parent.scale.set(0.82, 1.15, 1.08);
      parent.position.set(0.21, -0.02, -0.18);
      parent.updateMatrixWorld(true);
      actor.root.position.set(0.45, 2.12, -18.062);
      actor.root.rotation.y = id * 0.63;
      actor.update(0.01, { speed: 0, down: true, fallAge: 2, hydrate: true });
      actor.root.children[0].traverse((mesh) => {
        if (!mesh.isSkinnedMesh) return;
        const expected = new Set(),
          actual = new Set();
        for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
          mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
          expected.add(point.toArray().join(","));
        }
        stairSkin(mesh)((p) => actual.add(p.toArray().join(",")));
        assert.equal(actual.size, expected.size, mesh.name);
        for (const p of expected) assert(actual.has(p), mesh.name);
      });
    }
  });
}
