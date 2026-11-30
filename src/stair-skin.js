// Resolve every distinct weighted position at the instant the body settles.
// Keeping the live joint transforms preserves the original side of a tread lip.
import { Matrix4, Vector3, Vector4 } from "three/webgpu";
import { skinTopology } from "./skin-topology.js";

const inputs = new WeakMap();
function bindVertices(mesh) {
  const { geometry, bindMatrix } = mesh;
  const cached = inputs.get(geometry);
  if (cached && cached.bind.equals(bindMatrix)) return cached;
  const { position, skinIndex, skinWeight } = geometry.attributes;
  const { original } = skinTopology(geometry);
  const count = original.length;
  const positions = new Float64Array(3 * count);
  const weights = new Float64Array(4 * count);
  const joints = new Uint16Array(4 * count);
  const usedJoints = new Set();
  const p = new Vector4();
  for (let i = 0; i < count; i++) {
    const j = original[i];
    p.set(position.getX(j), position.getY(j), position.getZ(j), 1).applyMatrix4(
      bindMatrix,
    );
    positions[3 * i] = p.x;
    positions[3 * i + 1] = p.y;
    positions[3 * i + 2] = p.z;
    for (let k = 0; k < 4; k++) {
      weights[4 * i + k] = skinWeight.getComponent(j, k);
      joints[4 * i + k] = skinIndex.getComponent(j, k);
      if (weights[4 * i + k]) usedJoints.add(joints[4 * i + k]);
    }
  }
  const result = {
    bind: bindMatrix.clone(),
    positions,
    weights,
    joints,
    count,
    usedJoints: [...usedJoints],
  };
  inputs.set(geometry, result);
  return result;
}

export function stairSkin(mesh) {
  const point = new Vector3();
  if (mesh.geometry.morphAttributes.position?.length) {
    return (visit) => {
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
        visit(point, false);
      }
    };
  }
  const { positions, weights, joints, count, usedJoints } = bindVertices(mesh);
  const { bones, boneInverses } = mesh.skeleton;
  const palette = [];
  for (const j of usedJoints) palette[j] = new Matrix4();
  return (visit) => {
    for (const j of usedJoints)
      palette[j].multiplyMatrices(bones[j].matrixWorld, boneInverses[j]);
    for (let i = 0; i < count; i++) {
      const x = positions[3 * i],
        y = positions[3 * i + 1],
        z = positions[3 * i + 2];
      let px = 0,
        py = 0,
        pz = 0;
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const weight = weights[j];
        if (!weight) continue;
        const e = palette[joints[j]].elements;
        px += weight * (e[0] * x + e[4] * y + e[8] * z + e[12]);
        py += weight * (e[1] * x + e[5] * y + e[9] * z + e[13]);
        pz += weight * (e[2] * x + e[6] * y + e[10] * z + e[14]);
      }
      // Keep both transforms in the same order as SkinnedMesh.getVertexPosition.
      point
        .set(px, py, pz)
        .applyMatrix4(mesh.bindMatrixInverse)
        .applyMatrix4(mesh.matrixWorld);
      visit(point, false);
    }
  };
}
