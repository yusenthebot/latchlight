import { Box3, BufferGeometry, Mesh, Sphere, Vector3 } from "three/webgpu";

// The viewmodel probes less than a metre. Keep the rendered architecture merged,
// but limit triangle tests to the original pieces crossed by that short segment.
export function nearWallIndex() {
  const entries = [], candidates = [];
  const segment = new Box3(), end = new Vector3();
  function add(mesh) {
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    mesh.updateWorldMatrix(true, false);
    const bounds = geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
    entries.push({ mesh, bounds });
  }
  function addArchitecture(merged, pieces) {
    let start = 0;
    for (const piece of pieces) {
      const count = piece.index?.count ?? piece.attributes.position.count;
      const slice = new BufferGeometry();
      slice.setAttribute("position", merged.geometry.attributes.position);
      slice.setIndex(merged.geometry.index);
      slice.setDrawRange(start, count);
      piece.computeBoundingBox();
      slice.boundingBox = piece.boundingBox.clone();
      slice.boundingSphere = slice.boundingBox.getBoundingSphere(new Sphere());
      // Architecture vertices are already in world space. These views share the
      // merged buffers and are never attached to the scene or sent to the GPU.
      const part=new Mesh(slice,merged.material);
      part.userData.surface=merged.userData.surface;
      add(part);
      start += count;
    }
  }
  function nearby(cast) {
    cast.ray.at(cast.far, end);
    segment.makeEmpty().expandByPoint(cast.ray.origin).expandByPoint(end).expandByScalar(1e-6);
    candidates.length = 0;
    for (const { mesh, bounds } of entries)
      if (segment.intersectsBox(bounds) && (cast.far<1.5 || cast.ray.intersectsBox(bounds))) candidates.push(mesh);
    return candidates;
  }
  return { add, addArchitecture, nearby };
}
