// The fitted Blender mesh packs eight material patches in a 4 x 2 atlas.
// UV seams can share a position but never a face. Read the original GLB index.
const materials = ["rubber", "metal", "fabric", "metal", "glass", "fabric", "fabric", "rubber"];
export function goggleMaterial(mesh, faceIndex) {
  if (!mesh?.userData.goggle || !Number.isInteger(faceIndex)) return null;
  const {index, attributes} = mesh.geometry;
  const i = index ? index.getX(faceIndex * 3) : faceIndex * 3;
  const uv = attributes.uv;
  return materials[Math.floor(uv.getX(i) * 4) + 4 * Math.floor(uv.getY(i) * 2)] ?? null;
}
