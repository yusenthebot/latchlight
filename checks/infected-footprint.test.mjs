import assert from "node:assert/strict";
import test from "node:test";
import { MeshBasicMaterial, Vector3 } from "three/webgpu";
import { makeInfected } from "../src/infected.js";
import { floorAt, STAIRS } from "../src/route.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

function surfaceFor(x, z) {
  let top = -Infinity;
  for (let i = 0; i < STAIRS.steps; i++) {
    const depth = (STAIRS.near - STAIRS.far) / STAIRS.steps;
    if (
      Math.abs(z - STAIRS.near + (i + 0.5) * depth) <
      depth / 2 + 0.006 - 1e-7
    )
      top = Math.max(
        top,
        STAIRS.rise * (x < 0 ? (i + 1) / STAIRS.steps : 2 - i / STAIRS.steps),
      );
  }
  return top;
}
function probe(mesh, target) {
  const { geometry } = mesh,
    pos = geometry.attributes.position,
    uv = geometry.attributes.uv;
  const point = (i) =>
    new Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
  for (let i = 0; i < geometry.drawRange.count; i += 6) {
    const j = (i / 6) * 4,
      left = point(j),
      front = point(j + 1),
      right = point(j + 3);
    const u = (target.x - left.x) / (right.x - left.x),
      v = (target.z - left.z) / (front.z - left.z);
    if (Math.min(u, v) < 0 || Math.max(u, v) > 1) continue;
    const texture = (axis) =>
      uv[axis](j) +
      u * (uv[axis](j + 3) - uv[axis](j)) +
      v * (uv[axis](j + 1) - uv[axis](j));
    return Math.hypot(texture("getX") - 0.5, texture("getY") - 0.5) * 2;
  }
  return Infinity;
}
const material = new MeshBasicMaterial();
for (const [kind, rig] of infectionRigs.entries()) {
  test(
    "corpse contact follows the actual torso, survives hydration, freezes and resets · " +
      kind,
    () => {
      const a = makeInfected(rig, kind);
      assert.equal(a.root.getObjectByName("Infected contact shadow"), undefined);
      const mesh = a.attachShadow(material);
      assert.equal(mesh, a.attachShadow(material));
      for (const yaw of [0, 1.45, -2.2]) {
        a.reset();
        a.root.position.set(0, 0, -2);
        a.root.rotation.y = yaw;
        a.update(1 / 60, { speed: 0, down: false });
        for (let i = 0; i < 100; i++)
          a.update(1 / 60, { speed: 0, down: true, fallAge: i / 60 });
        const chest = a.volumes.find((v) => v.part === "torso").pos,
          head = a.volumes.find((v) => v.part === "head").pos;
        assert(probe(mesh, chest) < 0.85, "chest in the gradient");
        assert(probe(mesh, head) < 1, "head in the gradient");
        const pos = mesh.geometry.attributes.position;
        const version = pos.version;
        for (let i = 100; i < 118; i++)
          a.update(1 / 60, { speed: 0, down: true, fallAge: i / 60 });
        assert.equal(pos.version, version);
        const saved = pos.array.slice(0, 12);
        a.reset();
        a.update(0, { speed: 0, down: true, fallAge: 4, hydrate: true });
        assert(saved.every((n, i) => Math.abs(n - pos.array[i]) < 0.0001));
        a.reset();
        a.update(1 / 60, { speed: 0, down: false });
        assert.equal(mesh.geometry.drawRange.count, 6);
        assert(saved.some((n, i) => Math.abs(n - pos.array[i]) > 0.09));
      }
    },
  );
  test(
    "stair shading stays on tread tops and clears the stairwell slot · " + kind,
    () => {
      const a = makeInfected(rig, kind),
        mesh = a.attachShadow(material);
      a.root.position.set(-0.32, floorAt(-0.32, -19.8), -19.8);
      a.update(1 / 60, { down: false, speed: 0 });
      const standing = mesh.geometry;
      for (let i = 0; i < (standing.drawRange.count / 6) * 4; i++) {
        const q = new Vector3()
          .fromBufferAttribute(standing.attributes.position, i)
          .applyMatrix4(mesh.matrixWorld);
        assert(q.x < 0, "standing left walker casts onto left flight only");
      }
      for (const x of [-0.24, 0.27, -1.04, 1.04]) {
        for (const yaw of [0, Math.PI, 1.43]) {
          a.reset();
          a.root.position.set(x, floorAt(x, -18.2), -18.2);
          a.root.rotation.y = yaw;
          a.update(0, { down: true, speed: 0, fallAge: 3, hydrate: true });
          const { geometry: g } = mesh;
          assert(g.drawRange.count >= 12 && g.drawRange.count <= g.index.count);
          for (let i = 0; i < (g.drawRange.count / 6) * 4; i += 4) {
            const corners = [0, 1, 2, 3].map((offset) =>
              new Vector3()
                .fromBufferAttribute(g.attributes.position, i + offset)
                .applyMatrix4(mesh.matrixWorld),
            );
            assert(
              corners.every((v) =>
                x < 0 ? v.x <= -0.045 + 1e-6 : v.x >= 0.045 - 1e-6,
              ),
            );
            const c = corners
              .reduce((v, q) => v.add(q), new Vector3())
              .multiplyScalar(0.25);
            assert(Math.abs(c.y - surfaceFor(c.x, c.z) - 0.006) < 1e-5);
            for (const q of corners)
              assert(g.boundingSphere.containsPoint(mesh.worldToLocal(q)));
          }
        }
      }
    },
  );
}
