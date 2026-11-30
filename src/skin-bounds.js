import * as T from "three/webgpu";
const cache = new WeakMap();

// Each weighted vertex remains inside the union's bounding box for every pose:
// its skinned position is a convex combination of the individual joint transforms.
function jointBounds(mesh) {
  const { geometry, skeleton, bindMatrix } = mesh;
  const known = cache.get(geometry);
  if (
    known &&
    known.bind.equals(bindMatrix) &&
    known.inverses === skeleton.boneInverses
  )
    return known.boxes;
  const positions = geometry.getAttribute("position"),
    weights = geometry.getAttribute("skinWeight"),
    indices = geometry.getAttribute("skinIndex");
  if (geometry.morphAttributes.position?.length || !weights || !indices)
    return null;
  const poses = skeleton.boneInverses.map((inverse) =>
    new T.Matrix4().multiplyMatrices(inverse, bindMatrix),
  );
  const boxes = poses.map(() => new T.Box3());
  const v = new T.Vector3();
  for (let i = 0; i < positions.count; i++) {
    let sum = 0;
    for (let j = 0; j < 4; j++) {
      const w = weights.getComponent(i, j);
      if (w === 0) continue;
      const k = indices.getComponent(i, j);
      if (!(w > 0) || !poses[k]) return null;
      sum += w;
      boxes[k].expandByPoint(
        v.fromBufferAttribute(positions, i).applyMatrix4(poses[k]),
      );
    }
    if (Math.abs(1 - sum) > 0.00002) return null;
  }
  const result = [];
  boxes.forEach((box, id) => {
    if (!box.isEmpty())
      result.push({
        id,
        center: box.getCenter(new T.Vector3()),
        half: box.getSize(new T.Vector3()).multiplyScalar(0.5),
      });
  });
  cache.set(geometry, {
    bind: bindMatrix.clone(),
    inverses: skeleton.boneInverses,
    boxes: result,
  });
  return result;
}
export function trackSkinBounds(mesh) {
  const parts = jointBounds(mesh);
  if (!parts?.length) return null;
  mesh.boundingSphere = new T.Sphere();
  const bounds = new T.Box3(),
    center = new T.Vector3(),
    delta = new T.Vector3(),
    p = new T.Vector3();
  return () => {
    bounds.makeEmpty();
    for (const part of parts) {
      const matrix = mesh.skeleton.bones[part.id].matrixWorld,
        e = matrix.elements,
        h = part.half;
      center.copy(part.center).applyMatrix4(matrix);
      delta.set(
        Math.abs(e[0]) * h.x + Math.abs(e[4]) * h.y + Math.abs(e[8]) * h.z,
        Math.abs(e[1]) * h.x + Math.abs(e[5]) * h.y + Math.abs(e[9]) * h.z,
        Math.abs(e[2]) * h.x + Math.abs(e[6]) * h.y + Math.abs(e[10]) * h.z,
      );
      bounds.expandByPoint(p.copy(center).sub(delta));
      bounds.expandByPoint(p.copy(center).add(delta));
    }
    // Allow for quantized skin weights and Float32 operations on the GPU.
    bounds
      .expandByScalar(0.01)
      .applyMatrix4(mesh.bindMatrixInverse)
      .getBoundingSphere(mesh.boundingSphere);
    mesh.frustumCulled = true;
  };
}
