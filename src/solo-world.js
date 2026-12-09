import * as T from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import * as house from "./solo-layout.js";
import { accelerateCollisionMesh, nearWallIndex } from "./near-wall.js";
import { createWreckage } from "./wreckage.js";
import { createWorldPhysics, stepContact } from "./world-physics.js";
import { bindUtilityCart } from "./supply-cart.js";
import { workshopEnvironment } from "./lighting.js";
import { seededRandom } from "./seeded-random.js";
import { cacheFixtureCone, quartersLight } from "./quarters-light.js";
import { quartersAmbient } from "./quarters-bounce.js";
import { eveningYard } from "./quarters-yard-light.js";
import { heatingPipework, leakingFloor, plasterFlakes, sideRoomFloorCables } from "./quarters-surfaces.js";
import {
  drapedCloth,
  loadQuartersFurnishings,
  loadReconstructedModels,
  mountFurnishing,
  mountReconstructedPart,
} from "./quarters-furnishings.js";
import { dutyBoard, handoverSlip, timeCards } from "./quarters-paper.js";
import { createCrtMonitor } from "./crt-monitor.js";
import { createBakedWetPuddleMaterial } from "./wet-floor-reflections.js";

function paint(width, height, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"), width, height);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

// High-resolution procedural institutional linoleum/terrazzo tile floor with grout seams,
// central heel-scuff tracks, and edge grime (replaces flat repeating boxes).
function linoleumFloorMaps(colorMode) {
  const map = paint(1024, 1024, (c, w, h) => {
    const r = seededRandom(41911);
    const cells = 4;
    const step = w / cells;
    if (colorMode === "albedo") {
      c.fillStyle = "#5c625b";
      c.fillRect(0, 0, w, h);
    } else {
      c.fillStyle = "#b8b8b8";
      c.fillRect(0, 0, w, h);
    }
    for (let gy = 0; gy < cells; gy++) {
      for (let gx = 0; gx < cells; gx++) {
        const shade = (r() - 0.5) * 14;
        if (colorMode === "albedo") {
          const rr = Math.round(108 + shade);
          const gg = Math.round(114 + shade);
          const bb = Math.round(106 + shade);
          c.fillStyle = `rgb(${rr},${gg},${bb})`;
        } else {
          const rv = Math.round(156 + shade * 1.6);
          c.fillStyle = `rgb(${rv},${rv},${rv})`;
        }
        c.fillRect(gx * step + 3, gy * step + 3, step - 6, step - 6);
        // Subtle terrazzo mineral flecks & scuff streaks
        for (let i = 0; i < 160; i++) {
          const px = gx * step + 4 + r() * (step - 8);
          const py = gy * step + 4 + r() * (step - 8);
          const sz = 1 + r() * 4;
          if (colorMode === "albedo") {
            c.fillStyle = i % 3 === 0 ? "rgba(42,46,42,0.22)" : "rgba(168,166,154,0.16)";
          } else {
            c.fillStyle = i % 2 === 0 ? "rgba(95,95,95,0.20)" : "rgba(215,215,215,0.18)";
          }
          c.fillRect(px, py, sz, 1 + r() * 2);
        }
      }
    }
    // Dark grimy mortar seams & corner scuffs
    c.strokeStyle = colorMode === "albedo" ? "rgba(24,27,25,0.72)" : "rgba(235,235,235,0.85)";
    c.lineWidth = 5;
    for (let i = 0; i <= cells; i++) {
      c.beginPath();
      c.moveTo(i * step, 0);
      c.lineTo(i * step, h);
      c.stroke();
      c.beginPath();
      c.moveTo(0, i * step);
      c.lineTo(w, i * step);
      c.stroke();
    }
    // Rubber heel/cart wheel scuff marks
    for (let i = 0; i < 95; i++) {
      const sx = r() * w,
        sy = r() * h,
        len = 16 + r() * 68,
        ang = (r() - 0.5) * 0.7;
      c.strokeStyle = colorMode === "albedo" ? "rgba(28,28,26,0.24)" : "rgba(198,198,198,0.28)";
      c.lineWidth = 1.5 + r() * 3.5;
      c.beginPath();
      c.moveTo(sx, sy);
      c.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
      c.stroke();
    }
  });
  map.wrapS = map.wrapT = T.RepeatWrapping;
  if (colorMode !== "albedo") map.colorSpace = T.NoColorSpace;
  return map;
}

// Weathered 2F institutional hardwood plank floor with realistic board variation,
// wood grain & nail heads (eliminates the old cropped-crate boardMap hack).
function weatheredPlankMaps(colorMode) {
  const map = paint(1024, 1024, (c, w, h) => {
    const r = seededRandom(77319);
    const planks = 10;
    const pw = w / planks;
    c.fillStyle = colorMode === "albedo" ? "#3b352d" : "#c4c4c4";
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < planks; i++) {
      const joint = Math.floor((0.18 + r() * 0.64) * h);
      for (const [y0, y1] of [
        [0, joint],
        [joint, h],
      ]) {
        const tone = (r() - 0.5) * 20;
        if (colorMode === "albedo") {
          c.fillStyle = `rgb(${Math.round(98 + tone)},${Math.round(86 + tone * 0.9)},${Math.round(72 + tone * 0.75)})`;
        } else {
          const rv = Math.round(172 + tone * 1.4);
          c.fillStyle = `rgb(${rv},${rv},${rv})`;
        }
        c.fillRect(i * pw + 1.5, y0 + 1, pw - 3, y1 - y0 - 2);
        // Longitudinal wood grain fibers
        for (let g = 0; g < 36; g++) {
          const gx = i * pw + 2 + r() * (pw - 4);
          c.fillStyle =
            colorMode === "albedo"
              ? g % 2
                ? "rgba(42,35,28,0.22)"
                : "rgba(148,134,114,0.14)"
              : g % 2
                ? "rgba(130,130,130,0.22)"
                : "rgba(218,218,218,0.18)";
          c.fillRect(gx, y0, 1 + r() * 2.2, y1 - y0);
        }
        // Subtle wear darkening along board joints
        if (colorMode === "albedo") {
          c.fillStyle = "rgba(20,17,13,0.68)";
          c.fillRect(i * pw, y0, 2, y1 - y0);
          c.fillRect(i * pw, joint - 1, pw, 2.5);
        }
      }
    }
  });
  map.wrapS = map.wrapT = T.RepeatWrapping;
  if (colorMode !== "albedo") map.colorSpace = T.NoColorSpace;
  return map;
}

function label(title, subtitle, bg = "#2a403d", ink = "#e3ddc6") {
  return new T.MeshStandardMaterial({
    map: paint(768, 192, (c, w, h) => {
      c.fillStyle = bg;
      c.fillRect(0, 0, w, h);
      c.strokeStyle = ink;
      c.lineWidth = 3;
      c.strokeRect(9, 9, w - 18, h - 18);
      c.fillStyle = ink;
      c.font = "bold 65px Arial, sans-serif";
      c.fillText(title, 35, 90, w - 70);
      c.fillRect(36, 103, w - 72, 2);
      c.font = "bold 32px Arial, sans-serif";
      c.fillText(subtitle, 36, 151, w - 72);
      for (const x of [19, w - 19])
        for (const y of [19, h - 19]) {
          c.fillStyle = "#a49a82";
          c.beginPath();
          c.arc(x, y, 3.7, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = "#554d3e";
          c.lineWidth = 1.5;
          c.beginPath();
          c.moveTo(x - 2, y + 1);
          c.lineTo(x + 2, y - 1);
          c.stroke();
        }
      const r = seededRandom(381);
      for (let i = 0; i < 2400; i++) {
        c.fillStyle = i % 2 ? "#b2a68c4a" : "#221a133a";
        c.fillRect(r() * w, r() * h, 1 + r() * 4, 1);
      }
    }),
    metalness: 0.18,
    roughness: 0.77,
  });
}

// Focused practical light rig for the 1-Corridor + 1-Staircase + 1-Room vertical slice.
// Matches Concept #4: pale cyan-green fluorescent corridor/room spill + warm amber bulkhead accents.
const sliceFixtures = [
  // 0: Corridor south fluorescent troffer (over entry & hurdle)
  {
    kind: "troffer",
    x: 0.94,
    z: 2.85,
    ground: 0,
    color: 0xc2ddd4,
    power: 12.5,
    output: 0.6,
    aim: [0.94, 0.25, 2.35],
    angle: 1.04,
    penumbra: 0.78,
    ry: Math.PI / 2,
  },
  // 1: Corridor north-mid fluorescent troffer (rakes across utility cart, ajar side door & fire door)
  {
    kind: "troffer",
    x: 0.94,
    z: -0.25,
    ground: 0,
    color: 0xbdd8cf,
    power: 14.5,
    output: 0.6,
    aim: [0.62, 0.32, -0.55],
    angle: 1.02,
    penumbra: 0.74,
    ry: Math.PI / 2,
  },
  // 2: Side Room fluorescent troffer (cool clinic spill over desk, shelving & breaker panel)
  {
    kind: "troffer",
    x: -2.45,
    z: 0.45,
    ground: 0,
    color: 0xb9d6cc,
    power: 16.0,
    aim: [-2.55, 0.3, -0.15],
    angle: 1.16,
    penumbra: 0.72,
    ry: 0,
  },
  // 3: North Fire Vestibule flickering fluorescent troffer (eerie spill through fire-door vision slit)
  {
    kind: "troffer",
    x: 0.95,
    z: -3.65,
    ground: 0,
    color: 0xbad4cc,
    power: 11.5,
    aim: [0.85, 0.28, -3.05],
    angle: 1.12,
    penumbra: 0.72,
    flutters: true,
    ry: Math.PI / 2,
  },
  // 4: East Stairwell mid-flight warm amber caged bulkhead lamp
  {
    kind: "bulkhead",
    x: 5.42,
    y: 2.25,
    z: 1.15,
    ground: 0,
    color: 0xffb366,
    power: 15.0,
    aim: [4.15, 0.45, 0.25],
    angle: 1.18,
    penumbra: 0.76,
    ry: -Math.PI / 2,
  },
  // 5: 2F Stairwell north landing warm amber bulkhead lamp
  {
    kind: "bulkhead",
    x: 5.42,
    y: house.RISE + 1.95,
    z: -3.95,
    ground: house.RISE,
    color: 0xffb86e,
    power: 13.5,
    aim: [3.65, 0.25, -3.75],
    angle: 1.16,
    penumbra: 0.74,
    ry: -Math.PI / 2,
  },
  // 6: 2F Overhead Maintenance Gallery & Duty Radio warm desk spill
  {
    kind: "troffer",
    x: -3.55,
    z: 3.95,
    ground: house.RISE,
    color: 0xffc688,
    power: 13.5,
    aim: [-4.45, 0.75, 4.65],
    angle: 1.06,
    penumbra: 0.68,
    ry: 0,
  },
];

// Exterior window apertures aligned with our reconstructed vertical slice envelope
const sliceWindows = [
  { x: -5.2, z: 0.25, width: 2.35, bottom: 0.92, top: 2.28 },
  { x: -5.2, z: -0.35, width: 2.2, bottom: house.RISE + 0.92, top: house.RISE + 2.28 },
  { x: 5.5, z: -0.85, width: 2.45, bottom: 3.54, top: 4.75, recessedSill: true },
];

function splitFluorescentTubes(root) {
  const tubes = root.getObjectByName("Arch_LightFixtures")?.children.find(
    mesh => mesh.material?.name === "Mat_Fixture_FluorescentTube");
  const fixtures = new Map();
  if (!tubes) return fixtures;

  const { geometry } = tubes;
  const { position } = geometry.attributes;
  const point = new T.Vector3();
  const runs = sliceFixtures.flatMap((spec, index) => spec.kind === "troffer" ? [{
    index, center: new T.Vector3(spec.x, spec.ground + house.CLEAR_HEIGHT, spec.z), indices: [],
  }] : []);
  for (let offset = 0; offset < geometry.index.count; offset += 3) {
    const a = geometry.index.getX(offset);
    point.fromBufferAttribute(position, a);
    let nearest = runs[0];
    for (const run of runs) {
      if (run.center.distanceToSquared(point) < nearest.center.distanceToSquared(point)) nearest = run;
    }
    nearest.indices.push(a, geometry.index.getX(offset + 1), geometry.index.getX(offset + 2));
  }
  for (const { index, indices } of runs) {
    if (!indices.length) continue;
    const portion = new T.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) portion.setAttribute(name, attribute);
    portion.setIndex(indices);
    const bounds = new T.Box3();
    for (const vertex of indices) bounds.expandByPoint(point.fromBufferAttribute(position, vertex));
    portion.boundingBox = bounds;
    portion.boundingSphere = bounds.getBoundingSphere(new T.Sphere());
    const tube = tubes.clone(false);
    tube.name = "Fluorescent tubes · circuit " + index;
    tube.geometry = portion;
    tube.material = tubes.material.clone();
    // The reflector pan is below the exported tube centerline.
    tube.position.y -= .032;
    tubes.parent.add(tube);
    fixtures.set(index, tube);
  }
  tubes.removeFromParent();
  return fixtures;
}

async function loadArchitecture(loader) {
  const path = "assets/level/night-quarters-arch.glb";
  const probe = await fetch(path, { method: "HEAD" });
  if (probe.status === 404 || probe.status === 204) return null;
  if (!probe.ok) throw Error("Night Quarters architecture: HTTP " + probe.status);
  return (await loader.loadAsync(path)).scene;
}

function fallbackBreakerLever(parent, metal) {
  const pivot = new T.Group();
  pivot.name = "BreakerLever";
  pivot.position.set(.047, .007, .266);
  parent.add(pivot);
  const arm = new T.Mesh(new RoundedBoxGeometry(.05, .105, .033, 2, .008), metal);
  arm.position.set(0, .047, 0);
  const grip = new T.Mesh(new RoundedBoxGeometry(.09, .036, .059, 2, .009),
    new T.MeshStandardMaterial({ color: 0x6e291e, roughness: .68 }));
  grip.position.set(0, .101, .012);
  pivot.add(arm, grip);
  return pivot;
}

function fallbackCrt(parent, metal) {
  const monitor = new T.Group();
  monitor.name = "Hero_CRTMonitor";
  monitor.position.set(-2.24, .9, -1.12);
  parent.add(monitor);
  function part(w, h, d, x, y, z, material) {
    const mesh = new T.Mesh(new RoundedBoxGeometry(w, h, d, 3, .018), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    monitor.add(mesh);
  }
  part(.62, .055, .47, 0, -.018, -.045, metal);
  part(.44, .88, .32, 0, -.46, -.11, metal);
  part(.53, .43, .39, 0, .2, -.07, metal);
  part(.49, .37, .045, 0, .227, .125, new T.MeshStandardMaterial({ color: 0x111513, roughness: .82 }));
  const screen = new T.Mesh(new T.PlaneGeometry(.422, .317));
  screen.name = "CRT_Screen";
  screen.position.set(0, .232, .149);
  monitor.add(screen);
  for (let i = 0; i < 5; i++) part(.014, .021, .007, .11 + i * .021, .03, .126, metal);
  return screen;
}

export async function buildSoloWorld(scene, renderer, interactions, options = {}) {
  const colliders = [],
    clearance = nearWallIndex(),
    batches = new Map();
  const lowerFurnishings = new T.Group(),
    upperFurnishings = new T.Group();
  scene.add(lowerFurnishings, upperFurnishings);

  const loader = new T.TextureLoader();
  const gltf = new GLTFLoader();
  async function texture(path, color = false) {
    const tex = await loader.loadAsync("assets/" + path);
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.anisotropy = 6;
    if (color) tex.colorSpace = T.SRGBColorSpace;
    return tex;
  }

  const [
    furnishingModels,
    reconstructedModels,
    wallColor,
    wallNormal,
    linenColor,
    linenNormal,
    linenRough,
    limeImage,
    limeNormal,
    worn,
    floorNormal,
    metal,
    metalNormal,
    environment,
    debris,
    debrisNormal,
    dampMap,
    roughFloor,
    roughWall,
    tileColor,
    tileNormal,
    tileRough,
    archRoot,
  ] = await Promise.all([
    loadQuartersFurnishings(gltf),
    loadReconstructedModels(gltf),
    texture("quarters-furnishings/wall-color.webp", true),
    texture("quarters-furnishings/wall-normal.webp"),
    texture("quarters-furnishings/linen-color.webp", true),
    texture("quarters-furnishings/linen-normal.webp"),
    texture("quarters-furnishings/linen-rough.webp"),
    new T.ImageLoader().loadAsync("assets/ceiling-color.jpg"),
    texture("plastered_wall_03-normal.jpg"),
    texture("floor-color.jpg", true),
    texture("concrete_floor_worn_02-normal.jpg"),
    texture("rusty_metal_02-color.jpg", true),
    texture("rusty_metal_02-normal.jpg"),
    workshopEnvironment(),
    texture("fx/plaster-color.jpg", true),
    texture("fx/plaster-normal.jpg"),
    texture("wetness.jpg"),
    texture("concrete_floor_worn_02-rough.jpg"),
    texture("quarters-furnishings/wall-rough.webp"),
    texture("quarters-tile/tile-color.webp", true),
    texture("quarters-tile/tile-normal.webp"),
    texture("quarters-tile/tile-rough.webp"),
    loadArchitecture(gltf),
  ]);

  const stair = house.STAIRS;
  function supportBelow(x, z, y) {
    if (x >= stair.minX && x <= stair.maxX && z >= stair.far && z <= stair.near) {
      const index = Math.min(stair.steps, 1 + Math.floor(((stair.near - z) * stair.steps) / (stair.near - stair.far)));
      const tread = (index * stair.rise) / stair.steps;
      return tread <= y + 0.035 ? tread : 0;
    }
    return y >= house.RISE - 0.045 ? house.RISE : 0;
  }

  const ruin = createWreckage(scene, supportBelow);
  const windowGlass = [], windowApertures = [], wetPuddles = [];
  let rainExterior, bakedGI = false, authoredTubes;
  ruin.plaster = { map: debris, normalMap: debrisNormal };
  scene.background = new T.Color(0x121922);
  scene.environment = environment;
  scene.environmentIntensity = 0.13;
  scene.fog = new T.FogExp2(0x161d23, 0.024);

  const standard = (color, opts = {}) => new T.MeshStandardMaterial({ color, roughness: 0.87, ...opts });
  const ceramic = standard(0xc4c5b8, { roughness: 0.36 });
  const iron = standard(0x454841, { map: metal, normalMap: metalNormal, metalness: 0.52, roughness: 0.68 });
  const brass = standard(0x968562, { metalness: 0.68, roughness: 0.4 });
  const rubber = standard(0x1d2220, { normalMap: floorNormal, normalScale: new T.Vector2(0.18, 0.18), roughness: 0.86 });

  const linoleumAlbedo = linoleumFloorMaps("albedo");
  const linoleumRough = linoleumFloorMaps("rough");
  const linoleum = standard(0xd8dcd4, {
    map: linoleumAlbedo,
    normalMap: tileNormal,
    normalScale: new T.Vector2(0.42, 0.42),
    roughnessMap: linoleumRough,
    roughness: 0.84,
  });

  const plankAlbedo = weatheredPlankMaps("albedo");
  const plankRough = weatheredPlankMaps("rough");
  const timber = standard(0xcac4b8, {
    map: plankAlbedo,
    normalMap: floorNormal,
    normalScale: new T.Vector2(0.28, 0.28),
    roughnessMap: plankRough,
    roughness: 0.82,
  });
  const wood = standard(0xb09b84, {
    map: plankAlbedo,
    normalMap: floorNormal,
    normalScale: new T.Vector2(0.22, 0.22),
    roughness: 0.74,
  });

  const concrete = standard(0xb3b6ad, {
    map: worn,
    normalMap: floorNormal,
    normalScale: new T.Vector2(0.68, 0.68),
    roughnessMap: roughFloor,
    roughness: 0.94,
  });
  const tile = standard(0xdce0d8, {
    map: tileColor,
    normalMap: tileNormal,
    normalScale: new T.Vector2(0.76, 0.76),
    roughnessMap: tileRough,
    roughness: 0.88,
  });

  const lime = paint(1024, 512, (c, w, h) => {
    c.fillStyle = "#adafa6";
    c.fillRect(0, 0, w, h);
    c.globalAlpha = 0.52;
    c.drawImage(limeImage, 0, 0, w, h);
  });
  lime.wrapS = lime.wrapT = T.MirroredRepeatWrapping;
  const ceiling = new T.MeshStandardNodeMaterial({
    color: 0xc9cbc4,
    map: lime,
    normalMap: limeNormal,
    normalScale: new T.Vector2(0.28, 0.28),
    roughness: 0.97,
  });

  const { positionWorld, normalWorld, vec2, vec3, uniform } = T.TSL;
  const bounceLevels = sliceFixtures.map(() => uniform(1));
  let bounced = vec3(0);
  for (const [i, { x, ground, z, color, aim }] of sliceFixtures.entries()) {
    const roof = ground === 0 ? house.CLEAR_HEIGHT : house.RISE * 2;
    const spread = positionWorld.xz.sub(vec2(x * 0.68 + aim[0] * 0.32, z * 0.68 + aim[2] * 0.32));
    const limit = positionWorld.y.sub(roof).abs().smoothstep(0.1, 0.45).oneMinus();
    const energy = bounceLevels[i].mul(0.052).mul(limit).div(spread.dot(spread).mul(0.78).add(1));
    bounced = bounced.add(vec3(new T.Color(color)).mul(energy));
  }
  ceiling.emissiveNode = T.TSL.texture(lime).rgb.mul(bounced).mul(normalWorld.y.negate().max(0));

  const enamel = { map: worn, normalMap: floorNormal, normalScale: new T.Vector2(0.11, 0.11), roughness: 0.6, metalness: 0.18 };
  const basePaint = standard(0xa2a79c, enamel);
  const doorPaint = standard(0x74857e, {
    map: metal,
    normalMap: metalNormal,
    normalScale: new T.Vector2(0.16, 0.16),
    roughness: 0.68,
    metalness: 0.26,
  });
  const wallPaint = standard(0xe2e2da, {
    map: wallColor,
    normalMap: wallNormal,
    normalScale: new T.Vector2(0.72, 0.72),
    roughnessMap: roughWall,
    roughness: 0.96,
  });
  const stairConcreteWall = standard(0xb5b9b0, {
    map: worn,
    normalMap: floorNormal,
    normalScale: new T.Vector2(0.62, 0.62),
    roughnessMap: roughFloor,
    roughness: 0.93,
  });
  const textile = {
    map: linenColor,
    normalMap: linenNormal,
    normalScale: new T.Vector2(0.78, 0.78),
    roughnessMap: linenRough,
    roughness: 1,
  };
  const wool = standard(0x838880, { ...textile, side: T.DoubleSide, vertexColors: true });
  const seal = standard(0x524036);

  const vector = new T.Vector3(),
    rotation = new T.Euler(),
    matrix = new T.Matrix4(),
    quat = new T.Quaternion(),
    scale = new T.Vector3(1, 1, 1);

  function piece(geo, mat, x, y, z, options = {}) {
    const { rx = 0, ry = 0, rz = 0, tile: tileScale = 1.75, collide = true, surface = "concrete" } = options;
    matrix.compose(vector.set(x, y, z), quat.setFromEuler(rotation.set(rx, ry, rz)), scale);
    geo.applyMatrix4(matrix);
    if (tileScale) {
      const n = geo.attributes.normal,
        p = geo.attributes.position,
        uv = geo.attributes.uv;
      for (let i = 0; i < p.count; i++) {
        const dx = Math.abs(n.getX(i)),
          dy = Math.abs(n.getY(i)),
          dz = Math.abs(n.getZ(i));
        const horiz = dy >= dx && dy >= dz;
        const along = horiz || dz >= dx ? p.getX(i) : p.getZ(i);
        if (mat === wallPaint) {
          uv.setXY(i, along / 3.6 + (dx > dz ? 0.33 : 0.05) + (y > 2.8 ? 0.62 : 0), (horiz ? p.getZ(i) : p.getY(i)) / house.RISE);
        } else {
          uv.setXY(i, along / tileScale, (horiz ? p.getZ(i) : p.getY(i)) / tileScale);
        }
      }
    }
    const key = [mat.uuid, collide, surface, y < house.RISE ? "down" : "up"].join("/");
    if (!batches.has(key)) batches.set(key, { geos: [], mat, collide, surface, upper: y >= house.RISE });
    batches.get(key).geos.push(geo);
  }
  const box = (x, y, z, w, h, d, mat, options) => piece(new T.BoxGeometry(w, h, d), mat, x, y, z, options);
  function rod(a, b, r, mat, collide = false) {
    const d = new T.Vector3().fromArray(b).sub(new T.Vector3().fromArray(a));
    if (d.lengthSq() < 1e-8) return;
    const e = new T.Euler().setFromQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.clone().normalize()));
    piece(new T.CylinderGeometry(r, r, d.length(), 10), mat, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, {
      rx: e.x,
      ry: e.y,
      rz: e.z,
      collide,
      surface: "metal",
    });
  }
  function placard(x, y, z, w, h, angle, material) {
    piece(new T.PlaneGeometry(w, h), material, x, y, z, { ry: angle, tile: 0, collide: false });
  }

  // Dusty streaked glazing with subtle wired-glass diamond grid for corridor observation window
  const glazingDirt = paint(384, 384, (c, w, h) => {
    c.fillStyle = "#b0bfbf";
    c.fillRect(0, 0, w, h);
    const r = seededRandom(729);
    for (let i = 0; i < 160; i++) {
      const x = r() * w,
        y = r() * h,
        length = 6 + r() ** 3 * 95;
      c.strokeStyle = i % 4 ? "#5a676024" : "#dfe8de4d";
      c.lineWidth = 0.5 + r() * 1.1;
      c.beginPath();
      c.moveTo(x, y);
      c.bezierCurveTo(x - 1, y + length * 0.4, x + 1, y + length * 0.7, x - 0.6, y + length);
      c.stroke();
    }
    const g = c.createRadialGradient(w * 0.5, h * 0.5, w * 0.35, w * 0.5, h * 0.5, w * 0.69);
    g.addColorStop(0, "#514b3800");
    g.addColorStop(1, "#3b382ba8");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  });
  const glass = new T.MeshBasicMaterial({
    map: glazingDirt,
    color: 0x8fa1a3,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
    side: T.DoubleSide,
  });
  const outside = eveningYard();

  function wallSegment(x, y, z, w, h, d, mat = wallPaint) {
    const bottom = y - h / 2;
    box(x, y, z, w, h, d, mat, { surface: mat === stairConcreteWall ? "concrete" : "concrete" });
    for (const ground of [0, house.RISE]) {
      if (Math.abs(bottom - ground) < 0.02 || (ground > bottom && ground + 0.12 < bottom + h)) {
        box(x, ground + 0.057, z, w + 0.016, 0.114, d + 0.016, doorPaint, { surface: "metal" });
        box(x, ground + 0.114, z, w + 0.018, 0.012, d + 0.018, basePaint, { surface: "metal" });
      }
    }
  }

  function aperture(wall, openingRect, mat = wallPaint) {
    const { x, y, z, d, w, h } = wall,
      ground = y - h / 2;
    const { width } = openingRect,
      sill = openingRect.bottom - ground,
      head = openingRect.top - ground;
    const inward = x < 0 ? 1 : -1;
    const side = (d - width) / 2;
    if (side > 0.02) {
      for (const sign of [-1, 1]) wallSegment(x, y, z + sign * (width + side) / 2, w, h, side, mat);
    }
    if (sill > 0.02) wallSegment(x, ground + sill / 2, z, w, sill, width, mat);
    if (h - head > 0.02) wallSegment(x, ground + (h + head) / 2, z, w, h - head, width, mat);
    const inside = x + inward * (w / 2 + 0.035),
      opening = head - sill;
    // The east reveal backs the rail brackets with masonry and keeps the sill inside the wall face.
    const sillX = openingRect.recessedSill ? x - inward * .01 : inside;
    const sillDepth = openingRect.recessedSill ? .13 : .28;
    box(sillX, ground + sill - 0.025, z, sillDepth, 0.08, width + 0.14, ceramic);
    for (const end of [-1, 1]) box(inside, ground + (head + sill) / 2, z + (end * width) / 2, 0.09, opening, 0.075, iron);
    for (const l of [sill, (sill + head) / 2, head]) box(inside, ground + l, z, 0.08, 0.05, width, iron);
    for (const sign of [-1, 1]) {
      const wz = z + (width * sign) / 4;
      for (const v of [sill + opening * 0.25, sill + opening * 0.75]) {
        windowGlass.push(ruin.panel(x, ground + v, wz, width / 2 - 0.06, opening / 2 - 0.06, glass, false));
      }
    }
    box(inside, ground + (head + sill) / 2, z, 0.085, opening, 0.06, iron);
    // Battered upper window slats break cool exterior moonlight into sharp oblique bars
    const half = width * 0.5 - 0.08,
      slatSide = x < 0 ? -1 : 1;
    for (let i = 0; i < 5; i++) {
      const sy = ground + head - 0.14 - i * (opening * 0.115);
      box(inside + inward * 0.068, sy, z + slatSide * width * 0.24, 0.11, 0.028, half, doorPaint, {
        rz: inward * (i === 3 ? 0.67 : 0.39),
        rx: i === 3 ? 0.036 : 0,
        surface: "metal",
      });
    }
    placard(x - inward * 0.54, ground + (sill + head) / 2, z, width + 1.8, opening + 1.1, (inward * Math.PI) / 2, outside);
  }

  if (!archRoot) {
    // Build architectural walls — cast concrete in stairwell, weathered institutional dado plaster in corridor/room
    for (const wall of house.WALLS) {
      const isStairWall =
        wall.id === "stair-spine" ||
        wall.id === "stair-north-seal" ||
        wall.id === "landing-rail" ||
        wall.id === "landing-end";
      if (wall.id === "facade-west") {
        // Lower Side Room window (z=0.25) + upper gallery window (z=-0.35)
        const wLow = sliceWindows[0],
          wHigh = sliceWindows[1];
        aperture({ ...wall, y: house.RISE / 2, z: wLow.z, d: 3.6, h: house.RISE }, wLow, wallPaint);
        wallSegment(wall.x, house.RISE / 2, (-6.05 + (wLow.z - 1.8)) / 2, wall.w, house.RISE, wLow.z - 1.8 + 6.05, wallPaint);
        wallSegment(wall.x, house.RISE / 2, (wLow.z + 1.8 + 5.3) / 2, wall.w, house.RISE, 5.3 - (wLow.z + 1.8), wallPaint);

        aperture({ ...wall, y: house.RISE * 1.5, z: wHigh.z, d: 3.6, h: house.RISE }, wHigh, wallPaint);
        wallSegment(wall.x, house.RISE * 1.5, (-6.05 + (wHigh.z - 1.8)) / 2, wall.w, house.RISE, wHigh.z - 1.8 + 6.05, wallPaint);
        wallSegment(wall.x, house.RISE * 1.5, (wHigh.z + 1.8 + 5.3) / 2, wall.w, house.RISE, 5.3 - (wHigh.z + 1.8), wallPaint);
      } else if (wall.id === "facade-east") {
        const wEast = sliceWindows[2];
        aperture({ ...wall, z: wEast.z, d: 3.8 }, wEast, stairConcreteWall);
        for (const [a, b] of [
          [-6.05, wEast.z - 1.9],
          [wEast.z + 1.9, 5.3],
        ]) {
          wallSegment(wall.x, wall.y, (a + b) / 2, wall.w, wall.h, b - a, stairConcreteWall);
        }
      } else {
        wallSegment(wall.x, wall.y, wall.z, wall.w, wall.h, wall.d, isStairWall ? stairConcreteWall : wallPaint);
      }
    }

    // Interior corridor-to-side-room wired-glass observation window frame & breakable pane
    const sw = house.SIDE_ROOM_WINDOW;
    box(sw.x, sw.sill + 0.025, sw.z, 0.19, 0.05, sw.d + 0.08, iron, { surface: "metal" });
    box(sw.x, sw.head - 0.025, sw.z, 0.19, 0.05, sw.d + 0.08, iron, { surface: "metal" });
    for (const dz of [-sw.d / 2, 0, sw.d / 2]) {
      box(sw.x, sw.y, sw.z + dz, 0.18, sw.h, 0.04, iron, { surface: "metal" });
    }
    windowGlass.push(ruin.panel(sw.x, sw.y, sw.z, sw.d - 0.06, sw.h - 0.08, glass, false));

    // Build floors & ceilings (distinct linoleum corridor, tiled side room, concrete stairwell, plank 2F gallery)
    for (const slab of house.FLOORS) {
      box(slab.x, slab.y, slab.z, slab.w, slab.h, slab.d, slab.y > 0 ? ceiling : tile, {
        tile: slab.y > 0 ? 4.4 : 2.1,
        surface: slab.surface ?? "concrete",
      });
      if (slab.kind === "floor" && slab.y > 0) {
        piece(new T.PlaneGeometry(slab.w, slab.d), slab.id === "upper-west" ? timber : concrete, slab.x, slab.y + slab.h / 2 + 0.002, slab.z, {
          rx: -Math.PI / 2,
          tile: 2.25,
          surface: slab.surface ?? "wood",
        });
      }
    }
    // Dedicated scuffed institutional linoleum runner over the 1F Main Corridor & North Vestibule
    piece(new T.PlaneGeometry(2.12, 6.95), linoleum, 0.94, 0.0025, 1.85, {
      rx: -Math.PI / 2,
      tile: 2.15,
      collide: false,
      surface: "linoleum",
    });
    piece(new T.PlaneGeometry(4.4, 4.45), concrete, 0.95, 0.0025, -3.82, {
      rx: -Math.PI / 2,
      tile: 2.4,
      collide: false,
      surface: "concrete",
    });
    piece(new T.PlaneGeometry(1.16, 6.9), concrete, 2.57, 0.0025, 1.85, {
      rx: -Math.PI / 2,
      tile: 2.2,
      collide: false,
      surface: "concrete",
    });
  }

  function solid(mesh) {
    accelerateCollisionMesh(mesh);
    colliders.push(mesh);
    clearance.add(mesh);
  }
  function furnish(name, x, y, z, yaw, s, surface = "metal") {
    const parent = y >= house.RISE - 0.1 ? upperFurnishings : lowerFurnishings;
    return mountFurnishing(furnishingModels, name, parent, x, y, z, yaw, s, surface, solid);
  }
  function mountPart(name, x, y, z, opts = {}) {
    const parent = opts.parent ?? (y >= house.RISE - 0.1 ? upperFurnishings : lowerFurnishings);
    return mountReconstructedPart(reconstructedModels, name, parent, x, y, z, opts);
  }

  if (archRoot) {
    scene.add(archRoot);
    authoredTubes = splitFluorescentTubes(archRoot);
    archRoot.updateMatrixWorld(true);
    const floorMaterial = new Map();
    archRoot.getObjectByName("Arch_Floors")?.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.userData.wetFloor = false;
      floorMaterial.set(mesh.material.name, mesh.material);
    });
    const puddleFinishes = {
      WetPuddle_Corridor: ["Mat_Floor_CorridorLinoleum", 1.55],
      WetPuddle_SideRoom: ["Mat_Floor_SideRoomTile", 1.40],
      WetPuddle_Vestibule: ["Mat_Floor_StairConcrete", 2.20],
    };
    archRoot.traverse(mesh => {
      if (!mesh.isMesh) return;
      let part = mesh;
      while (part !== archRoot && !/^(WetPuddle_|WindowGlass_)/.test(part.name)) part = part.parent;
      if (part.name.startsWith("WetPuddle_")) {
        const [name, size] = puddleFinishes[part.name] ?? [];
        const floor = floorMaterial.get(name);
        if (floor?.map) mesh.material = createBakedWetPuddleMaterial(floor, size);
        mesh.receiveShadow = true;
        mesh.userData.wetFloor = true;
        wetPuddles.push(mesh);
        return;
      }
      if (part.name.startsWith("WindowGlass_")) {
        windowGlass.push(mesh);
        mesh.userData.glassName = part.name;
        mesh.userData.surface = "glass";
        const bounds = new T.Box3().setFromObject(mesh);
        const center = bounds.getCenter(new T.Vector3());
        const width = bounds.max.z - bounds.min.z;
        const height = bounds.max.y - bounds.min.y;
        ruin.panel(center.x, center.y, center.z, width, height, glass, false, mesh);
        if (part.name.endsWith("Ext")) {
          windowApertures.push({
            name: part.name, x: center.x, z: center.z, outward: Math.sign(center.x),
            bottom: bounds.min.y, top: bounds.max.y, width,
          });
        }
        return;
      }
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.layers.enable(1);
      mesh.userData.surface ??= "concrete";
      solid(mesh);
    });
    bakedGI = (await options.gi?.apply(archRoot)) > 0;
    archRoot.getObjectByName("Arch_LightFixtures")?.traverse(mesh => {
      if (mesh.material?.name === "Mat_Fixture_BulkheadAmber") mesh.material.emissiveIntensity = .85;
    });
    windowApertures.sort((a, b) => a.bottom - b.bottom);
    if (windowApertures.length) rainExterior = options.rainExterior?.(scene, windowApertures);
  }

  if (!archRoot) {
    // =========================================================================
    // SPACE 2: CONCRETE/METAL STAIRCASE (18 concrete treads + Blender nosings + dual handrails)
    // =========================================================================
    const st = house.STAIRS,
      stepDepth = (st.near - st.far) / st.steps;
    const stairCenterX = (st.minX + st.maxX) / 2;
    const stairWidth = st.maxX - st.minX;
    for (let i = 0; i < st.steps; i++) {
      const top = (st.rise * (i + 1)) / st.steps;
      const z = st.near - (i + 0.5) * stepDepth;
      box(stairCenterX, top / 2, z, stairWidth, top, stepDepth + 0.004, concrete, { surface: "concrete" });
      // Real Blender 5.2 grooved anti-slip metal tread nosing on every tread edge
      mountPart("StairTreadNosing", stairCenterX, top - 0.001, z + stepDepth * 0.45, {
        parent: scene,
        sx: (stairWidth - 0.04) / 2.06,
        surface: "metal",
        castShadow: false,
      });
    }
    // Dual continuous brushed stainless tubular handrails (Blender 5.2) along BOTH stairwell walls
    const stairSlope = Math.atan2(st.rise, st.near - st.far);
    const flightLen = Math.hypot(st.near - st.far, st.rise);
    for (const seg of [0, 1, 2]) {
      const t = (seg + 0.5) / 3;
      const hz = st.near - t * (st.near - st.far);
      const hy = t * st.rise + 0.92;
      const sx = (flightLen / 3) / 1.98;
      // East outer concrete stairwell wall handrail
      mountPart("StairHandrailSection", st.maxX + 0.02, hy, hz, {
        parent: scene,
        ry: -Math.PI / 2,
        rz: -stairSlope,
        sx,
        surface: "metal",
      });
      // West stair-spine concrete wall handrail
      mountPart("StairHandrailSection", st.minX + 0.08, hy, hz, {
        parent: scene,
        ry: Math.PI / 2,
        rz: stairSlope,
        sx,
        surface: "metal",
      });
    }

    // =========================================================================
    // SPACE 1: CORRIDOR ARCHITECTURAL TRIM (Blender 5.2 wall-guard rails, baseboards, ceiling pipes)
    // =========================================================================
    // 85cm cart-scrape WallGuardRail & ScuffedBaseboard along East corridor wall (x = 1.92)
    for (const gz of [4.15, 2.15, 0.15, -0.95]) {
      const lenScale = gz < -0.5 ? 0.62 : 0.98;
      mountPart("WallGuardRail", 1.92, 0.85, gz, { ry: -Math.PI / 2, sx: lenScale, surface: "metal", castShadow: false });
      mountPart("ScuffedBaseboard", 1.92, 0.0, gz, { ry: -Math.PI / 2, sx: lenScale, surface: "metal", castShadow: false });
    }
    // West corridor wall south of Side Room doorway (z in [1.10, 5.20])
    for (const gz of [4.15, 2.15]) {
      mountPart("WallGuardRail", -0.03, 0.85, gz, { ry: Math.PI / 2, sx: 0.98, surface: "metal", castShadow: false });
      mountPart("ScuffedBaseboard", -0.03, 0.0, gz, { ry: Math.PI / 2, sx: 0.98, surface: "metal", castShadow: false });
    }
    // Stairwell return passage wall-guard rail (east side of return-wall at x = 2.11)
    for (const gz of [3.95, 1.95, -0.05]) {
      mountPart("WallGuardRail", 2.11, 0.85, gz, { ry: Math.PI / 2, sx: 0.98, surface: "metal", castShadow: false });
    }
    // Continuous OverheadPipeRack running down the 2.71m corridor ceiling & North Vestibule
    for (const pz of [3.85, 1.85, -0.15, -2.75, -4.75]) {
      mountPart("OverheadPipeRack", 0.42, house.CLEAR_HEIGHT, pz, { ry: Math.PI / 2, surface: "metal" });
    }
    // Overhead utility pipes inside Side Room
    mountPart("OverheadPipeRack", -2.55, house.CLEAR_HEIGHT, -0.85, { ry: 0, sx: 1.65, surface: "metal" });
  }

  // =========================================================================
  // HERO BLENDER 5.2 PROPS: FIRE DOORS, UTILITY CART, BREAKER PANEL
  // =========================================================================
  // 1. Interactive Heavy Steel Fire Door (DOOR at x=1.37, z=-1.60)
  const door = house.DOOR;
  const { open: openAngle, ajar: ajarAngle } = house.FIRE_DOOR_ANGLES;
  if (!archRoot) mountPart("FireDoorFrame", door.x, 0, door.z, { parent: scene, surface: "metal", onSolid: solid });
  const leaf = new T.Group();
  leaf.name = "Fire door hinge";
  leaf.position.set(door.x + door.w / 2, 0, door.z);
  const fireLeafModel = mountPart("FireDoorLeaf", 0, 0, 0, { parent: leaf, surface: "metal" });
  fireLeafModel.traverse((mesh) => {
    if (!mesh.isMesh) return;
    if (mesh.material.name === "FireDoor_WiredGlass") mesh.userData.surface = "glass";
  });
  if (!archRoot) {
    const doorSign = label("FIRE DOOR", "KEEP SHUT", "#6e3d33");
    for (const sign of [-1, 1]) {
      const signMesh = new T.Mesh(new T.PlaneGeometry(0.52, 0.135), doorSign);
      signMesh.position.set(-0.36, 1.66, sign * 0.034);
      signMesh.rotation.y = sign > 0 ? 0 : Math.PI;
      signMesh.userData.surface = "metal";
      leaf.add(signMesh);
    }
  }
  scene.add(leaf);
  leaf.traverse((m) => {
    if (m.isMesh) m.layers.enable(1);
  });
  const physics = createWorldPhysics({ bus: interactions, leaf, onDoorDust: ruin.doorDust });
  ruin.dressPhysics(physics);

  // 2. Ajar Heavy Steel Door into the Side Room (SIDE_ROOM_DOOR at x=-0.10, z=0.48)
  const sd = house.SIDE_ROOM_DOOR;
  if (!archRoot) mountPart("FireDoorFrame", sd.x, 0, sd.z, { ry: Math.PI / 2, surface: "metal", onSolid: solid });
  // Hinge at north jamb (z = sd.z - sd.w/2), swung ajar into the Side Room (-X)
  mountPart("FireDoorLeaf", sd.x, 0, sd.z - sd.w / 2, {
    ry: Math.PI / 2 - sd.openAngle,
    surface: "metal",
    onSolid: solid,
  });

  // 3. Locked Upper Heavy Steel Fire Door sealing off unused 2F wing (proud of wall face, zero z-fighting)
  if (!archRoot) {
    const ld = house.LOCKED_UPPER_DOOR;
    mountPart("FireDoorFrame", ld.x - 0.06, ld.y, ld.z, { ry: -Math.PI / 2, surface: "metal", onSolid: solid });
    mountPart("FireDoorLeaf", ld.x - 0.08, ld.y, ld.z + ld.w / 2, { ry: -Math.PI / 2, surface: "metal", onSolid: solid });
  }

  // 4. Battered Stainless Utility Cart in the Main Corridor (Blender 5.2 hero prop)
  const cc = house.CORRIDOR_CART;
  const cartMesh = mountPart("UtilityCart", cc.x, 0, cc.z, {
    ry: Math.PI / 2 + cc.yaw,
    surface: "metal",
  });
  const cloth = new T.Mesh(drapedCloth(.38, .42, .06, .7), wool);
  cloth.position.set(cc.x - .02, .255, cc.z - .08);
  cloth.rotation.y = .22;
  cloth.receiveShadow = true;
  cloth.userData.surface = "wood";
  scene.add(cloth);
  bindUtilityCart(physics, cartMesh, cloth);

  // 5. Rusted Electrical Breaker Panel in the Side Room (Blender 5.2 hero prop + crimson pilot glow)
  const bp = house.BREAKER_PANEL;
  const breaker = archRoot?.getObjectByName("Hero_BreakerCabinet") ??
    mountPart("BreakerPanel", bp.x, bp.y, bp.z,
      { ry: bp.yaw, surface: "metal", onSolid: solid, cloneMaterials: true });
  const breakerLever = breaker.getObjectByName("BreakerLever") ?? fallbackBreakerLever(breaker, iron);
  const pilots = new Set();
  breaker.traverse(mesh => {
    if (!mesh.isMesh) return;
    for (const material of [mesh.material].flat()) {
      if (/pilot|statusled|Mat_Breaker_LED/i.test(material.name + " " + mesh.name) && material.emissive) pilots.add(material);
    }
  });
  const rest = breakerLever.quaternion.clone(), thrown = rest.clone();
  // Blender may specify a local throw axis and travel in node extras.
  const throwAxis = new T.Vector3().fromArray(breakerLever.userData.throwAxis ?? [1, 0, 0]).normalize();
  thrown.multiply(new T.Quaternion().setFromAxisAngle(throwAxis, breakerLever.userData.throwRadians ?? (archRoot ? 1.65 : 2.35)));
  const handle = breakerLever.getWorldPosition(new T.Vector3());
  const breakerTarget = { x: handle.x, y: 0, z: handle.z, aimY: handle.y };
  const breakerLedLight = new T.PointLight(0xff381c, .19, 1.4, 2);
  breakerLedLight.position.set(bp.x + 0.135, bp.y + 0.195, bp.z + 0.26);
  // Keep the light list stable when the lower-floor meshes are culled.
  scene.add(breakerLedLight);

  const screenNode = archRoot?.getObjectByName("CRT_Screen");
  let crtScreen = screenNode?.isMesh ? screenNode : screenNode?.getObjectByProperty("isMesh", true);
  if (crtScreen) crtScreen.userData.gltfScreen = true;
  else crtScreen = fallbackCrt(lowerFurnishings, iron);
  const crt = createCrtMonitor(renderer, scene, crtScreen);

  // Secondary hallway electrical junction cabinet on stairwell return wall
  mountPart("BreakerPanel", 3.08, 1.48, 2.15, { ry: -Math.PI / 2, sx: 0.85, sy: 0.85, sz: 0.85, surface: "metal" });

  // Wall-mounted caged amber BulkheadLamp beside the Fire Door (visual hero cue!)
  if (!archRoot) mountPart("BulkheadLamp", 0.56, 2.02, -1.52, { ry: 0, surface: "metal" });
  const fireDoorAmberGlow = new T.PointLight(0xffa44c, bakedGI ? .8 : 1.85, 3.6, 2);
  fireDoorAmberGlow.position.set(0.56, 2.02, -1.36);
  scene.add(fireDoorAmberGlow);

  // =========================================================================
  // HEATING PIPEWORK, WET LEAKING FLOOR, PLASTER FLAKES & SIDE ROOM FLOOR CABLES
  // =========================================================================
  const W = house.HURDLE;
  if (!archRoot) {
    const pipePaint = standard(0x7a7e72, { map: metal, normalMap: metalNormal, roughness: 0.72, metalness: 0.28 });
    heatingPipework({ box, rod, piece }, { pipe: pipePaint, brass, iron });
    sideRoomFloorCables({ rod }, rubber);
  }
  const water = wetPuddles.length ? null : leakingFloor(scene, dampMap, floorNormal);
  if (water) wetPuddles.push(water.sheet);
  plasterFlakes(scene, debris, debrisNormal);
  // Jumpable parcel bench at corridor entry (exact HURDLE dimensions)
  furnish("parcel-bench", W.x, 0, W.z, 0, 1, "wood");

  // =========================================================================
  // SIGNAGE, TIME STATION & GROUNDED OCCUPANCY PROPS
  // =========================================================================
  if (!archRoot) {
    const areaSign = label("NIGHT DUTY ROOM", "CONTROL  /  BREAKER ACCESS");
    const stairSign = label("EAST STAIR", "LEVEL 2  /  UPPER LANDING");
    const dutySign = label("DUTY RADIO", "2F GALLERY  /  DISPATCH");
    const restrictedSign = label("UPPER WING", "SEALED  /  NO ACCESS", "#6c3930");
    placard(-0.025, 2.38, 0.48, 0.92, 0.23, Math.PI / 2, areaSign);
    placard(1.915, 1.92, 4.15, 0.86, 0.215, -Math.PI / 2, label("CORRIDOR B", "NIGHT SHIFT ACCESS ONLY"));
    placard(4.25, 1.78, 5.22, 1.15, 0.28, Math.PI, stairSign);
    placard(-2.195, 1.68 + house.RISE, -2.15, 0.82, 0.205, -Math.PI / 2, restrictedSign);
    placard(-5.12, 1.66 + house.RISE, 4.65, 0.78, 0.195, Math.PI / 2, dutySign);
  }

  // Corridor entry time-clock & stamped card rack mounted cleanly on east corridor wall face (x=1.92)
  furnish("call-clock", 1.84, 1.24, 3.65, -Math.PI / 2, 1.0);
  furnish("work-boots", 1.66, 0.004, 4.25, -0.45, 1.04, "wood");
  if (!archRoot) {
    box(1.895, 1.32, 4.35, 0.045, 0.42, 0.36, wood, { surface: "wood" });
    placard(1.87, 1.32, 4.35, 0.33, 0.39, -Math.PI / 2, standard(0xffffff, { map: paint(256, 320, timeCards) }));
    // Notice board on west corridor wall right inside entry
    const presence = paint(768, 512, dutyBoard);
    box(-0.015, 1.64, 3.85, 0.04, 0.72, 1.14, wood, { surface: "wood" });
    placard(0.01, 1.64, 3.85, 1.09, 0.67, Math.PI / 2, standard(0xffffff, { map: presence }));
  }

  // Side Room furnishings (Night-Duty Control & Records Room)
  furnish("folding-wheelchair", -1.42, 0.004, 1.48, -0.62, 0.92);
  if (!archRoot) {
    furnish("service-cart", -4.78, 0.004, -0.45, Math.PI * 0.5, 0.96);
    piece(drapedCloth(0.42, 0.44, 0.06, 0.4), wool, -4.72, 0.225, -0.62, { tile: 0, ry: 0.14, surface: "wood" });
  }
  furnish("switch-cabinet", 5.38, 0.72, 3.95, -Math.PI / 2, 0.66);

  const objectOptions = { surface: "wood" };
  function mug(x, y, z) {
    piece(new T.CylinderGeometry(0.043, 0.038, 0.093, 16, 1, true), ceramic, x, y + 0.049, z, { surface: "concrete" });
    piece(new T.CircleGeometry(0.039, 16), seal, x, y + 0.089, z, { rx: -Math.PI / 2, collide: false });
    piece(new T.TorusGeometry(0.032, 0.008, 6, 12), ceramic, x + 0.048, y + 0.053, z, { collide: false });
  }
  function cabinet(f) {
    const { x, y, z, w, h, d } = f,
      base = y - h / 2;
    const wide = w >= d,
      dir = wide ? (z > 0 ? -1 : 1) : x > 0 ? -1 : 1;
    const face = (wide ? z : x) + dir * ((wide ? d : w) / 2 + 0.008);
    const span = wide ? w : d;
    box(x, y, z, w, h, d, doorPaint, { surface: "metal" });
    const n = Math.max(1, Math.round(span / 0.47));
    for (let i = 0; i < n; i++) {
      const folio = ((i + 0.5) * span) / n - span / 2;
      const cy = base + 0.085 + (h - 0.13) * 0.5;
      const fx = wide ? x + folio : face,
        fz = wide ? face : z + folio;
      box(fx, cy, fz, wide ? span / n - 0.021 : 0.023, h - 0.148, wide ? 0.023 : span / n - 0.021, doorPaint, {
        surface: "metal",
      });
      const pos = wide ? [fx, cy, face + dir * 0.021] : [face + dir * 0.021, cy, fz];
      box(...pos, wide ? 0.1 : 0.028, 0.023, wide ? 0.028 : 0.1, brass, { surface: "metal" });
      for (let k = 0; k < 4; k++) {
        box(wide ? fx : pos[0], base + h - 0.15 - 0.027 * k, wide ? pos[2] : fz, wide ? 0.21 : 0.012, 0.008, wide ? 0.012 : 0.21, rubber, {
          collide: false,
        });
      }
    }
  }
  for (const f of archRoot ? [] : house.FURNITURE) {
    const { x, y, z, w, h, d, kind } = f,
      base = y - h / 2,
      top = base + h;
    if (kind === "cart" || kind === "rack" || f.id === "duty-west-counter") continue; // Rendered via Blender/glTF hero meshes
    if (kind === "cabinet") {
      cabinet(f);
      continue;
    }
    // Tables / records desk
    box(x, top - 0.043, z, w, 0.085, d, wood, objectOptions);
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        box(x + side * (w / 2 - 0.047), base + h * 0.46, z + end * (d / 2 - 0.047), 0.056, h * 0.92, 0.056, iron, {
          surface: "metal",
        });
      }
    }
    mug(x + w * 0.24, top, z - d * 0.26);
  }

  if (!archRoot) {
    const optics = standard(0x23332e, { roughness: 0.3, metalness: 0.24 });
    // Grounded shortwave Duty Radio console on the 2F desk
    const radio = house.RADIO,
      ry = radio.y + 0.83;
    box(radio.x - 0.12, ry + 0.15, radio.z - 0.25, 0.3, 0.3, 0.53, iron, { surface: "metal" });
    box(radio.x + 0.035, ry + 0.14, radio.z - 0.25, 0.021, 0.245, 0.46, optics, { surface: "metal" });
    const radioDial = standard(0xa4ab7c, { emissive: 0x8b9765, emissiveIntensity: 0.85 });
    box(radio.x + 0.05, ry + 0.19, radio.z - 0.28, 0.014, 0.06, 0.29, radioDial, { surface: "metal" });
    placard(radio.x + 0.048, ry + 0.245, radio.z - 0.25, 0.3, 0.05, Math.PI / 2, label("DUTY RADIO", "DISPATCH LINE", "#43483c"));
    for (let k = 0; k < 7; k++) box(radio.x + 0.05, ry + 0.071 + k * 0.012, radio.z - 0.32, 0.012, 0.005, 0.23, rubber, { collide: false });
    for (const offset of [-0.1, 0.1]) {
      piece(new T.CylinderGeometry(0.028, 0.029, 0.03, 16), brass, radio.x + 0.065, ry + 0.083, radio.z - 0.17 + offset * 0.4, {
        rz: Math.PI / 2,
        surface: "metal",
      });
    }
    rod([radio.x - 0.21, ry + 0.3, radio.z - 0.05], [radio.x - 0.29, ry + 0.84, radio.z - 0.12], 0.007, brass);
  }
  const radioProp = archRoot?.getObjectByName("Hero_DutyRadio");
  // Blender authoring coordinate (.200, .180, .100) is the TUNE cap center.
  const radioTunePoint = radioProp?.localToWorld(new T.Vector3(.200, .100, -.180)) ??
    new T.Vector3(-4.542395, house.RADIO.y + .93, 4.493731);
  let radioPilot;
  radioProp?.traverse(object => {
    if (object.material?.name === "Mat_Radio_RedLED") radioPilot = object.material;
  });
  if (radioPilot) {
    // The original jewel's maps tint both the surface and emission red.
    radioPilot.map = radioPilot.emissiveMap = null;
  } else {
    radioPilot = standard(0x6f421a, { emissive: 0xd98122, emissiveIntensity: .7 });
    const radio = house.RADIO;
    box(radio.x + .063, radio.y + 1.065, radio.z - .46, .01, .015, .015, radioPilot, { collide: false });
  }
  const amberPilot = new T.Color(0xf39c39), greenPilot = new T.Color(0x65d491);
  const radioSpeaker = { x: house.RADIO.x, y: house.RADIO.y + 1.02, z: house.RADIO.z - .26, floorY: house.RADIO.y };
  const monitorCenter = new T.Box3().setFromObject(crtScreen).getCenter(new T.Vector3());
  const monitorSpeaker = { x: monitorCenter.x, y: monitorCenter.y, z: monitorCenter.z, floorY: 0 };
  const cartShove = new T.Vector3(-.99, 0, -.14);
  const cartContact = new T.Vector3();
  const cartContactOffset = new T.Vector3(.20, .63, .08);

  function setRadioPilot(phase, age = 0) {
    const transmitting = phase === "transmitting" || phase === "blocked";
    const pulse = .5 + .5 * Math.sin(age * (phase === "blocked" ? 17 : 6));
    radioPilot.color.copy(transmitting ? greenPilot : amberPilot);
    radioPilot.emissive.copy(transmitting ? greenPilot : amberPilot);
    radioPilot.emissiveIntensity = transmitting ? .56 + pulse * 2.85 : phase === "tuning" ? 1.66 : .55;
  }
  setRadioPilot("idle");

  // Removable First-Aid Kit on Side Room west counter
  const medkit = { x: -4.78, y: 0, z: -0.45 },
    tin = new T.Group();
  tin.position.set(-4.76, 0.904, -0.48);
  tin.rotation.y = 0.18;
  mountFurnishing(furnishingModels, "first-aid-case", tin, 0, 0, 0, Math.PI / 2, 0.94, "metal");
  lowerFurnishings.add(tin);

  // Scattered shift handover slips on desk, corridor bench & thresholds
  const slips = seededRandom(22361);
  const dutySlip = standard(0xe0d6be, { map: paint(192, 256, handoverSlip), roughness: 1 });
  box(W.x + 0.18, 0.371, W.z - 0.01, 0.174, 0.003, 0.127, dutySlip, { ry: 0.17, tile: 0, collide: false });
  if (!archRoot) box(-2.45, 0.785, 0.72, 0.21, 0.003, 0.15, dutySlip, { ry: -0.24, tile: 0, collide: false });
  for (const [cx, cz, gy] of [
    [0.85, 3.85, 0],
    [1.35, -1.25, 0],
    [-2.15, 0.15, 0],
    [4.1, -3.95, house.RISE],
    [-3.35, 3.65, house.RISE],
  ]) {
    for (let i = 0; i < 7; i++) {
      const dx = (slips() - 0.5) * 1.05,
        dz = (slips() - 0.5) * 0.75;
      box(cx + dx, gy + 0.006 + i * 0.0008, cz + dz, 0.1 + slips() * 0.12, 0.002, 0.075 + slips() * 0.1, i % 3 === 0 ? seal : dutySlip, {
        ry: slips() * 2,
        tile: 0,
        collide: false,
      });
    }
  }

  // =========================================================================
  // REAL BLENDER 5.2 LIGHTING FIXTURES (FluorescentTroffer & BulkheadLamp)
  // =========================================================================
  const points = [], bulbs = [];
  for (const [index, spec] of sliceFixtures.entries()) {
    const id = "residence-" + index;
    const roof = spec.ground === 0 ? house.CLEAR_HEIGHT : spec.ground + house.CLEAR_HEIGHT;
    let fixtureGroup, lightPos;
    if (spec.kind === "troffer") {
      fixtureGroup = authoredTubes?.get(index) ?? (!archRoot && mountPart("FluorescentTroffer", spec.x, roof, spec.z, {
        parent: scene,
        ry: spec.ry ?? 0,
        surface: "metal",
        castShadow: false,
        cloneMaterials: true,
      }));
      lightPos = new T.Vector3(spec.x, roof - 0.14, spec.z);
    } else {
      fixtureGroup = !archRoot && mountPart("BulkheadLamp", spec.x, spec.y, spec.z, {
        parent: scene,
        ry: spec.ry ?? 0,
        surface: "metal",
        castShadow: false,
        cloneMaterials: true,
      });
      lightPos = new T.Vector3(spec.x + Math.sin(spec.ry ?? 0) * 0.16, spec.y, spec.z + Math.cos(spec.ry ?? 0) * 0.16);
    }
    const target = new T.Vector3(spec.aim[0], spec.ground + spec.aim[1], spec.aim[2]);
    const liveOutput = bakedGI ? .46 : 1;
    const light = new T.SpotLight(spec.color, spec.power * (spec.output ?? 1) * liveOutput, 8.2, spec.angle, spec.penumbra, 2);
    light.name = "Quarters circuit · " + id;
    light.position.copy(lightPos);
    light.target.position.copy(target);
    cacheFixtureCone(light);
    scene.add(light, light.target);
    if (!archRoot) physics.bindFixture(fixtureGroup, {
      light, floorY: spec.ground, length: .52, damping: 2.2, onAimChanged: cacheFixtureCone,
    });

    const bulbMeshes = [], emissiveMaterials = new Set();
    fixtureGroup?.traverse?.((m) => {
      if (!m.isMesh) return;
      const emitting = [m.material].flat().filter(material =>
        material.emissiveMap || material.emissive && material.emissive.getHex() !== 0);
      if (emitting.length) {
        bulbMeshes.push(m);
        for (const material of emitting) emissiveMaterials.add(material);
      }
    });
    const [emissiveMat = null] = emissiveMaterials;
    const bounds = fixtureGroup ? new T.Box3().setFromObject(fixtureGroup) : null;
    ruin.electric.lamp(id, light, bounds, emissiveMat, Boolean(spec.flutters), spec.kind === "bulkhead" ? .28 : 0);
    if (emissiveMat) ruin.electric.bulb(id, emissiveMat, bounds, bulbMeshes);
    points.push(light);
    bulbs.push(emissiveMaterials);
  }
  if (points[1]) points[1].userData.quartersReturn = true;

  // Cool moonlight exterior skylight pouring through the stairwell window bars
  const stairSky = new T.SpotLight(0xa4c4e4, bakedGI ? 58 : 128, 14, 0.72, 0.62, 2);
  stairSky.position.set(7.65, 5.1, -0.34);
  stairSky.target.position.set(3.55, 1.45, -1.55);
  scene.add(stairSky, stairSky.target);

  // Keep shadow-casting SpotLights within WebGPU's 16-sampled-textures-per-stage default limit:
  // Reserve shadow samplers for the skylight, moon, shoulder lamp and muzzle flash.
  const shadowCasterIndices = new Set([1, 2, 3, 4]);
  const fixedShadows = points.filter((s, idx) => idx !== 1 && shadowCasterIndices.has(idx));
  for (const [idx, s] of points.entries()) {
    if (!shadowCasterIndices.has(idx)) {
      s.castShadow = false;
      continue;
    }
    s.castShadow = true;
    const fixed = fixedShadows.includes(s),
      size = fixed ? 384 : 512;
    if (fixed) s.shadow.camera.layers.set(1);
    s.shadow.mapSize.set(size, size);
    s.shadow.camera.near = 0.12;
    s.shadow.bias = -0.00032;
    s.shadow.normalBias = 0.009;
    s.shadow.autoUpdate = false;
    s.shadow.needsUpdate = true;
  }
  stairSky.castShadow = true;
  stairSky.shadow.mapSize.set(512, 512);
  stairSky.shadow.camera.near = 0.12;
  stairSky.shadow.bias = -0.00032;
  stairSky.shadow.normalBias = 0.009;
  stairSky.shadow.autoUpdate = false;
  stairSky.shadow.needsUpdate = true;

  const hemi = quartersAmbient(bounceLevels[1]);
  scene.add(hemi);

  const moon = new T.DirectionalLight(0xa9c7e4, bakedGI ? .85 : 2.05);
  moon.position.set(-14, 7.5, 3.6);
  moon.target.position.set(0, 1.1, -0.3);
  moon.castShadow = true;
  moon.shadow.autoUpdate = false;
  moon.shadow.needsUpdate = true;
  moon.shadow.camera.layers.set(1);
  Object.assign(moon.shadow.camera, { left: -9, right: 9, top: 8, bottom: -8, near: 0.5, far: 35 });
  moon.shadow.camera.updateProjectionMatrix();
  moon.shadow.mapSize.set(2048, 2048);
  moon.shadow.bias = -0.00012;
  moon.shadow.normalBias = 0.012;
  scene.add(moon, moon.target);

  // Merge batched structural geometry
  for (const { geos, mat, collide, surface, upper } of batches.values()) {
    const geom = mergeGeometries(geos);
    const mesh = new T.Mesh(geom, mat);
    mesh.castShadow = collide;
    if (collide) mesh.layers.enable(1);
    mesh.receiveShadow = true;
    mesh.userData.surface = surface;
    mesh.userData.friction = house.SURFACE_MATERIALS[surface]?.friction ?? 0.8;
    const parent = upper && mat === wool ? upperFurnishings : scene;
    parent.add(mesh);
    if (collide) {
      colliders.push(mesh);
      clearance.addArchitecture(mesh, geos);
    }
    for (const g of geos) g.dispose();
  }

  // Hyper-detailed Side Room & Corridor secondary scanned props (metal shelving, overturned chair, crates, boxes)
  const props = [
    // South wall metal storage shelving inside Side Room (exact match with FURNITURE racks)
    ...(!archRoot ? [
      ["worn_metal_rack", -3.85, 0.0, 2.48, 1.88, Math.PI, 1.5, 0.5],
      ["worn_metal_rack", -1.65, 0.0, 2.48, 1.88, Math.PI, 1.45, 0.5],
    ] : []),
    // Overturned mid-century chair beside Side Room records desk
    ["mid_century_lounge_chair", -2.55, 0.0, 1.62, 0.88, 0.48, 0.88, 0.78, -1.04],
    // Desk & shelving clutter inside Side Room
    archRoot ? ["metal_toolbox", -3.68, 0, 1.23, 0.24, -0.32, 0.48, 0.36] :
      ["metal_toolbox", -2.1, 0.785, 0.78, 0.24, -0.32, 0.48, 0.36],
    ...(!archRoot ? [
      ["cardboard_box_01", -3.95, 0.92, 2.46, 0.28, 0.08],
      ["cardboard_box_01", -1.52, 0.92, 2.46, 0.26, -0.14],
      ["cardboard_box_01", -4.45, 0.0, 1.85, 0.32, 0.28],
    ] : [["cardboard_box_01", -4.32, 0, 1.40, .28, .09]]),
    ["old_gas_mask", -3.65, 1.42, 2.45, 0.22, -0.25],
    ["fishermans_hat", -2.62, 0.785, 0.68, 0.11, 0.68],
    // Grounded crate debris in North Fire Vestibule
    ["wooden_crate_01", -0.82, 0.0, -2.95, 0.46, 0.18, 0.72, 0.55],
  ];
  const names = [...new Set(props.map((p) => p[0]))];
  const models = await Promise.all(names.map((name) => gltf.loadAsync("assets/props/" + name + "/" + name + ".gltf")));
  for (const [name, x, y, z, h, angle, maxW = Infinity, maxD = Infinity, fallen = 0] of props) {
    const model = models[names.indexOf(name)].scene.clone(true);
    const bounds = new T.Box3().setFromObject(model),
      size = bounds.getSize(new T.Vector3()),
      center = bounds.getCenter(new T.Vector3());
    const k = Math.min(h / size.y, maxW / size.x, maxD / size.z);
    const mount = new T.Group();
    model.scale.setScalar(k);
    model.position.set(-center.x * k, -bounds.min.y * k, -center.z * k);
    mount.position.set(x, y, z);
    mount.rotation.y = angle;
    mount.add(model);
    scene.add(mount);
    if (fallen) {
      mount.rotation.x = fallen;
      const rest = new T.Box3().setFromObject(mount, true),
        mid = rest.getCenter(new T.Vector3());
      mount.position.add(new T.Vector3(x - mid.x, y - rest.min.y, z - mid.z));
    }
    mount.updateWorldMatrix(true, true);
    const propSurface = name.includes("metal") ? "metal" : "wood";
    const dynamic = /chair|toolbox|cardboard_box|wooden_crate/.test(name);
    mount.traverse((mesh) => {
      if (!mesh.isMesh) return;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.layers.enable(1);
      mesh.userData.surface = propSurface;
      mesh.userData.friction = house.SURFACE_MATERIALS[propSurface].friction;
      if (!dynamic) solid(mesh);
    });
    if (dynamic) physics.bindClutter(mount, {
      mass: name.includes("chair") ? 5 : name.includes("cardboard") ? .65 : 2.6,
      material: name.includes("cardboard") ? "cardboard" : propSurface,
    });
  }

  for (const mesh of physics.shotMeshes) accelerateCollisionMesh(mesh);
  colliders.push(...physics.shotMeshes);
  const doorPhysics = physics.door;
  const movingShadows = physics.shotMeshes.filter(mesh => mesh.castShadow)
    .map(mesh => ({ mesh, last: mesh.matrixWorld.elements.slice() }));
  const pendingShadows = new Set();
  let lastShadow = -Infinity, lastLeafShadow = Infinity;

  function queueFixedShadows() {
    for (const light of fixedShadows) pendingShadows.add(light.shadow);
    pendingShadows.add(moon.shadow);
  }

  function refreshNextShadow() {
    const shadow = pendingShadows.values().next().value;
    if (!shadow) return false;
    pendingShadows.delete(shadow);
    shadow.needsUpdate = true;
    return true;
  }

  function updateShadows(time, force = false, viewer) {
    const showUpper = !viewer || viewer.y > 0.98,
      showLower = !viewer || viewer.y < house.RISE - 0.25;
    if (upperFurnishings.visible !== showUpper || lowerFurnishings.visible !== showLower) {
      upperFurnishings.visible = showUpper;
      lowerFurnishings.visible = showLower;
      queueFixedShadows();
    }
    if (water) water.sheet.visible = !viewer || viewer.y < house.RISE - 0.14;
    for (let i = 0; i < points.length; i++) bounceLevels[i].value = points[i].intensity / sliceFixtures[i].power;
    if (force || time - lastShadow >= 1 / 14) {
      let propMoved = false;
      for (const { mesh, last } of movingShadows) {
        const matrix = mesh.matrixWorld.elements;
        if (viewer && Math.hypot(viewer.x - matrix[12], viewer.y - matrix[13], viewer.z - matrix[14]) > 9) continue;
        if (!matrix.some((value, i) => Math.abs(value - last[i]) > .003)) continue;
        for (let i = 0; i < 16; i++) last[i] = matrix[i];
        propMoved = true;
      }
      if (force || propMoved || Math.abs(lastLeafShadow - leaf.rotation.y) > 0.015) {
        queueFixedShadows();
        lastLeafShadow = leaf.rotation.y;
      }
      const low = !viewer || viewer.y < 1.3,
        high = !viewer || viewer.x > 2.0 || viewer.y > 1.1;
      if (force || (low && points[1].intensity > 0)) pendingShadows.add(points[1].shadow);
      if (force || high) pendingShadows.add(stairSky.shadow);
      lastShadow = time;
    }
    if (force) {
      for (const shadow of pendingShadows) shadow.needsUpdate = true;
      pendingShadows.clear();
    }
  }

  function solidSurfaces(ray) {
    const result = clearance.nearby(ray);
    result.push(...physics.shotMeshes);
    return result;
  }

  const { minX, minZ, maxX, maxZ } = house.VERTICAL_SLICE_BOUNDS;
  const playableShellBounds = new T.Box3(
    new T.Vector3(minX, -0.2, minZ),
    new T.Vector3(maxX, house.RISE * 2, maxZ),
  ).expandByScalar(0.07);
  const ballastIndex = sliceFixtures.findIndex(spec => spec.flutters);
  const ballast = { ...points[ballastIndex].position, floorY: sliceFixtures[ballastIndex].ground };
  const mains = points.map(point => point.intensity);
  const pickup = [.08, .38, .19, .57, 0, 0, .72];
  const drop = points.map(() => 0);
  const leverFrom = rest.clone();
  let powerOn = false, age = 0, throwAt = 1, starterPending = false;
  const omitFromMonitor = [crtScreen, ...wetPuddles];

  function updatePower(dt, time, audio, eye) {
    crt.advance(dt);
    const previousAge = age;
    age += dt;
    throwAt = Math.min(1, throwAt + dt / .14);
    breakerLever.quaternion.slerpQuaternions(leverFrom, powerOn ? thrown : rest,
      T.MathUtils.smoothstep(throwAt, 0, 1));
    const supplied = powerOn || drop.some(level => level > 0) && age < .15;
    ruin.update(dt, time, audio, eye, supplied ? Infinity : -Infinity);
    sliceFixtures.forEach((spec, i) => {
      const sinceIgnition = age - pickup[i];
      // Ballast flicker falls away as the tube reaches operating brightness.
      const flicker = powerOn && sinceIgnition > 0 && sinceIgnition < .25 &&
        Math.sin(sinceIgnition * (104 + i * 8)) < -.24 ? .76 * (1 - T.MathUtils.smoothstep(sinceIgnition, .13, .25)) : 0;
      const ignition = powerOn
        ? T.MathUtils.smoothstep(sinceIgnition, 0, .32) * (1 - flicker)
        : drop[i] * (1 - T.MathUtils.smoothstep(age, 0, .15));
      const emergency = spec.kind === "bulkhead" ? .28 : 0;
      const supply = supplied ? emergency + (1 - emergency) * ignition : 1;
      points[i].intensity *= supply;
      for (const bulb of bulbs[i]) {
        bulb.emissiveIntensity = (archRoot ? 5.4 : 2.8) * ruin.electric.level("residence-" + i) * supply;
      }
    });
    breakerLedLight.intensity = powerOn ? .04 : .19;
    for (const pilot of pilots) pilot.emissiveIntensity = powerOn ? .12 : .52;
    if (powerOn && age >= .38 && previousAge < .38) crt.setPower(true);
    if (starterPending && age >= .18) {
      starterPending = false;
      interactions?.emitInteraction({
        type: "ballast-arc", surface: "metal", position: points[2].position,
        floorY: 0, intensity: 1.09, actorId: bp.id,
      });
    }
  }

  function setPowerState(on, immediate = false) {
    if (powerOn === on && !immediate) return;
    leverFrom.copy(breakerLever.quaternion);
    for (const [i, point] of points.entries()) {
      const emergency = sliceFixtures[i].kind === "bulkhead" ? .28 : 0;
      drop[i] = T.MathUtils.clamp((point.intensity / mains[i] - emergency) / (1 - emergency), 0, 1);
    }
    // A quick second throw starts from the lever's current position.
    throwAt = Number(immediate);
    powerOn = on;
    age = immediate ? Infinity : 0;
    starterPending = on && !immediate;
    if (immediate || !on) crt.setPower(on, immediate);
    if (immediate) options.gi?.setPowerState(Number(on));
    if (!immediate) interactions?.emitInteraction({
      type: "door-slam", surface: "metal", position: handle, floorY: breakerTarget.y,
      intensity: .75, actorId: bp.id, local: true,
    });
    if (immediate) updatePower(0, 0);
  }
  setPowerState(false, true);

  return {
    ruin,
    physics,
    colliders,
    medkit,
    playableShellBounds,
    ballast,
    ballastLevel: () => points[ballastIndex].intensity / mains[ballastIndex],
    archRoot,
    wetPuddles,
    windowGlass,
    windowApertures: archRoot ? windowApertures : undefined,
    rainExterior,
    crtScreen,
    breakerLever,
    breakerTarget,
    get powerOn() { return powerOn; },
    setPowerState,
    updatePower,
    prepareMonitor(foreground) {
      omitFromMonitor.push(foreground);
      crt.prepare(omitFromMonitor);
    },
    updateMonitor(time, camera) { crt.update(time, camera, omitFromMonitor); },
    get monitorFrames() { return crt.frame; },
    get monitorInterference() { return crt.interference; },
    radioSpeaker,
    radioTunePoint,
    monitorSpeaker,
    setRadioPilot,
    playCrtScare(actorId) {
      crt.disturb();
      const cart = physics.cart;
      cartContact.copy(cart.position).add(cartContactOffset);
      cart.impulse(cartContact, cartShove, 4.45, actorId);
    },
    forceFireDoor(actorId) {
      if (doorPhysics.target !== 0) return;
      doorPhysics.setTarget(openAngle);
      doorPhysics.contact("door-latch", .96, actorId);
    },
    // Rich spatial metadata exposed for Audio, Infected, and Gameplay modules
    zones: house.ROOM_ZONES,
    portals: house.DOORWAY_PORTALS,
    upstairsThreatZone: house.UPSTAIRS_THREAT_ZONE,
    surfaceAt: house.surfaceAt,
    frictionAt: house.frictionAt,
    roomZoneAt: house.roomZoneAt,
    stepContact: (position, surface) => stepContact(position, surface, ruin.glassUnderfoot(position)),
    portalState: (id) => id === "fire-door"
      ? doorPhysics.opening > .82 ? "open" : doorPhysics.opening > .03 ? "ajar" : "closed"
      : house.portalState(id),
    isUnderUpstairsThreat: house.isUnderUpstairsThreat,
    takeMedkit(taken) {
      if (tin.visible === !taken) return;
      tin.visible = !taken;
      queueFixedShadows();
    },
    setDoor(open, immediate = false) {
      if (immediate && !open) physics.reset();
      else doorPhysics.setTarget(open ? openAngle : 0, immediate);
    },
    setDoorAjar(angle = ajarAngle) { doorPhysics.setTarget(angle); },
    get doorAngle() { return doorPhysics.angle; },
    get doorOpening() { return doorPhysics.opening; },
    get doorPassable() { return doorPhysics.passable; },
    updateDoor(dt, actors, playerMovement) { physics.update(dt, actors, playerMovement); },
    nearbyWalls(ray) {
      const result = solidSurfaces(ray);
      ruin.addSolidPanes(ray, result);
      return result;
    },
    solidSurfaces,
    fillAt(position, yaw, pitch) {
      return quartersLight(position, yaw, pitch, points, leaf.rotation.y,
        windowApertures.length ? windowApertures : sliceWindows, options.gi?.powerBlend);
    },
    updateShadows,
    refreshNextShadow,
    setPlanarReflection(enabled) { water?.setPlanarReflection(enabled); },
    setShadowSize(size) {
      size = Math.min(size / 2, 2048);
      if (moon.shadow.mapSize.x === size) return;
      moon.shadow.mapSize.set(size, size);
      moon.shadow.needsUpdate = true;
    },
  };
}
