import * as T from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { SURFACE_MATERIALS } from "./solo-layout.js";

const furnishings = [
  "call-clock",
  "work-boots",
  "folding-wheelchair",
  "service-cart",
  "first-aid-case",
  "switch-cabinet",
  "steel-cot",
  "parcel-bench",
];

export const RECONSTRUCTED_MODELS = [
  "fire-door-assembly",
  "utility-cart",
  "breaker-panel",
  "bulkhead-fixture",
  "corridor-trim-kit",
];

export async function loadQuartersFurnishings(loader) {
  const pairs = await Promise.all(
    furnishings.map(async (name) => {
      const { scene } = await loader.loadAsync("assets/quarters-furnishings/" + name + ".glb");
      const bounds = new T.Box3().setFromObject(scene, true);
      const center = bounds.getCenter(new T.Vector3());
      // Photographed objects keep their measured proportions and original UVs.
      // The attachment point is the footprint centre, on the supporting surface.
      scene.position.set(-center.x, -bounds.min.y, -center.z);
      return [name, scene];
    }),
  );
  return new Map(pairs);
}

/**
 * Load all Blender 5.2 authored worn GLBs under assets/models/reconstructed/
 * and index both whole scenes and individual named hero parts (e.g. FireDoorFrame,
 * FireDoorLeaf, BulkheadLamp, FluorescentTroffer, WallGuardRail, OverheadPipeRack, etc.).
 */
export async function loadReconstructedModels(loader) {
  const map = new Map();
  await Promise.all(
    RECONSTRUCTED_MODELS.map(async (name) => {
      const { scene } = await loader.loadAsync("assets/models/reconstructed/" + name + ".glb");
      scene.updateWorldMatrix(true, true);
      map.set(name, scene);
      for (const child of scene.children) {
        if (child.name) {
          // Detach into its own clean template root while keeping authored local origin
          const part = child.clone(true);
          part.position.set(0, 0, 0);
          part.rotation.set(0, 0, 0);
          part.scale.set(1, 1, 1);
          map.set(child.name, part);
        }
      }
    }),
  );
  return map;
}

export function mountFurnishing(models, name, parent, x, y, z, yaw, scale, surface, onSolid) {
  const root = new T.Group();
  root.name = name;
  root.position.set(x, y, z);
  root.rotation.y = yaw;
  root.scale.setScalar(scale);
  root.add(models.get(name).clone(true));
  parent.add(root);
  root.updateWorldMatrix(true, true);
  const friction = SURFACE_MATERIALS[surface]?.friction ?? 0.68;
  root.traverse((mesh) => {
    if (!mesh.isMesh) return;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.layers.enable(1);
    mesh.userData.surface = surface;
    mesh.userData.friction = friction;
    if (onSolid) onSolid(mesh);
  });
  return root;
}

export function mountReconstructedPart(
  models,
  name,
  parent,
  x,
  y,
  z,
  {
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
    surface = "metal",
    castShadow = true,
    onSolid = null,
    cloneMaterials = false,
  } = {},
) {
  const template = models.get(name);
  if (!template) throw new Error("Missing reconstructed model part: " + name);
  const root = new T.Group();
  root.name = name;
  root.position.set(x, y, z);
  root.rotation.set(rx, ry, rz);
  root.scale.set(sx, sy, sz);
  const clone = template.clone(true);
  root.add(clone);
  parent.add(root);
  root.updateWorldMatrix(true, true);
  const friction = SURFACE_MATERIALS[surface]?.friction ?? 0.55;
  root.traverse((mesh) => {
    if (!mesh.isMesh) return;
    if (cloneMaterials && mesh.material) {
      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map((m) => m.clone())
        : mesh.material.clone();
    }
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.layers.enable(1);
    mesh.userData.surface = surface;
    mesh.userData.friction = friction;
    if (onSolid) onSolid(mesh);
  });
  return root;
}

// The outer strips turn down over the mattress. Discontinuous lengths of
// crosswise folds keep the centre broad and flat where someone slept.
export function drapedCloth(width, length, drop, phase = 0) {
  const cols = 29,
    rows = 36;
  const positions = [],
    uvs = [],
    colors = [],
    indices = [];
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    for (let i = 0; i <= cols; i++) {
      const u = i / cols,
        side = u * 2 - 1,
        edge = Math.max(0, (Math.abs(side) - 0.74) / 0.26);
      const end = Math.max(0, (v - 0.93) / 0.07);
      const pleat = Math.sin(v * 32 + Math.cos(side * 3.7 + phase) * 1.42 + phase);
      const seam = Math.sin(v * 19 + side * 1.8 + phase) * 0.5 + 0.5;
      const bunch = Math.exp(-((side + 0.34) ** 2) * 4.3 - (v - 0.24) ** 2 * 18);
      const fold = (0.056 * bunch + 0.018 * seam) * (1 - pleat * pleat);
      const x =
        Math.sign(side) * width * (0.5 * Math.min(Math.abs(side) / 0.74, 1) + 0.022 * Math.sin(edge * 1.8));
      const z =
        (Math.min(v, 0.93) / 0.93 - 0.5) * length +
        (v < 0.14 ? 0.024 * Math.cos(side * 4.8 + phase) * (1 - v / 0.14) : 0);
      const fall = drop * edge ** 1.15 * (0.75 + 0.23 * pleat + 0.15 * side) + drop * end * 0.26;
      positions.push(x + 0.007 * edge * pleat, fold * (1 - edge) - fall, z + 0.009 * edge * seam);
      uvs.push((u * (width + 2 * drop)) / 0.28, (v * length) / 0.28);
      const stripe = j === 4 || j === 32 ? 0.31 : j === 2 || j === 34 ? 0.12 : 0;
      colors.push(0.86 + stripe * 0.41, 0.9 + stripe * 0.22, 0.86 + stripe * 0.08);
      if (i < cols && j < rows) {
        const a = j * (cols + 1) + i,
          b = a + cols + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setIndex(indices);
  g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
  g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

export function sleptPillow(width, length, thickness, phase) {
  const nx = 22,
    nz = 16,
    layer = (nx + 1) * (nz + 1),
    p = [],
    uv = [],
    ix = [];
  for (let side = 0; side < 2; side++) {
    for (let j = 0; j <= nz; j++)
      for (let i = 0; i <= nx; i++) {
        const u = (2 * i) / nx - 1,
          v = (2 * j) / nz - 1;
        const fill = Math.max(0, (1 - u * u) * (1 - v * v)) ** 0.43;
        const crease = Math.sin(14 * u + v * 4 + phase) * Math.exp(-((v + 0.57) ** 2) * 7) * Math.abs(u) ** 2;
        const dent = Math.exp(-((u + 0.17) ** 2) * 8 - (v - 0.08) ** 2 * 11) * 0.025;
        const x = u * width * 0.5 * (1 - 0.055 * Math.abs(v) ** 4);
        const z = v * length * 0.5 * (1 - 0.105 * Math.abs(u) ** 4) + 0.013 * (u + 0.25) ** 2;
        const y = side ? -0.004 - fill * thickness * 0.36 : 0.004 + fill * (thickness * 0.69 - dent) + 0.014 * crease;
        p.push(x, y, z);
        uv.push(((u + 1) * width) / 0.48, ((v + 1) * length) / 0.48);
        const a = side * layer + j * (nx + 1) + i,
          b = a + nx + 1;
        if (i < nx && j < nz) {
          if (side) ix.push(a, a + 1, b, b, a + 1, b + 1);
          else ix.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
  }
  const edges = [];
  for (let i = 0; i < nx; i++) edges.push([i, i + 1], [nz * (nx + 1) + i + 1, nz * (nx + 1) + i]);
  for (let j = 0; j < nz; j++)
    edges.push([(j + 1) * (nx + 1), j * (nx + 1)], [j * (nx + 1) + nx, (j + 1) * (nx + 1) + nx]);
  for (const [a, b] of edges) ix.push(a, b, a + layer, a + layer, b, b + layer);
  const g = new T.BufferGeometry();
  g.setIndex(ix);
  g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

export function dressFireDoor(leaf, door, steel, enamel, rubber) {
  const batches = new Map();
  const front = door.d / 2;
  const V = (x, y, z) => new T.Vector3(x, y, z);
  const identity = new T.Quaternion(),
    unit = V(1, 1, 1),
    up = V(0, 1, 0);
  function add(mat, geom, center, rotation = identity) {
    geom.applyMatrix4(new T.Matrix4().compose(center, rotation, unit));
    if (!batches.has(mat)) batches.set(mat, []);
    batches.get(mat).push(geom);
  }
  function block(mat, x, y, z, w, h, d) {
    add(mat, new T.BoxGeometry(w, h, d), V(x, y, z));
  }
  function tube(mat, a, b, r) {
    const dir = b.clone().sub(a);
    add(
      mat,
      new T.CylinderGeometry(r, r, dir.length(), 12),
      a.clone().lerp(b, 0.5),
      new T.Quaternion().setFromUnitVectors(up, dir.normalize()),
    );
  }
  for (const x of [-door.w + 0.26, -0.26]) {
    block(enamel, x, 1.015, front + 0.012, 0.13, 0.17, 0.025);
    tube(steel, V(x, 1.015, front + 0.025), V(x + 0.022, 1.045, front + 0.097), 0.021);
    for (const dy of [-0.056, 0.059])
      tube(steel, V(x - 0.033, 1.015 + dy, front + 0.025), V(x - 0.033, 1.015 + dy, front + 0.029), 0.007);
  }
  tube(steel, V(-door.w + 0.26, 1.045, front + 0.098), V(-0.235, 1.045, front + 0.098), 0.025);
  block(rubber, -door.w / 2, 1.044, front + 0.102, door.w * 0.48, 0.061, 0.062);
  block(enamel, -0.31, door.h - 0.158, front + 0.039, 0.34, 0.082, 0.075);
  tube(steel, V(-0.28, door.h - 0.112, front + 0.047), V(-0.48, door.h - 0.06, front + 0.102), 0.009);
  tube(steel, V(-0.48, door.h - 0.06, front + 0.102), V(-0.61, door.h - 0.027, front + 0.04), 0.009);
  for (const y of [0.33, 1.14, door.h - 0.21]) {
    block(enamel, -0.039, y, front + 0.003, 0.074, 0.115, 0.009);
    tube(steel, V(-0.006, y - 0.064, front + 0.008), V(-0.006, y + 0.064, front + 0.008), 0.014);
  }
  for (const [mat, geos] of batches) {
    const batch = new T.Mesh(mergeGeometries(geos), mat);
    batch.castShadow = batch.receiveShadow = true;
    leaf.add(batch);
    for (const geo of geos) geo.dispose();
  }
}
