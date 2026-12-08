import * as T from "three/webgpu";
import { BAYS } from "./annex.js";

// Limit each draw to one room so turning at a doorway can still cull the adjoining stock.
export function batchStaticProps(scene, placements) {
  const groups = new Map();
  const scanned = [];
  for (const { prop, mount } of placements) {
    if (prop.model === "hanging_industrial_lamp") continue;
    const bay = BAYS.findIndex(
      ([, l, r, n, s]) =>
        prop.x >= l && prop.x < r && prop.z >= n && prop.z < s,
    );
    const room =
      bay >= 0
        ? String(bay)
        : "outside-" + Math.floor(prop.x / 6) + "-" + Math.floor(prop.z / 8);
    mount.updateWorldMatrix(true, true);
    mount.traverse((mesh) => {
      if (mesh.isMesh && !mesh.isSkinnedMesh) scanned.push(mesh);
      if (
        !mesh.isMesh ||
        mesh.children.length ||
        mesh.material.transparent ||
        Array.isArray(mesh.material) ||
        mesh.matrixWorld.determinant() <= 0
      )
        return;
      const key = room + ":" + mesh.geometry.uuid + ":" + mesh.material.uuid;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(mesh);
    });
  }
  for (const meshes of groups.values()) {
    if (meshes.length < 2) continue;
    const first = meshes[0];
    const batch = new T.InstancedMesh(
      first.geometry,
      first.material,
      meshes.length,
    );
    batch.castShadow = first.castShadow;
    batch.receiveShadow = first.receiveShadow;
    batch.name = "Static props / " + first.name;
    meshes.forEach((mesh, index) => {
      batch.setMatrixAt(index, mesh.matrixWorld);
      // The original leaf remains in the collider list with its own world transform and surface.
      mesh.visible = false;
    });
    batch.instanceMatrix.needsUpdate = true;
    batch.computeBoundingSphere();
    scene.add(batch);
    scanned.push(batch);
  }
  return scanned;
}
