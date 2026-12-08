import { Matrix4, Sphere, Vector3 } from "three";
import { floorAt } from "../src/route.js";
const rootInverse = new Matrix4(),
  localMesh = new Matrix4(),
  base = new Matrix4(),
  matrix = new Matrix4(),
  point = new Vector3(),
  sphere = new Sphere();
const maxFrames = 22;
// Keep at least 160 ms even at the 120 Hz attack sample rate. Each palette maps
// the source mesh into actor-local space. Reconstruct heading as an angle so
// a rapid turn cannot collapse the interpolated silhouette.
export function recordPose(actor, now) {
  if (!Number.isFinite(now)) return;
  const frames = actor.history;
  const prior = frames.at(-1);
  if (prior?.now === now) return;
  const frame =
    frames.length === maxFrames
      ? frames.shift()
      : {
          meshes: actor.meshes.map((mesh) => ({
            sphere: new Sphere(),
            palette: new Float32Array(16 * (mesh.skeleton?.bones.length ?? 1)),
          })),
        };
  frame.now = now;
  const root = actor.rig.root;
  frame.x = root.position.x;
  frame.z = root.position.z;
  frame.yaw = root.rotation.y;
  rootInverse.copy(root.matrixWorld).invert();
  actor.meshes.forEach((mesh, i) => {
    const item = frame.meshes[i];
    localMesh.multiplyMatrices(rootInverse, mesh.matrixWorld);
    if (mesh.isSkinnedMesh) {
      base.multiplyMatrices(localMesh, mesh.bindMatrixInverse);
      mesh.skeleton.bones.forEach((bone, j) => {
        matrix
          .multiplyMatrices(base, bone.matrixWorld)
          .multiply(mesh.skeleton.boneInverses[j])
          .multiply(mesh.bindMatrix);
        matrix.toArray(item.palette, j * 16);
      });
      item.sphere.copy(mesh.boundingSphere);
    } else {
      localMesh.toArray(item.palette);
      item.sphere.copy(mesh.geometry.boundingSphere);
    }
    item.sphere.applyMatrix4(localMesh);
  });
  frames.push(frame);
}
export function samplePose(frames, time) {
  if (!Number.isFinite(time) || !frames.length) return null;
  let a = frames[0],
    b = a;
  for (const next of frames) {
    b = next;
    if (b.now >= time) break;
    a = b;
  }
  const t = a === b ? 0 : Math.max(0, (time - a.now) / (b.now - a.now));
  const yaw =
    a.yaw + t * Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
  const x = a.x + t * (b.x - a.x),
    z = a.z + t * (b.z - a.z);
  return {
    a,
    b,
    t,
    x,
    y: floorAt(x, z),
    z,
    cos: Math.cos(yaw),
    sin: Math.sin(yaw),
  };
}
export function posedBounds(mesh, index, sample) {
  if (!sample)
    return sphere
      .copy(
        mesh.isSkinnedMesh ? mesh.boundingSphere : mesh.geometry.boundingSphere,
      )
      .applyMatrix4(mesh.matrixWorld);
  const a = sample.a.meshes[index].sphere,
    b = sample.b.meshes[index].sphere;
  sphere.center.lerpVectors(a.center, b.center, sample.t);
  const { x, z } = sphere.center;
  sphere.center.set(
    sample.x + x * sample.cos + z * sample.sin,
    sample.y + sphere.center.y,
    sample.z - x * sample.sin + z * sample.cos,
  );
  sphere.radius = a.radius + (b.radius - a.radius) * sample.t + 0.00001;
  return sphere;
}
export function writeVertices(mesh, surface, index, sample) {
  const { vertices, original } = surface;
  if (!sample) {
    for (let i = 0; i < original.length; i++)
      mesh
        .getVertexPosition(original[i], point)
        .applyMatrix4(mesh.matrixWorld)
        .toArray(vertices, i * 3);
    return;
  }
  const a = sample.a.meshes[index].palette,
    b = sample.b.meshes[index].palette,
    t = sample.t;
  let palette = a;
  if (a !== b && t > 0) {
    palette = surface.palette;
    if (!palette || palette.length < a.length)
      palette = surface.palette = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) palette[i] = a[i] + (b[i] - a[i]) * t;
  }
  const { position, skinWeight, skinIndex } = mesh.geometry.attributes;
  for (let i = 0; i < original.length; i++) {
    const j = original[i],
      x = position.getX(j),
      y = position.getY(j),
      z = position.getZ(j);
    let px = 0,
      py = 0,
      pz = 0;
    for (let k = 0; k < (skinIndex ? 4 : 1); k++) {
      const w = skinWeight ? skinWeight.getComponent(j, k) : 1;
      if (!w) continue;
      const n = skinIndex ? 16 * skinIndex.getComponent(j, k) : 0;
      px +=
        w *
        (x * palette[n] +
          y * palette[n + 4] +
          z * palette[n + 8] +
          palette[n + 12]);
      py +=
        w *
        (x * palette[n + 1] +
          y * palette[n + 5] +
          z * palette[n + 9] +
          palette[n + 13]);
      pz +=
        w *
        (x * palette[n + 2] +
          y * palette[n + 6] +
          z * palette[n + 10] +
          palette[n + 14]);
    }
    vertices[3 * i] = sample.x + px * sample.cos + pz * sample.sin;
    vertices[3 * i + 1] = sample.y + py;
    vertices[3 * i + 2] = sample.z - px * sample.sin + pz * sample.cos;
  }
}
