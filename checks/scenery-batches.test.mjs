import test from "node:test";
import assert from "node:assert/strict";
import * as T from "three";
import { batchStaticProps } from "../src/scenery-batches.js";

test("local static batches preserve individual hit surfaces, affine transforms and independent fixtures", () => {
  const geo = new T.BoxGeometry(),
    mat = new T.MeshStandardMaterial(),
    scene = new T.Scene();
  function place(x, z, model = "wooden_crate_01", material = mat) {
    const mount = new T.Group(),
      mesh = new T.Mesh(geo, material);
    mesh.userData.surface = "wood";
    mesh.position.y = 0.6;
    mesh.castShadow = mesh.receiveShadow = true;
    mount.add(mesh);
    mount.position.set(x, 0, z);
    mount.rotation.y = 0.55;
    mount.scale.setScalar(0.78);
    scene.add(mount);
    return { prop: { x, z, model }, mount, mesh };
  }
  const items = [
    place(8, -10),
    place(11, -12),
    place(18, -10),
    place(11, -11, "hanging_industrial_lamp"),
    place(12, -11, "glass", new T.MeshStandardMaterial({ transparent: true })),
  ];
  scene.updateMatrixWorld(true);
  const world = items.map((a) => a.mesh.matrixWorld.clone());
  const ray = new T.Raycaster(
    new T.Vector3(8, 0.46, -7),
    new T.Vector3(0, 0, -1),
  );
  const hits = () =>
    ray
      .intersectObjects(
        items.map((a) => a.mesh),
        false,
      )
      .map((h) => [h.distance, h.object.userData.surface]);
  const before = hits();
  assert.ok(before.length);
  batchStaticProps(scene, items);
  scene.updateMatrixWorld(true);
  const batches = scene.children.filter((c) => c.isInstancedMesh);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].count, 2);
  const actual = new T.Matrix4();
  for (let i = 0; i < 2; i++) {
    batches[0].getMatrixAt(i, actual);
    assert.ok(
      actual.elements.every(
        (v, j) => Math.abs(v - world[i].elements[j]) < 1e-5,
      ),
    );
  }
  assert.deepEqual(
    items.map((a) => a.mesh.visible),
    [false, false, true, true, true],
  );
  assert.deepEqual(hits(), before);
});
