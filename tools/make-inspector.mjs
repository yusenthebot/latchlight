// Editable pattern for the factory inspection crew. All coordinates are in metres in bind space.
import * as T from "three";
import {
  mergeGeometries,
  mergeVertices,
} from "three/addons/utils/BufferGeometryUtils.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { writeFile } from "node:fs/promises";
import { inspectionClips } from "./inspection-motion.mjs";
import { weaveGLB } from "./inspection-weave.mjs";

const scene = new T.Scene(),
  bones = [],
  joints = new Map(),
  pieces = new Map();
function joint(name, parent, x, y, z) {
  const bone = new T.Bone();
  bone.name = name;
  const base = parent ? joints.get(parent).position : new T.Vector3();
  const position = new T.Vector3(x, y, z);
  bone.position.copy(position).sub(base);
  (parent ? joints.get(parent).bone : scene).add(bone);
  joints.set(name, { bone, position, index: bones.length });
  bones.push(bone);
}
joint("Hips", null, 0, 0.92, 0);
joint("Spine2", "Hips", 0, 1.34, 0);
joint("Head", "Spine2", 0, 1.59, 0);
for (const [name, s] of [
  ["Right", -1],
  ["Left", 1],
]) {
  joint(name + "UpLeg", "Hips", s * 0.106, 0.92, 0);
  joint(name + "Leg", name + "UpLeg", s * 0.106, 0.5, 0);
  joint(name + "Foot", name + "Leg", s * 0.106, 0.08, 0);
  joint(name + "Arm", "Spine2", s * 0.208, 1.452, 0);
  joint(name + "ForeArm", name + "Arm", s * 0.226, 1.125, 0);
  joint(name + "Hand", name + "ForeArm", s * 0.231, 0.823, 0.012);
}
scene.updateMatrixWorld(true);
const skin = new T.Skeleton(bones);
function material(name, color, roughness, metalness = 0) {
  const mat = new T.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    vertexColors: true,
  });
  mat.name = name;
  return mat;
}
const coat = material("waxed canvas", 0x966e4d, 0.89),
  trouser = material("work twill", 0x525953, 0.93),
  lining = material("canvas reinforcement", 0x4b4941, 0.88),
  web = material("webbing", 0x373b35, 0.94),
  rubber = material("moulded rubber", 0x292c2b, 0.76),
  shell = material("helmet enamel", 0xc2aa79, 0.47, 0.16),
  trim = material("retroreflective piping", 0xc9c5a1, 0.48, 0.18),
  metal = material("brushed hardware", 0x888c83, 0.36, 0.7),
  lens = material("smoked visor", 0x324245, 0.17, 0.47),
  leather = material("boot leather", 0x3c332e, 0.76),
  black = material("filter grille", 0x181b1a, 0.82);
function add(geom, mat, name, blend) {
  const g = geom.index ? geom.toNonIndexed() : geom,
    attr = g.attributes.position;
  const colors = [],
    indices = [],
    weights = [];
  for (let i = 0; i < attr.count; i++) {
    const x = attr.getX(i),
      y = attr.getY(i),
      z = attr.getZ(i);
    const v =
      0.91 +
      0.045 * Math.sin(48 * y + Math.sin(x * 33 + z * 22)) +
      0.025 * Math.sin(21 * x + 15 * z);
    const dirt =
      Math.sin(19 * x + 4 * Math.sin(10 * z + y * 7)) *
      Math.sin(y * 23 + z * 21);
    const patina =
      Math.max(0, dirt - 0.2) * (mat === coat || mat === trouser ? 0.26 : 0.08);
    colors.push(v - patina, v - patina * 0.95, v - patina * 0.8);
    const second = blend ? T.MathUtils.smoothstep(y, blend.low, blend.high) : 0;
    indices.push(
      joints.get(name).index,
      blend ? joints.get(blend.name).index : 0,
      0,
      0,
    );
    weights.push(1 - second, second, 0, 0);
  }
  g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  g.setAttribute("skinIndex", new T.Uint16BufferAttribute(indices, 4));
  g.setAttribute("skinWeight", new T.Float32BufferAttribute(weights, 4));
  if (!pieces.has(mat)) pieces.set(mat, []);
  pieces.get(mat).push(g);
}
function form(mat, bone, center, scale, angle = [0, 0, 0], round = false) {
  const extent = Math.max(...scale);
  const slices = extent < 0.04 ? 10 : extent < 0.09 ? 14 : 24;
  const g = round
    ? new RoundedBoxGeometry(1, 1, 1, extent > 0.19 ? 2 : 1, 0.14)
    : new T.SphereGeometry(1, slices, Math.round(slices * 0.6));
  const m = new T.Matrix4().compose(
    new T.Vector3(...center),
    new T.Quaternion().setFromEuler(new T.Euler(...angle)),
    new T.Vector3(...scale),
  );
  add(g.applyMatrix4(m), mat, bone);
}
function line(mat, bone, points, radius) {
  const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
  add(
    new T.TubeGeometry(path, Math.max(points.length * 2, 6), radius, 5),
    mat,
    bone,
  );
}
// Tailored elliptical sections. Rows specify height, half-width, depth, and optional forward offset.
function pattern(mat, bone, cx, rows, blend, wrinkle = 0) {
  const p = [],
    uv = [],
    idx = [],
    sides = 28;
  for (let i = 0; i < rows.length; i++) {
    const [y, w, d, z = 0] = rows[i];
    for (let j = 0; j <= sides; j++) {
      const a = (j * Math.PI * 2) / sides,
        fold =
          wrinkle * (Math.sin(5 * a + 31 * y) + 0.5 * Math.sin(9 * a - 49 * y));
      p.push(cx + Math.sin(a) * (w + fold), y, z + Math.cos(a) * (d + fold));
      uv.push((j / sides) * 2, (y - rows[0][0]) * 4);
      const k = i * (sides + 1) + j;
      if (i && j)
        idx.push(k - sides - 2, k - sides - 1, k, k - sides - 2, k, k - 1);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  add(g, mat, bone, blend);
}
const chestBlend = { low: 1.05, high: 1.3, name: "Spine2" };
form(trouser, "Hips", [0, 0.889, -0.006], [0.187, 0.103, 0.126]);
pattern(
  coat,
  "Hips",
  0,
  [
    [0.894, 0.196, 0.125],
    [0.903, 0.204, 0.131],
    [0.914, 0.201, 0.13],
    [0.925, 0.194, 0.122],
    [0.961, 0.193, 0.122],
    [1.0, 0.182, 0.119],
    [1.035, 0.178, 0.127],
    [1.08, 0.17, 0.119],
    [1.13, 0.182, 0.134],
    [1.18, 0.186, 0.129],
    [1.27, 0.204, 0.135],
    [1.36, 0.218, 0.144],
    [1.425, 0.225, 0.122],
    [1.468, 0.203, 0.105],
    [1.5, 0.124, 0.099],
    [1.515, 0.08, 0.077],
  ],
  chestBlend,
  0.0029,
);
pattern(web, "Hips", 0, [
  [0.946, 0.195, 0.133],
  [0.957, 0.196, 0.133],
  [0.986, 0.19, 0.13],
  [0.993, 0.19, 0.128],
]);
form(metal, "Hips", [0, 0.972, 0.136], [0.053, 0.031, 0.009], [0, 0, 0], true);
pattern(lining, "Spine2", 0, [
  [1.47, 0.135, 0.107],
  [1.505, 0.121, 0.103],
  [1.542, 0.112, 0.098],
  [1.551, 0.109, 0.094],
]);
// Visible seams, front fastening, shoulder webbing and utility pockets.
line(
  metal,
  "Spine2",
  [
    [0, 1.17, 0.135],
    [0, 1.33, 0.146],
    [0, 1.435, 0.12],
    [0, 1.493, 0.097],
  ],
  0.0035,
);
for (const s of [-1, 1]) {
  line(
    web,
    "Spine2",
    [
      [s * 0.123, 1.15, 0.106],
      [s * 0.151, 1.33, 0.105],
      [s * 0.148, 1.433, 0.09],
      [s * 0.14, 1.485, 0],
      [s * 0.139, 1.443, -0.087],
      [s * 0.125, 1.2, -0.109],
    ],
    0.02,
  );
  form(
    lining,
    "Spine2",
    [s * 0.082, 1.319, 0.138],
    [0.112, 0.099, 0.027],
    [0, s * 0.23, s * 0.035],
    true,
  );
  form(
    coat,
    "Spine2",
    [s * 0.084, 1.346, 0.154],
    [0.116, 0.043, 0.012],
    [0, s * 0.23, s * 0.035],
    true,
  );
  form(metal, "Spine2", [s * 0.086, 1.34, 0.164], [0.005, 0.005, 0.002]);
  form(
    web,
    "Hips",
    [s * 0.18, 0.962, 0.06],
    [0.064, 0.107, 0.064],
    [0, s * 0.38, 0],
    true,
  );
}
// Reinforced lower patch pockets attach at the pelvis so they fold with the jacket hem.
for (const s of [-1, 1]) {
  form(
    coat,
    "Hips",
    [s * 0.108, 1.047, 0.103],
    [0.112, 0.111, 0.022],
    [0, s * 0.46, s * 0.045],
    true,
  );
  form(
    lining,
    "Hips",
    [s * 0.11, 1.089, 0.111],
    [0.111, 0.014, 0.013],
    [0, s * 0.46, s * 0.045],
    true,
  );
  line(
    web,
    "Spine2",
    [
      [s * 0.192, 1.384, 0.075],
      [s * 0.18, 1.425, 0.078],
      [s * 0.15, 1.456, 0.079],
      [s * 0.113, 1.483, 0.073],
    ],
    0.003,
  );
  form(
    trim,
    "Spine2",
    [s * 0.081, 1.389, 0.134],
    [0.078, 0.014, 0.008],
    [0, s * 0.24, 0],
    true,
  );
}
form(
  coat,
  "Spine2",
  [0.014, 1.336, 0.145],
  [0.023, 0.25, 0.01],
  [-0.065, 0.05, 0],
  true,
);
for (const y of [1.236, 1.298, 1.363, 1.414])
  form(metal, "Spine2", [0.015, y, 0.153], [0.0036, 0.0036, 0.0024]);
form(
  web,
  "Spine2",
  [0, 1.277, -0.135],
  [0.239, 0.281, 0.1],
  [-0.06, 0, 0],
  true,
);
form(
  lining,
  "Spine2",
  [0, 1.29, -0.192],
  [0.19, 0.198, 0.028],
  [-0.06, 0, 0],
  true,
);
form(trim, "Spine2", [0, 1.35, -0.208], [0.145, 0.018, 0.004], [0, 0, 0], true);
form(
  rubber,
  "Spine2",
  [-0.135, 1.398, 0.115],
  [0.058, 0.084, 0.036],
  [0, -0.25, -0.08],
  true,
);
line(
  rubber,
  "Spine2",
  [
    [-0.15, 1.42, 0.11],
    [-0.16, 1.46, 0.102],
    [-0.173, 1.51, 0.087],
  ],
  0.0055,
);
for (let i = 0; i < 4; i++)
  form(
    metal,
    "Spine2",
    [-0.135, 1.38 + i * 0.008, 0.135],
    [0.036, 0.002, 0.004],
    [0, -0.25, -0.08],
    true,
  );
// Hood, tinted eye shield, helmet liner and rolled brim. The mask is sealed around the jaw.
form(rubber, "Head", [0, 1.607, 0], [0.103, 0.132, 0.094]);
form(rubber, "Head", [0, 1.635, 0.061], [0.112, 0.075, 0.062]);
form(lens, "Head", [0, 1.645, 0.075], [0.108, 0.052, 0.059]);
form(rubber, "Head", [0, 1.577, 0.09], [0.075, 0.061, 0.062]);
form(lining, "Head", [0, 1.565, 0.13], [0.054, 0.044, 0.029]);
for (const s of [-1, 1]) {
  form(rubber, "Head", [s * 0.074, 1.568, 0.102], [0.047, 0.042, 0.043]);
  form(metal, "Head", [s * 0.089, 1.567, 0.127], [0.034, 0.034, 0.022]);
  form(black, "Head", [s * 0.093, 1.567, 0.14], [0.029, 0.029, 0.014]);
  for (let k = -2; k <= 2; k++)
    form(
      rubber,
      "Head",
      [s * 0.093, 1.568 + k * 0.008, 0.154],
      [0.042 - Math.abs(k) * 0.006, 0.003, 0.004],
      [0, s * 0.35, 0],
      true,
    );
}
pattern(shell, "Head", 0, [
  [1.666, 0.108, 0.109],
  [1.68, 0.119, 0.119],
  [1.707, 0.118, 0.118],
  [1.735, 0.109, 0.111],
  [1.756, 0.091, 0.097],
  [1.776, 0.061, 0.07],
  [1.785, 0.003, 0.008],
]);
form(shell, "Head", [0, 1.676, 0.018], [0.139, 0.013, 0.151], [-0.035, 0, 0]);
for (const s of [-1, 1]) {
  line(
    shell,
    "Head",
    [
      [s * 0.054, 1.702, -0.111],
      [s * 0.041, 1.749, -0.092],
      [s * 0.029, 1.778, -0.045],
      [s * 0.026, 1.784, 0.014],
      [s * 0.036, 1.769, 0.064],
      [s * 0.047, 1.735, 0.1],
    ],
    0.0042,
  );
  form(rubber, "Head", [s * 0.11, 1.639, -0.012], [0.019, 0.05, 0.044]);
  form(shell, "Head", [s * 0.125, 1.64, -0.014], [0.013, 0.036, 0.035]);
}
pattern(rubber, "Head", 0, [
  [1.68, 0.12, 0.121],
  [1.695, 0.12, 0.121],
]);
form(
  rubber,
  "Head",
  [0, 1.702, 0.12],
  [0.057, 0.036, 0.021],
  [-0.08, 0, 0],
  true,
);
form(
  trim,
  "Head",
  [0, 1.702, 0.134],
  [0.038, 0.021, 0.005],
  [-0.08, 0, 0],
  true,
);
for (const [name, s] of [
  ["Right", -1],
  ["Left", 1],
]) {
  const x = s * 0.106,
    arm = s * 0.222,
    upper = name + "UpLeg",
    shin = name + "Leg",
    foot = name + "Foot",
    sleeve = name + "Arm",
    elbow = name + "ForeArm",
    hand = name + "Hand";
  pattern(
    trouser,
    shin,
    x,
    [
      [0.171, 0.062, 0.064],
      [0.18, 0.074, 0.069],
      [0.212, 0.067, 0.074],
      [0.24, 0.074, 0.07],
      [0.292, 0.069, 0.069],
      [0.335, 0.078, 0.082],
      [0.4, 0.072, 0.08],
      [0.444, 0.075, 0.075],
      [0.47, 0.077, 0.073],
      [0.493, 0.078, 0.081],
      [0.519, 0.08, 0.085],
      [0.55, 0.084, 0.083],
      [0.588, 0.088, 0.09],
      [0.66, 0.094, 0.094],
      [0.75, 0.101, 0.102],
      [0.838, 0.102, 0.11],
      [0.897, 0.105, 0.112],
      [0.927, 0.095, 0.098],
    ],
    { name: upper, low: 0.453, high: 0.55 },
    0.0025,
  );
  form(lining, shin, [x, 0.454, 0.064], [0.063, 0.084, 0.027], [-0.08, 0, 0]);
  form(
    trouser,
    upper,
    [x + s * 0.083, 0.678, -0.002],
    [0.046, 0.147, 0.12],
    [0, 0, s * 0.04],
    true,
  );
  form(
    lining,
    upper,
    [x + s * 0.103, 0.726, -0.003],
    [0.014, 0.045, 0.128],
    [0, 0, s * 0.04],
    true,
  );
  pattern(leather, foot, x, [
    [0.057, 0.071, 0.094, 0.021],
    [0.115, 0.072, 0.09, 0.015],
    [0.163, 0.066, 0.076],
    [0.203, 0.064, 0.065],
    [0.215, 0.06, 0.063],
  ]);
  form(
    rubber,
    foot,
    [x, 0.034, 0.04],
    [0.146, 0.048, 0.267],
    [-0.015, 0, 0],
    true,
  );
  form(leather, foot, [x, 0.082, 0.064], [0.073, 0.056, 0.124], [-0.19, 0, 0]);
  for (let k = 0; k < 4; k++)
    line(
      web,
      foot,
      [
        [x - 0.031, 0.111 + k * 0.014, 0.123 - k * 0.016],
        [x, 0.123 + k * 0.014, 0.122 - k * 0.016],
        [x + 0.032, 0.112 + k * 0.014, 0.111 - k * 0.016],
      ],
      0.003,
    );
  pattern(
    coat,
    elbow,
    arm,
    [
      [0.834, 0.041, 0.042],
      [0.85, 0.052, 0.056],
      [0.874, 0.057, 0.061],
      [0.895, 0.051, 0.055],
      [0.932, 0.059, 0.065],
      [0.958, 0.063, 0.067],
      [0.988, 0.061, 0.064],
      [1.024, 0.066, 0.069],
      [1.055, 0.067, 0.069],
      [1.094, 0.064, 0.067],
      [1.12, 0.068, 0.066],
      [1.15, 0.064, 0.068],
      [1.187, 0.068, 0.071],
      [1.248, 0.077, 0.074],
      [1.32, 0.08, 0.08],
      [1.378, 0.083, 0.087],
      [1.423, 0.085, 0.088],
      [1.45, 0.077, 0.075],
      [1.477, 0.056, 0.058],
      [1.489, 0.018, 0.022],
    ],
    { name: sleeve, low: 1.08, high: 1.166 },
    0.0018,
  );
  pattern(trim, sleeve, arm, [
    [1.264, 0.08, 0.078],
    [1.284, 0.081, 0.08],
  ]);
  pattern(web, elbow, arm, [
    [0.841, 0.054, 0.057],
    [0.862, 0.055, 0.057],
  ]);
  form(coat, sleeve, [arm - s * 0.014, 1.428, 0], [0.087, 0.073, 0.085]);
  line(
    lining,
    elbow,
    [
      [arm + s * 0.05, 0.883, -0.008],
      [arm + s * 0.06, 0.975, -0.016],
      [arm + s * 0.062, 1.06, -0.022],
    ],
    0.0026,
  );
  form(
    coat,
    sleeve,
    [arm + s * 0.073, 1.341, -0.005],
    [0.018, 0.07, 0.079],
    [0, 0, s * 0.1],
    true,
  );
  form(
    web,
    sleeve,
    [arm + s * 0.083, 1.36, 0],
    [0.007, 0.021, 0.061],
    [0, 0, s * 0.1],
    true,
  );
  form(lining, elbow, [arm, 1.071, -0.054], [0.047, 0.077, 0.021]);
  form(rubber, hand, [s * 0.231, 0.807, 0.015], [0.042, 0.053, 0.034]);
  for (let k = 0; k < 4; k++)
    form(
      rubber,
      hand,
      [s * (0.207 + 0.014 * k), 0.763 + Math.abs(1.5 - k) * 0.004, 0.024],
      [0.0095, 0.03, 0.012],
      [-0.34, 0, 0],
    );
  form(
    rubber,
    hand,
    [s * 0.201, 0.789, 0.04],
    [0.014, 0.031, 0.015],
    [-0.52, 0, -s * 0.24],
  );
}
for (const [mat, arr] of pieces) {
  const mesh = new T.SkinnedMesh(
    mergeVertices(mergeGeometries(arr), 0.00001),
    mat,
  );
  mesh.name = mat.name.replaceAll(" ", "_");
  mesh.bind(skin);
  scene.add(mesh);
}
scene.name = "Factory inspection crew";
scene.userData = {
  creator: "Latchlight",
  design: "Original factory inspection suit and motion",
};
class BufferReader {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((value) => {
      this.result = value;
      this.onloadend();
    });
  }
}
globalThis.FileReader = BufferReader;
// Settle the actual clothing against the floor throughout each fall, including the bent arm.
const animations = inspectionClips();
for (const clip of animations.filter((clip) => clip.name.startsWith("death"))) {
  const mixer = new T.AnimationMixer(scene),
    action = mixer.clipAction(clip);
  action.setLoop(T.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  const track = clip.tracks.find((track) => track.name === "Hips.position"),
    offset = [],
    v = new T.Vector3();
  for (const time of track.times) {
    mixer.setTime(time);
    scene.updateMatrixWorld(true);
    skin.update();
    let lowest = Infinity;
    for (const mesh of scene.children.filter((m) => m.isSkinnedMesh)) {
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        lowest = Math.min(lowest, mesh.getVertexPosition(i, v).y);
      }
    }
    offset.push(0.018 - lowest);
  }
  mixer.stopAllAction();
  for (const [i, dy] of offset.entries()) track.values[3 * i + 1] += dy;
}
scene.updateMatrixWorld(true);
skin.update();
const data = await new GLTFExporter().parseAsync(scene, {
  binary: true,
  animations,
  onlyVisible: false,
});
await writeFile(
  process.argv[2] || new URL("../assets/units/operator.glb", import.meta.url),
  weaveGLB(Buffer.from(data)),
);
