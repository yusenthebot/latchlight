// Render vertices separated only by a UV seam or face normal deform identically.
const cache = new WeakMap();
export function skinTopology(g) {
  if (cache.has(g)) return cache.get(g);
  const { position, skinIndex, skinWeight } = g.attributes,
    unique = new Map(),
    original = [],
    remap = [];
  // UV splits and per-face normals duplicate skinned positions. Intersect the
  // same triangles, evaluating each distinct set of skin weights only once.
  for (let i = 0; i < position.count; i++) {
    const key = [position.getX(i), position.getY(i), position.getZ(i)];
    for (let k = 0; skinIndex && k < 4; k++)
      key.push(skinIndex.getComponent(i, k), skinWeight.getComponent(i, k));
    const label = key.join(",");
    let slot = unique.get(label);
    if (slot === undefined) {
      slot = original.length;
      unique.set(label, slot);
      original.push(i);
    }
    remap.push(slot);
  }
  const triangles = g.index
    ? Uint32Array.from(g.index.array, (i) => remap[i])
    : Uint32Array.from(remap);
  const topology = { original, triangles };
  cache.set(g, topology);
  return topology;
}
