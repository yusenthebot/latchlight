// Bake host collision from the same authored meshes, poses and wagon sockets as the client.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { Group } from "three";
import { geometryGLTF } from "./infected-rigs.mjs";
import { YARD_OFFSET, yardLayout, yardSurface } from "../src/yard.js";

const [level, wagon] = await Promise.all(["yard/yard.glb", "yard/wagon.glb"].map(geometryGLTF));
const assembly = new Group();
assembly.position.x = YARD_OFFSET;
assembly.add(level.scene);
for (const socket of yardLayout.sockets) {
  const car = wagon.scene.clone(true);
  car.position.fromArray(socket.translation);
  car.rotation.y = socket.yaw;
  assembly.add(car);
}
assembly.updateMatrixWorld(true);

const byGeometry = new Map(), shapes = [], instances = [];
const encode = typed => Buffer.from(typed.buffer,typed.byteOffset,typed.byteLength).toString("base64");
assembly.traverse(mesh => {
  if (!mesh.isMesh || mesh.userData.replace_with_wagon) return;
  const geometry = mesh.geometry;
  if (!byGeometry.has(geometry)) {
    const p = geometry.getAttribute("position"), xyz = new Float32Array(p.count * 3);
    for (let i=0; i<p.count; i++) {
      xyz[3*i] = p.getX(i);
      xyz[3*i+1] = p.getY(i);
      xyz[3*i+2] = p.getZ(i);
    }
    byGeometry.set(geometry, shapes.length);
    shapes.push({xyz:encode(xyz),index:geometry.index ? encode(Uint32Array.from(geometry.index.array)) : null});
  }
  instances.push({shape:byGeometry.get(geometry),matrix:mesh.matrixWorld.toArray(),surface:yardSurface(mesh.name)});
});
const sources = {};
for (const name of ["assets/yard/yard.glb","assets/yard/wagon.glb","src/yard-layout.json"]) {
  const bytes = readFileSync(new URL("../"+name,import.meta.url));
  sources[name] = createHash("sha256").update(bytes).digest("hex");
}
writeFileSync(new URL("./yard-collision.gz",import.meta.url),gzipSync(JSON.stringify({sources,shapes,instances}),{level:9}));
console.log("Yard collision:", shapes.length, "shapes,", instances.length, "instances");
