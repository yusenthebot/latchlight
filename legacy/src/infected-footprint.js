// One ground draw per infected. On stairs each strip belongs to a visible tread.
import * as T from "three/webgpu";
import { floorAt, STAIRS } from "./route.js";

const factoryPlates = [];
const tread = (STAIRS.near - STAIRS.far) / STAIRS.steps;
const addPlate = (left, right, back, front, y, flight = 0) =>
  factoryPlates.push({ left, right, back, front, y, flight });
// Match the top faces in world.js. Where treads overlap, the higher one receives the shade.
addPlate(-2.175, 2.175, -14.2, 6, 0);
addPlate(-2.08, 0.02, STAIRS.near + 0.006, -14.2, 0);
addPlate(0.01, 2.03, STAIRS.near + 0.006, -14.2, 2 * STAIRS.rise);
addPlate(-2.05, 0, -22, STAIRS.far, STAIRS.rise);
addPlate(0, 2.05, -22, STAIRS.far - 0.006, STAIRS.rise);
for (let i = 0; i < STAIRS.steps; i++) {
  const front = STAIRS.near - i * tread,
    back = front - tread;
  addPlate(
    -2.035,
    -0.045,
    i === STAIRS.steps - 1 ? STAIRS.far : back + 0.006,
    front + 0.006,
    (STAIRS.rise * (i + 1)) / STAIRS.steps,
    -1,
  );
  addPlate(
    0.045,
    2.035,
    back - 0.006,
    i === 0 ? front + 0.006 : front - 0.006,
    STAIRS.rise * (2 - i / STAIRS.steps),
    1,
  );
}

export function infectedFootprint(root, head, chest, soles, material, terrain = null) {
  const plates = terrain?.plates ?? factoryPlates;
  const baseHeight = terrain?.floorAt ?? floorAt;
  const geometry = new T.BufferGeometry();
  const positions = new T.Float32BufferAttribute(
    new Float32Array(12 * plates.length),
    3,
  ).setUsage(T.DynamicDrawUsage);
  const uvs = new T.Float32BufferAttribute(
    new Float32Array(8 * plates.length),
    2,
  ).setUsage(T.DynamicDrawUsage);
  const colors = new T.Float32BufferAttribute(
    new Float32Array(16 * plates.length).fill(1),
    4,
  ).setUsage(T.DynamicDrawUsage);
  const indices = [];
  for (let i = 0; i < plates.length; i++) {
    const n = i * 4;
    indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  geometry.setAttribute("position", positions);
  geometry.setAttribute("uv", uvs);
  geometry.setAttribute("color", colors);
  geometry.setIndex(indices);
  geometry.setDrawRange(0, 0);
  const mesh = new T.Mesh(geometry, material);
  mesh.name = "Infected contact shadow";
  geometry.boundingSphere = new T.Sphere();
  root.add(mesh);
  const foot = new T.Vector3(),
    shoulder = new T.Vector3(),
    point = new T.Vector3();
  const origin = new T.Vector3();

  function update() {
    origin.setFromMatrixPosition(root.matrixWorld);
    foot.set(0, 0, 0);
    for (const bone of soles)
      foot.add(point.setFromMatrixPosition(bone.matrixWorld));
    if (soles.length) foot.divideScalar(soles.length);
    else foot.copy(origin);
    shoulder.setFromMatrixPosition((chest || root).matrixWorld);
    if (head)
      shoulder.lerp(point.setFromMatrixPosition(head.matrixWorld), 0.45);
    const base = baseHeight(origin.x, origin.z, origin.y);
    const lean = 1 - T.MathUtils.smoothstep(shoulder.y - origin.y, 0.24, 1.2);
    let dx = (shoulder.x - foot.x) * lean,
      dz = (shoulder.z - foot.z) * lean;
    const upperX = foot.x + dx;
    const upperY = T.MathUtils.lerp(foot.y, shoulder.y, lean);
    const length = Math.hypot(dx, dz);
    const cx = foot.x + dx * 0.54,
      cz = foot.z + dz * 0.54;
    const sin = Math.sin(root.rotation.y),
      cos = Math.cos(root.rotation.y);
    if (length < 0.025) {
      dx = sin;
      dz = cos;
    } else {
      dx /= length;
      dz /= length;
    }
    const halfLength = 0.4 + length * 0.51,
      halfWidth = 0.45;
    const extentX = Math.abs(dx) * halfLength + Math.abs(dz) * halfWidth;
    const extentZ = Math.abs(dz) * halfLength + Math.abs(dx) * halfWidth;
    const xmin = cx - extentX,
      xmax = cx + extentX,
      zmin = cz - extentZ,
      zmax = cz + extentZ;
    let vertices = 0;
    function corner(x, z, y) {
      const rx = x - origin.x,
        rz = z - origin.z;
      positions.setXYZ(
        vertices,
        cos * rx - sin * rz,
        y - base + 0.006,
        sin * rx + cos * rz,
      );
      const along = (x - foot.x) * dx + (z - foot.z) * dz;
      const t = length > 0.025 ? T.MathUtils.clamp(along / length, 0, 1) : 0;
      const gap = T.MathUtils.lerp(foot.y, upperY, t) - (origin.y + y - base);
      colors.setW(vertices, 1 - T.MathUtils.smoothstep(gap, 0.12, 0.67));
      uvs.setXY(
        vertices,
        0.5 + ((x - cx) * dz - (z - cz) * dx) / (2 * halfWidth),
        0.5 + ((x - cx) * dx + (z - cz) * dz) / (2 * halfLength),
      );
      vertices++;
    }
    function quad(left, right, back, front, y) {
      corner(left, back, y);
      corner(left, front, y);
      corner(right, front, y);
      corner(right, back, y);
    }
    const flat = terrain ? !terrain.nearStairs(origin.x, origin.z, Math.max(extentX,extentZ)) :
      zmax < -22 || zmin >= -14.2 || Math.abs(origin.x) > 2.1;
    if (flat) {
      quad(xmin, xmax, zmin, zmax, base);
    } else {
      for (const p of plates) {
        if (Math.abs(p.y - base) > 0.72) continue;
        if (
          p.flight &&
          p.flight * origin.x < 0 &&
          (Math.max(p.flight * foot.x, p.flight * upperX) < 0.045 ||
            p.y + origin.y - base > Math.max(foot.y, upperY) + 0.08)
        )
          continue;
        const left = Math.max(xmin, p.left),
          right = Math.min(xmax, p.right);
        const back = Math.max(zmin, p.back),
          front = Math.min(zmax, p.front);
        if (left < right && back < front) quad(left, right, back, front, p.y);
      }
    }
    const rx = cx - origin.x,
      rz = cz - origin.z;
    geometry.boundingSphere.center.set(
      cos * rx - sin * rz,
      0,
      sin * rx + cos * rz,
    );
    geometry.boundingSphere.radius = Math.hypot(extentX, extentZ, 0.73);
    geometry.setDrawRange(0, (vertices / 4) * 6);
    positions.clearUpdateRanges();
    positions.addUpdateRange(0, vertices * 3);
    positions.needsUpdate = true;
    colors.clearUpdateRanges();
    colors.addUpdateRange(0, vertices * 4);
    colors.needsUpdate = true;
    uvs.clearUpdateRanges();
    uvs.addUpdateRange(0, vertices * 2);
    uvs.needsUpdate = true;
  }
  return { mesh, update };
}
