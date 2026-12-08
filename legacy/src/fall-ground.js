import { MathUtils, Vector3 } from "three/webgpu";
import { stairSkin } from "./stair-skin.js";
import { floorAt, STAIRS } from "./route.js";

// Visible support vertices on the two shipped meshes, in their falling poses.
// The upper-body samples also locate the sound and dust independently of the feet.
const supports = [
  [
    [
      "zombie_02",
      [
        20129, 20921, 17388, 15545, 20118, 11841, 11717, 11711, 6576, 114, 115,
        14705, 14712, 14840,
      ],
      [17260, 5853, 7639, 5658, 7685],
    ],
  ],
  [
    ["Z_L_LegCalf", [572, 39], []],
    ["Z_R_LegCalf", [571, 33], []],
    ["Z_Hip", [], [5, 122, 209]],
    ["Z_BodyTop", [], [389]],
    ["Z_L_Upperarm", [], [185]],
    ["Z_R_Upperarm", [], [185]],
    ["Z_L_Forearm", [149, 68], []],
    ["Z_R_Forearm", [325, 64], []],
    ["Z_L_ArmPalm", [316], []],
    ["Z_R_ArmPalm", [323, 320], []],
    ["Z_Head", [766], []],
    ["Z_Body", [], [179, 746]],
  ],
];

// Extra sole, sleeve and clothing contacts for the discontinuous edges of stair treads.
// Sampled around both final poses at 24 headings and 16 offsets across a tread.
const stairSupports = [
  {
    zombie_02: [
      14754, 20821, 20785, 20921, 15545, 15542, 14840, 14681, 20543, 20797,
      20927, 20833, 20933, 20939, 19988, 19964, 20107, 20112, 18166, 17393,
      20038, 20142, 20136, 20129, 19976, 20026, 20130, 20915, 20050, 17388,
      11300, 11769, 20014, 6253, 11265, 6726, 6589, 6576, 6343, 11822, 6727,
      6254, 6184, 6003, 5876, 11751, 5997, 6007, 5922, 5853, 6583, 5992, 5891,
      1252, 1019, 114, 109, 110, 5880, 115, 5833, 5836, 1022, 7633, 7635, 5832,
      14336, 4068, 8560, 3777, 14348, 14705, 8633, 8627, 8422, 8411, 14117,
      14297, 14680, 14588, 14884, 14473, 14712, 8242, 8628, 8622, 8561, 8423,
    ],
  },
  {
    Z_L_Forearm: [149, 41, 68, 65, 11, 101, 134, 89, 4],
    Z_L_ArmPalm: [332, 316, 323, 284, 302],
    Z_L_LegCalf: [572, 473, 561, 470, 476, 584, 500, 578],
    Z_R_LegCalf: [571, 473, 472, 479, 564],
    Z_R_ArmPalm: [320, 45, 323, 298, 87, 50, 280, 328, 338, 44],
    Z_R_Forearm: [14, 64, 149, 8, 11, 5, 47, 41, 286, 53, 35],
    Z_R_Upperarm: [162, 201],
    Z_Head: [1199, 766, 1204, 761, 1920],
    Z_BodyTop: [850, 822, 836, 286, 408, 284, 303, 308, 281, 389, 345],
    Z_L_Upperarm: [162, 186, 77, 185, 179],
  },
];
const tread = (STAIRS.near - STAIRS.far) / STAIRS.steps;
function surfaceHeight(x, z) {
  if (Math.abs(x) > 2 || z > STAIRS.near + 0.006 || z < STAIRS.far - 0.006)
    return floorAt(x, z);
  // Mesh treads overlap by 12 mm. At a shared lip the higher top is visible.
  const step = MathUtils.clamp(
    Math.floor((STAIRS.near - z + (x < 0 ? 0.006 : -0.006)) / tread),
    0,
    STAIRS.steps - 1,
  );
  return (
    STAIRS.rise * (x < 0 ? (step + 1) / STAIRS.steps : 2 - step / STAIRS.steps)
  );
}

export function fallGround(root, body, kind, terrain = null) {
  const baseHeight = terrain?.floorAt ?? floorAt;
  const supportHeight = terrain?.surfaceAt ?? surfaceHeight;
  const samples = [];
  for (const [name, feet, torso] of supports[kind] ?? []) {
    const mesh = body.getObjectByName(name);
    if (!mesh?.isSkinnedMesh) continue;
    for (const index of feet) samples.push({ mesh, index, upper: false });
    for (const index of torso) samples.push({ mesh, index, upper: true });
  }
  const skins = [];
  body.traverse((mesh) => {
    if (mesh.isSkinnedMesh) skins.push(stairSkin(mesh));
  });
  const onStairs = samples.slice();
  for (const [name, indices] of Object.entries(stairSupports[kind] ?? {})) {
    const mesh = body.getObjectByName(name);
    if (!mesh?.isSkinnedMesh) continue;
    for (const index of indices) {
      if (!samples.some((s) => s.mesh === mesh && s.index === index))
        onStairs.push({ mesh, index, upper: false });
    }
  }
  const vertex = new Vector3(),
    contact = new Vector3(),
    support = new Vector3();
  let armed = false;
  return {
    reset() {
      armed = false;
    },
    standing() {
      armed = true;
    },
    settle(age, hydrate, duration, terminalPose) {
      if (hydrate || age > duration + 0.12) armed = false;
      if (!samples.length || age < 0.72) return null;
      let lowest = Infinity,
        trunk = Infinity;
      const world = root.matrixWorld.elements;
      const base = baseHeight(world[12], world[14], world[13]);
      const nearStairs = terrain ? terrain.nearStairs(world[12], world[14], 1.6) :
        Math.abs(world[12]) < 3.6 &&
        world[14] < STAIRS.near + 1.6 &&
        world[14] > STAIRS.far - 1.6;
      function measurePoint(vertex, upper) {
        const rise = supportHeight(vertex.x, vertex.z, base) - base;
        // The adjacent return flight can be an entire storey above the body.
        if (Math.abs(rise) > 0.72) return;
        const ground = world[13] + rise;
        const gap = vertex.y - ground;
        if (gap < lowest) {
          lowest = gap;
          support.set(vertex.x, ground, vertex.z);
        }
        if (upper && gap < trunk) {
          trunk = gap;
          contact.set(vertex.x, ground, vertex.z);
        }
      }
      for (const { mesh, index, upper } of nearStairs ? onStairs : samples) {
        mesh.getVertexPosition(index, vertex).applyMatrix4(mesh.matrixWorld);
        measurePoint(vertex, upper);
      }
      // Resolve the thin tread lip exactly once when the pose freezes. A vertex
      // near the lip can be supported a whole riser higher than its neighbours.
      if (nearStairs && terminalPose) {
        for (const scan of skins) scan(measurePoint);
      }
      if (!Number.isFinite(lowest)) return null;
      const correction = lowest * MathUtils.smoothstep(age, 0.74, 0.94);
      if (Math.abs(correction) > 0.0001) {
        body.position.y -= correction / world[5];
        root.updateMatrixWorld(true);
      }
      if (!armed) return null;
      if (trunk - correction <= 0.055) {
        armed = false;
        return contact;
      }
      // On a descending stair the lower body can take the weight first.
      if (age >= duration && lowest - correction < 0.02) {
        armed = false;
        return support;
      }
      return null;
    },
  };
}
