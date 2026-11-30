import { Vector3 } from "three/webgpu";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { floorAt } from "../src/route.js";

// Measure every deformed skin vertex independently of the runtime support probes.
export function surfaceGap(avatar, height = floorAt) {
  const vertex = new Vector3();
  let gap = Infinity;
  avatar.root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const count = mesh.geometry.attributes.position.count;
    for (let i = 0; i < count; i++) {
      mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld);
      gap = Math.min(gap, vertex.y - height(vertex.x, vertex.z));
    }
  });
  return gap;
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const rows = [];
  for (const [label, folder] of [
    ["previous", process.argv[2]],
    ["current", "."],
  ]) {
    if (!folder) continue;
    const { makeInfected } = await import(
      pathToFileURL(resolve(folder, "src/infected.js"))
    );
    for (let id = 0; id < 6; id++) {
      const actor = makeInfected(infectionRigs[id % 2], id);
      actor.root.position.set(1, 0, -4);
      actor.root.rotation.y = id * 0.55;
      actor.update(1 / 60, { down: false, speed: 1 });
      const contacts = [];
      for (let frame = 0; frame <= 96; frame++) {
        const age = frame / 60;
        const point = actor.update(1 / 60, {
          down: true,
          speed: 0,
          fallAge: age,
        });
        if (point) contacts.push({ age, point: point.toArray() });
      }
      rows.push({ label, id, finalGapMeters: surfaceGap(actor), contacts });
    }
  }
  console.log(JSON.stringify(rows, null, 2));
}
