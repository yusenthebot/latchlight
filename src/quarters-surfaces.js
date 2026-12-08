import * as T from "three/webgpu";
import { seededRandom } from "./seeded-random.js";
import { DEBRIS_PATCHES, RISE } from "./solo-layout.js";

// Thin leak on scuffed institutional tile/concrete. Local lights reflect in the damp surface.
export function leakingFloor(scene, waterMap, normalMap) {
  const { positionWorld, texture, reflector, vec2, vec3, mix, cameraPosition } = T.TSL;
  const xy = positionWorld.xz;
  const reflection = reflector({ resolutionScale: 0.24, bounces: false, samples: 0 });
  const ripple = texture(normalMap, xy.mul(0.86)).rg.sub(0.5);
  reflection.uvNode = reflection.uvNode.add(ripple.mul(0.01));
  const edge = texture(waterMap, xy.mul(vec2(0.24, 0.3))).r;
  const pool = (x, z, w, d) => xy.sub(vec2(x, z)).div(vec2(w, d)).length().oneMinus();
  // Wet leak beneath the Side Room radiator seeping out across the ajar doorway into the main corridor
  const reach = pool(-2.55, -0.95, 2.25, 1.15)
    .max(pool(-0.95, 0.35, 1.55, 1.35))
    .max(pool(0.85, 0.85, 0.92, 1.85));
  const wet = reach.add(edge.sub(0.54).mul(0.95)).smoothstep(0.05, 0.32);
  const view = cameraPosition.sub(positionWorld).normalize();
  const grazing = view.y.abs().oneMinus().pow(2.4);
  const sheen = new T.MeshStandardNodeMaterial({ color: 0x182122, transparent: true, depthWrite: false, normalMap });
  sheen.normalScale.set(0.16, 0.16);
  sheen.roughnessNode = edge.mul(0.18).add(0.14);
  sheen.opacityNode = wet.mul(grazing.mul(0.38).add(0.42));
  const mirror = new T.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  mirror.colorNode = mix(vec3(0.012, 0.018, 0.02), reflection.rgb, grazing.mul(0.65).add(0.19));
  mirror.opacityNode = sheen.opacityNode;
  const sheet = new T.Mesh(new T.PlaneGeometry(7.2, 6.4), sheen);
  sheet.receiveShadow = true;
  sheet.name = "Quarters · water below return pipe";
  sheet.rotation.x = -Math.PI / 2;
  sheet.position.set(-1.35, 0.004, 0.55);
  sheet.renderOrder = -2;
  sheet.add(reflection.target);
  scene.add(sheet);
  return {
    sheet,
    setPlanarReflection(enabled) {
      sheet.material = enabled ? mirror : sheen;
    },
  };
}

// Perimeter plaster/debris accumulations aligned with DEBRIS_PATCHES in solo-layout.js.
export function plasterFlakes(scene, map, normalMap) {
  const rand = seededRandom(611841),
    xyz = [],
    uv = [],
    colors = [],
    indices = [];
  function flake(x, y, z, r, angle) {
    const start = xyz.length / 3,
      corners = 4 + Math.floor(rand() * 3);
    const thickness = 0.002 + rand() * 0.008,
      tint = 0.62 + rand() * 0.34,
      elong = 0.45 + rand() * 0.65;
    const top = y + thickness,
      curl = r * (0.035 + rand() * 0.095);
    function vertex(px, py, pz, c) {
      xyz.push(px, py, pz);
      uv.push(px * 2.4, pz * 2.4);
      colors.push(c, c * 0.98, c * 0.92);
    }
    vertex(x, top + curl * 0.25, z, tint);
    for (let i = 0; i < corners; i++) {
      const phi = ((i + rand() * 0.38) * Math.PI * 2) / corners,
        span = r * (0.58 + 0.42 * rand());
      const sx = Math.cos(phi) * span,
        sz = Math.sin(phi) * span * elong;
      const px = x + sx * Math.cos(angle) - sz * Math.sin(angle),
        pz = z + sx * Math.sin(angle) + sz * Math.cos(angle);
      vertex(px, top + curl * Math.max(0, Math.cos(phi)), pz, tint);
      vertex(px, y, pz, tint * 0.45);
    }
    for (let i = 0; i < corners; i++) {
      const a = start + 1 + 2 * i,
        b = start + 1 + 2 * ((i + 1) % corners);
      indices.push(start, b, a, a, b, b + 1, a, b + 1, a + 1);
    }
  }
  const counts = [82, 46, 44, 52, 38];
  DEBRIS_PATCHES.forEach((patch, idx) => {
    const count = counts[idx] ?? 40;
    for (let j = 0; j < count; j++) {
      const xx = patch.x + (rand() - 0.5) * patch.rx * 1.85;
      const zz = patch.z + (rand() - 0.5) * patch.rz * 1.85;
      flake(xx, patch.y + 0.003, zz, 0.009 + 0.105 * rand() ** 2.1, rand() * Math.PI * 2);
    }
  });
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  const mat = new T.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new T.Vector2(0.36, 0.36),
    roughness: 0.88,
    vertexColors: true,
  });
  const mesh = new T.Mesh(g, mat);
  mesh.name = "Quarters · loose plaster";
  mesh.receiveShadow = true;
  mesh.userData.surface = "debris";
  scene.add(mesh);
}

// Cast-iron radiators & vertical risers along the Side Room north fire wall and 2F upper landing.
export function heatingPipework({ box, rod, piece }, materials) {
  const { pipe, brass, iron } = materials;
  function heater(x, y, z, n) {
    const span = n * 0.08;
    for (const level of [0.27, 0.76]) {
      rod([x - span * 0.5 - 0.075, y + level, z], [x + span * 0.5 + 0.06, y + level, z], 0.038, pipe, true);
    }
    for (let i = 0; i < n; i++) {
      const px = x + (i - (n - 1) * 0.5) * 0.08;
      box(px, y + 0.514, z, 0.047, 0.52, 0.094, pipe, { surface: "metal" });
      box(px, y + 0.514, z + 0.044, 0.027, 0.458, 0.051, pipe, { surface: "metal" });
    }
    const end = x + span * 0.5 + 0.06;
    rod([end, y + 0.26, z], [end, y + 0.12, z], 0.023, brass, true);
    rod([end, y + 0.12, z], [end + 0.62, y + 0.12, z], 0.024, pipe, true);
    rod([end + 0.62, y + 0.12, z], [end + 0.62, y + 0.12, z - 0.18], 0.025, iron, true);
    const wheel = y + 0.827;
    rod([end, y + 0.76, z], [end, wheel + 0.008, z], 0.014, brass, true);
    rod([end - 0.05, wheel, z], [end + 0.05, wheel, z], 0.009, iron);
    rod([end, wheel, z - 0.05], [end, wheel, z + 0.05], 0.009, iron);
    piece(new T.TorusGeometry(0.05, 0.008, 6, 14), iron, end, wheel, z, {
      rx: Math.PI / 2,
      collide: true,
      surface: "metal",
    });
  }
  // 1F Side Room north wall radiator (anchors heater sleeper & leakingFloor puddle)
  heater(-2.92, 0, -1.44, 15);
  // 2F North Upper Landing radiator
  heater(-3.55, RISE, -5.82, 11);
  // Vertical steam supply/return risers feeding Side Room radiator up to 2.55m overhead run
  for (const [x, r] of [
    [-3.72, 0.028],
    [-3.59, 0.02],
  ]) {
    const z = -1.43,
      high = 2.54,
      end = 2.68;
    rod([x, 0.15, z], [x, high, z], r, pipe, true);
    rod([x, high, z], [x, high, end], r, pipe, true);
    for (const h of [0.48, 1.48, 2.26]) rod([x, h - 0.018, z], [x, h + 0.018, z], r + 0.008, iron, true);
    for (const at of [-0.75, 0.75, 2.25]) {
      rod([x, high, at - 0.023], [x, high, at + 0.023], r + 0.008, iron);
      rod([x, high + 0.022, at], [x, 2.71, at], 0.0065, iron);
    }
  }
}

// Grounded rubber power cables snaking across the Side Room floor from breaker panel to desk.
export function sideRoomFloorCables({ rod }, rubberMat) {
  const runs = [
    [
      [-1.61, 0.016, -1.45],
      [-1.52, 0.014, -0.78],
      [-1.82, 0.014, -0.15],
      [-2.18, 0.014, 0.56],
    ],
    [
      [-1.69, 0.014, -1.45],
      [-2.15, 0.013, -0.95],
      [-2.75, 0.013, -0.35],
      [-2.58, 0.013, 0.55],
    ],
    [
      [-4.42, 0.014, -0.42],
      [-3.78, 0.014, -0.12],
      [-3.15, 0.014, 0.42],
      [-2.68, 0.014, 0.72],
    ],
  ];
  for (const pts of runs) {
    for (let i = 1; i < pts.length; i++) {
      rod(pts[i - 1], pts[i], 0.012, rubberMat, false);
    }
  }
}
