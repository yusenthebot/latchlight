import test from "node:test";
import assert from "node:assert/strict";
import * as T from "three";
import { trackSkinBounds } from "../src/skin-bounds.js";

function rig() {
  const geo = new T.BufferGeometry();
  geo.setAttribute(
    "position",
    new T.Float32BufferAttribute([-1, 0, 0.4, 1, 0.2, 0, 0, 1.3, 1.1], 3),
  );
  geo.setAttribute(
    "skinIndex",
    new T.Uint16BufferAttribute([0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0], 4),
  );
  geo.setAttribute(
    "skinWeight",
    new T.Float32BufferAttribute([1, 0, 0, 0, 0, 1, 0, 0, 0.35, 0.65, 0, 0], 4),
  );
  const hip = new T.Bone(),
    tip = new T.Bone();
  tip.position.y = 1;
  hip.add(tip);
  const mesh = new T.SkinnedMesh(geo);
  mesh.add(hip);
  mesh.position.set(4, 2, -3);
  mesh.scale.set(0.47, 1.1, 0.81);
  mesh.updateMatrixWorld(true);
  mesh.bind(new T.Skeleton([hip, tip]));
  return { mesh, hip, tip };
}
test("joint bounds include the deformed vertices through rotated and scaled poses in both binding modes", () => {
  for (const mode of [T.AttachedBindMode, T.DetachedBindMode]) {
    const { mesh, hip, tip } = rig();
    mesh.bindMode = mode;
    const update = trackSkinBounds(mesh),
      p = new T.Vector3();
    for (let i = 0; i < 24; i++) {
      mesh.position.x = 4 + i * 0.3;
      mesh.rotation.y = i * 0.17;
      hip.rotation.z = i * 0.14;
      tip.rotation.x = -i * 0.23;
      tip.scale.set(0.77, 1 + i * 0.035, 1.23);
      mesh.updateMatrixWorld(true);
      update();
      for (let v = 0; v < 3; v++)
        assert.ok(
          mesh.boundingSphere.containsPoint(mesh.getVertexPosition(v, p)),
        );
    }
  }
});
test("unsupported morphs and invalid weights retain the original uncullable path", () => {
  for (const morph of [false, true]) {
    const { mesh } = rig();
    mesh.frustumCulled = false;
    if (morph)
      mesh.geometry.morphAttributes.position = [
        mesh.geometry.attributes.position.clone(),
      ];
    else mesh.geometry.attributes.skinWeight.setX(0, 0.2);
    assert.equal(trackSkinBounds(mesh), null);
    assert.equal(mesh.frustumCulled, false);
  }
});
