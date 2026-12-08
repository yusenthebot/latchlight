import { Box3, Mesh, MeshBasicMaterial, Vector3 } from "three/webgpu";
import { createRainExterior } from "./rain-exterior.js";

// The procedural shell still calls eveningYard when it batches window planes.
// Use those planes as aperture markers and hide them before the first render.
export function eveningYard() {
  const material = new MeshBasicMaterial();
  material.userData.quartersYardMarker = true;
  return material;
}

export function prepareQuartersYard(scene, windowApertures) {
  const markers = [];
  const apertures = [];
  const point = new Vector3();
  const bounds = new Box3();
  const center = new Vector3();
  scene.traverse(mesh => {
    if (!mesh.material?.userData.quartersYardMarker) return;
    markers.push(mesh);
    mesh.visible = false;
    mesh.updateWorldMatrix(true, false);
    const positions = mesh.geometry.attributes.position;
    for (let start = 0; start + 3 < positions.count; start += 4) {
      bounds.makeEmpty();
      for (let i = start; i < start + 4; i++) {
        bounds.expandByPoint(point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld));
      }
      bounds.getCenter(center);
      const outward = Math.sign(center.x);
      apertures.push({ x: center.x - outward * .54, z: center.z, outward,
        bottom: bounds.min.y + .55, top: bounds.max.y - .55, width: bounds.max.z - bounds.min.z - 1.8 });
    }
  });
  if (!apertures.length && !windowApertures?.length) return null;
  apertures.sort((a, b) => a.bottom - b.bottom);
  const exterior = createRainExterior(scene, windowApertures ?? apertures);
  const overlays = new Map();
  scene.traverse(mesh => {
    if (mesh.userData.surface !== "glass" || !mesh.isMesh || /^WindowGlass(?:_|$)/i.test(mesh.name)) return;
    mesh.getWorldPosition(point);
    if (!apertures.some(({ x, z, width, bottom, top }) => Math.abs(point.x - x) < .04 &&
      Math.abs(point.z - z) <= width * .5 && point.y > bottom && point.y < top)) return;
    const pane = new Mesh(mesh.geometry, exterior.paneMaterial);
    pane.name = "Rain rivulets on legacy glazing";
    pane.renderOrder = mesh.renderOrder + 1;
    overlays.set(pane, { parent: mesh, clear: mesh.material });
  });
  // Add the overlays after traversal and keep the fracture system's original
  // clean and shattered materials on the parent meshes.
  for (const [pane, { parent }] of overlays) parent.add(pane);
  return {
    ...exterior,
    update() {
      for (const [pane, { parent, clear }] of overlays) pane.visible = parent.material === clear;
    },
    dispose() {
      for (const pane of overlays.keys()) pane.removeFromParent();
      for (const marker of markers) marker.visible = true;
      exterior.dispose();
    },
  };
}
