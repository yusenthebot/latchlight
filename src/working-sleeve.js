import { BufferGeometry } from "three/webgpu";

// Keep the original inspector's weighted sleeve and glove for the bodycam view.
export function isolateWorkingSleeve(body) {
  const parts = [];
  body.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const source = mesh.geometry;
    const joints = source.getAttribute("skinIndex");
    const weights = source.getAttribute("skinWeight");
    const left = new Set(
      mesh.skeleton.bones.flatMap((b, i) =>
        ["LeftArm", "LeftForeArm", "LeftHand"].includes(b.name) ? [i] : [],
      ),
    );
    const armVertex = (i) => {
      for (let k = 0; k < 4; k++)
        if (
          weights.getComponent(i, k) > 0.5 &&
          left.has(joints.getComponent(i, k))
        )
          return true;
      return false;
    };
    const index = source.getIndex(),
      count = index?.count ?? joints.count;
    const kept = [];
    for (let k = 0; k < count; k += 3) {
      const a = index ? index.getX(k) : k,
        b = index ? index.getX(k + 1) : k + 1,
        c = index ? index.getX(k + 2) : k + 2;
      if (armVertex(a) && armVertex(b) && armVertex(c)) kept.push(a, b, c);
    }
    const part = {mesh, original:source, originalVisible:mesh.visible, sleeve:null};
    parts.push(part);
    mesh.visible = kept.length > 0;
    if (!mesh.visible) return;
    const sleeve = new BufferGeometry();
    for (const [name, attribute] of Object.entries(source.attributes))
      sleeve.setAttribute(name, attribute);
    sleeve.setIndex(kept);
    part.sleeve = mesh.geometry = sleeve;
  });
  let full = false;
  return (showFull) => {
    if (showFull === full) return;
    full = showFull;
    for (const {mesh, original, originalVisible, sleeve} of parts) {
      mesh.geometry = full ? original : sleeve ?? original;
      mesh.visible = originalVisible && (full || !!sleeve);
    }
  };
}
