import { seededRandom } from "./seeded-random.js";
import { loadScalarTexture } from "./scalar-texture.js";
import { cullCoveredProps, solidWall } from "./prop-occlusion.js";
import { mountDirections } from "./wayfinding-signs.js";
import { nearWallIndex } from "./near-wall.js";
import { batchStaticProps } from "./scenery-batches.js";
import * as T from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { factoryFloor } from "./factory-floor.js";
import { eveningSky, workshopEnvironment } from "./lighting.js";
import { createWreckage } from "./wreckage.js";
import { CABLE_SHOP } from "./annex.js";
import { fitShopDoorTrack } from "./shop-door-track.js";
import { buildCableShop, fitCableShop } from "./cable-shop.js";
import { buildPumpRoom, fitPumpRoom } from "./pump-room.js";
import { mountTransferRoller } from "./transfer-roller-view.js";
import { buildAnnex } from "./annex-world.js";
import { STAIRS, TERMINAL, DOOR, PROPS } from "./route.js";

function canvasTexture(w, h, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d"), w, h);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

export async function buildWorld(scene, renderer) {
  const ruin = createWreckage(scene);
  const sharedRoots = new Set(scene.children);
  const rng = seededRandom(92377),
    loader = new T.TextureLoader();
  async function load(path, color = false) {
    const map = await loader.loadAsync("assets/" + path);
    if (color) map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 8;
    return map;
  }
  async function scanned(
    prefix,
    color,
    metalness = 0,
    roughness = 1,
    albedo = prefix + "-color.jpg",
  ) {
    const [map, normalMap, roughnessMap] = await Promise.all([
      load(albedo, true),
      load(prefix + "-normal.jpg"),
      loadScalarTexture(prefix + "-rough.jpg", 1),
    ]);
    for (const t of [map, normalMap]) t.wrapS = t.wrapT = T.RepeatWrapping;
    const material = new T.MeshStandardNodeMaterial({
      map,
      normalMap,
      roughnessMap,
      color,
      roughness,
      metalness,
      vertexColors: true,
      normalScale: new T.Vector2(0.84, 0.84),
    });
    material.roughnessNode = T.TSL.materialReference("roughness", "float").mul(T.TSL.texture(roughnessMap).r);
    return material;
  }
  const [
    wall,
    floor,
    steel,
    ceiling,
    inspectionMark,
    quietMark,
    rover,
    yard,
    environment,
    concrete,
    floorMask,
    bayScan,
    plasterMap,
    plasterNormal,
    wetMap,
  ] = await Promise.all([
    scanned("masonry", 0xe1dfd5),
    scanned("concrete_floor_worn_02", 0xe1e0df, 0, 0.82, "floor-color.jpg"),
    scanned("rusty_metal_02", 0x746c5e, 0.58),
    scanned("plastered_wall_03", 0xf0efe8, 0, 1, "ceiling-color.jpg"),
    load("east-inspection.webp", true),
    load("quiet-bay.webp", true),
    load("rover.png", true),
    load("courtyard.jpg", true),
    workshopEnvironment(),
    load("factory-concrete.jpg", true),
    loader.loadAsync("assets/factory-floor-mask.webp"),
    scanned("bay-wall", 0xe7e2d4, 0, 0.87),
    load("fx/plaster-color.jpg", true),
    load("fx/plaster-normal.jpg"),
    loadScalarTexture("wetness.jpg", 0),
  ]);
  ruin.plaster = { map: plasterMap, normalMap: plasterNormal };
  concrete.wrapS = concrete.wrapT = T.RepeatWrapping;
  const factory = factoryFloor(floor, concrete, floorMask);
  const {
    texture: sample,
    positionWorld: position,
    mix: blend,
    vec3: rgb,
  } = T.TSL;
  const bayWall = new T.MeshStandardNodeMaterial();
  bayWall.map = bayScan.map;
  bayWall.normalMap = bayScan.normalMap;
  bayWall.normalScale.set(0.62, 0.62);
  bayWall.vertexColors = true;
  const plaster = sample(bayScan.map).rgb,
    surfaceWear = sample(bayScan.roughnessMap).r;
  const painted = position.y
    .add(plaster.r.mul(0.24))
    .smoothstep(1.12, 1.15)
    .oneMinus()
    .mul(plaster.r.smoothstep(0.07, 0.32))
    .mul(0.8);
  bayWall.colorNode = blend(
    plaster,
    plaster.mul(rgb(0.39, 0.64, 0.6)),
    painted,
  );
  bayWall.roughnessNode = surfaceWear.mul(0.33).add(0.58);
  steel.side = T.DoubleSide;
  const walls = [];
  const clearance = nearWallIndex();
  const colliders = [],
    instances = new Map();
  // Static architecture is merged by material after world-space UVs and ambient shading are baked.
  function put(
    geometry,
    material,
    x,
    y,
    z,
    rotation = [0, 0, 0],
    tile = 2.6,
    block = true,
  ) {
    const m = new T.Matrix4().compose(
      new T.Vector3(x, y, z),
      new T.Quaternion().setFromEuler(new T.Euler(...rotation)),
      new T.Vector3(1, 1, 1),
    );
    geometry.applyMatrix4(m);
    const pos = geometry.attributes.position,
      norm = geometry.attributes.normal,
      uv = geometry.attributes.uv,
      colors = [];
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i),
        py = pos.getY(i),
        pz = pos.getZ(i);
      const nx = Math.abs(norm.getX(i)),
        ny = Math.abs(norm.getY(i)),
        nz = Math.abs(norm.getZ(i));
      const side = ny < 0.55;
      const us = material === wall ? 6.9 : tile,
        vs = material === wall ? 3.45 : tile;
      const verticalUV =
        material === wall && py > 3.44 ? 0.48 + (py - 3.44) / 7.1 : py / vs;
      uv.setXY(
        i,
        (ny > nx && ny > nz ? px : nx > nz ? pz : px) / us,
        ny > nx && ny > nz ? pz / vs : verticalUV,
      );
      const room = px > 2.18;
      const lower = side ? Math.min(1, Math.max(0.4, (py + 0.15) * 1.12)) : 1;
      const edges = side
        ? 1
        : Math.min(
            1,
            0.62 + Math.min(Math.abs(px + 2), Math.abs(px - 2)) * 0.3,
          );
      const muck =
        0.91 +
        0.065 * Math.sin(px * 1.34 + pz * 0.92) +
        0.035 * Math.cos(pz * 3.3 - py * 2.1);
      const tint = side && py < 1.18 ? 0.85 : 1;
      const lum =
        lower *
        edges *
        muck *
        (room ? (material === factory.material ? 0.87 : 0.76) : 1);
      colors.push(
        lum * tint,
        lum * (0.1 + tint * 0.91),
        lum * (0.19 + tint * 0.8),
      );
    }
    geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    const key = material.uuid + block;
    if (!instances.has(key)) instances.set(key, { material, block, geoms: [] });
    instances.get(key).geoms.push(geometry);
  }
  function box(x, y, z, w, h, d, mat = wall, tile = 2.6, block = true) {
    if (mat === wall || mat === bayWall) {
      const solid = solidWall(x, y, z, w, h, d);
      if (solid) walls.push(solid);
    }
    const subdiv = (n) => Math.min(24, Math.max(1, Math.ceil(n / 0.68)));
    put(
      new T.BoxGeometry(w, h, d, subdiv(w), subdiv(h), subdiv(d)),
      mat,
      x,
      y,
      z,
      [0, 0, 0],
      tile,
      block,
    );
  }
  function beam(a, b, r, mat = steel) {
    const start = new T.Vector3(...a),
      end = new T.Vector3(...b),
      diff = end.clone().sub(start);
    const q = new T.Quaternion().setFromUnitVectors(
      new T.Vector3(0, 1, 0),
      diff.clone().normalize(),
    );
    const rot = new T.Euler().setFromQuaternion(q),
      mid = start.lerp(end, 0.5);
    put(
      new T.CylinderGeometry(r, r, diff.length(), 8),
      mat,
      ...mid.toArray(),
      [rot.x, rot.y, rot.z],
      0.75,
    );
  }
  function surface(mat, w, h, x, y, z, angle = 0) {
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = angle;
    scene.add(mesh);
    return mesh;
  }
  function decal(map, w, h, x, y, z, angle = 0) {
    return surface(
      new T.MeshStandardMaterial({
        map,
        transparent: true,
        depthWrite: false,
        roughness: 1,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
      w,
      h,
      x,
      y,
      z,
      angle,
    );
  }
  const H = 3.45,
    north = -14.2,
    south = 6;
  box(0, -0.14, (north + south) / 2, 4.35, 0.28, south - north, floor, 2.2);
  box(
    0,
    H + 0.12,
    (north + south) / 2,
    4.35,
    0.24,
    south - north,
    ceiling,
    2.9,
  );

  // Left-wall openings are genuine holes. Exterior light passes through the rusty mullions.
  const glass = canvasTexture(512, 512, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w * 0.12, h);
    g.addColorStop(0, "#c9d7e1");
    g.addColorStop(0.57, "#edf0eb");
    g.addColorStop(1, "#a6b1af");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 7000; i++) {
      ctx.fillStyle = "rgba(52,50,40," + rng() * 0.12 + ")";
      ctx.fillRect(rng() * w, rng() * h, 0.5 + rng() * 1.5, 0.5 + rng() * 3.5);
    }
    for (let i = 0; i < 220; i++) {
      ctx.fillStyle = "rgba(100,103,96,.065)";
      ctx.fillRect(rng() * w, rng() * h, 0.5 + rng(), 10 + rng() * 190);
    }
    const edge = ctx.createRadialGradient(
      w * 0.5,
      h * 0.45,
      w * 0.24,
      w * 0.5,
      h * 0.45,
      w * 0.72,
    );
    edge.addColorStop(0, "#00000000");
    edge.addColorStop(1, "#524e476f");
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, w, h);
  });
  const pane = new T.MeshBasicMaterial({
    map: glass,
    color: 0x96aab9,
    transparent: true,
    opacity: 0.21,
    depthWrite: false,
  });
  function windowAt(z, cy, width, height, outerX = -2.15) {
    // The luminous photographic-style glazing is behind the opening and casts no shadow.
    for (let row = 0; row < 2; row++)
      for (let col = 0; col < 3; col++) {
        const fw = width / 3 - 0.045,
          fh = height / 2 - 0.045;
        ruin.panel(
          outerX - 0.055,
          cy + ((row - 0.5) * height) / 2,
          z + ((col - 1) * width) / 3,
          fw,
          fh,
          pane,
          (z === -1.6 && row === 0 && col === 1) ||
            (z === -6.2 && row === 1 && col === 2),
        );
      }
    for (const dy of [-height / 2, 0, height / 2])
      box(outerX, cy + dy, z, 0.095, 0.045, width, steel, 0.65);
    for (const dz of [-width / 2, -width / 6, width / 6, width / 2])
      box(outerX, cy, z + dz, 0.09, height, 0.043, steel, 0.65);
    box(
      outerX + 0.04,
      cy - height / 2 - 0.04,
      z,
      0.47,
      0.085,
      width + 0.25,
      ceiling,
      1.5,
    );
  }
  mountDirections(surface,canvasTexture);
  let previous = south;
  for (const z of [3.0, -1.6, -6.2, -10.8]) {
    const width = 3.0,
      lo = 0.78,
      hi = 2.91,
      far = z - width / 2,
      near = z + width / 2;
    box(-2.14, H / 2, (previous + near) / 2, 0.28, H, previous - near);
    box(-2.14, lo / 2, z, 0.28, lo, width);
    box(-2.14, (hi + H) / 2, z, 0.28, H - hi, width);
    windowAt(z, (hi + lo) / 2, width, hi - lo);
    previous = far;
  }
  box(-2.14, H / 2, (previous + north) / 2, 0.28, H, previous - north);
  for (const [a, b] of [
    [south, CABLE_SHOP.hallDoor[1]],
    [CABLE_SHOP.hallDoor[0], DOOR.near],
    [DOOR.far, north],
  ])
    box(2.14, H / 2, (a + b) / 2, 0.28, H, a - b);
  box(
    2.14,
    (H + 2.38) / 2,
    (DOOR.near + DOOR.far) / 2,
    0.28,
    H - 2.38,
    DOOR.near - DOOR.far,
  );
  for (const z of [DOOR.near, DOOR.far])
    box(2.13, 1.18, z, 0.32, 2.36, 0.065, steel);
  box(4.14, -0.13, -4.5, 4.25, 0.26, 6.4, floor, 2.2);
  box(4.14, H + 0.12, -4.5, 4.25, 0.24, 6.4, ceiling);

  for (const z of [-7.6, -1.4]) box(4.14, H / 2, z, 4.25, H, 0.2);
  // Under the left run the lower hall terminates; on the right the return run meets the terminal.
  box(1.04, 1.75, -14.3, 2.08, 3.5, 0.19);
  box(0, 5.12, -14.15, 4.24, 3.27, 0.25);
  box(0, 6.75, -18.1, 4.35, 0.26, 8.0, ceiling);
  box(0, 3.35, -22.12, 4.4, 6.7, 0.24);
  box(2.13, 3.35, -18.1, 0.26, 6.7, 8.0);
  box(-2.13, 1.42, -18.1, 0.26, 2.84, 8.0);
  box(-2.13, 6.02, -18.1, 0.26, 1.36, 8.0);
  for (const [a, b] of [
    [-14.2, -16.55],
    [-19.75, -22.05],
  ])
    box(-2.13, 4.1, (a + b) / 2, 0.26, 2.53, a - b);
  windowAt(-18.15, 4.1, 3.2, 2.52);
  box(-1.03, -0.12, -14.8, 2.1, 0.24, 1.2, floor);
  box(1.02, STAIRS.rise * 2 - 0.11, -14.8, 2.02, 0.22, 1.2, floor);
  box(0, STAIRS.rise - 0.12, -21.25, 4.1, 0.24, 1.5, floor);
  box(0, -0.21, -18.13, 4.35, 0.3, 8.01, floor);
  const run = STAIRS.near - STAIRS.far,
    tread = run / STAIRS.steps;
  for (const [sx, sy, sign] of [
    [-1.04, 0.5, 1],
    [1.04, 1.5, -1],
  ]) {
    put(
      new T.BoxGeometry(1.99, 0.26, Math.hypot(run, STAIRS.rise)),
      ceiling,
      sx,
      STAIRS.rise * sy - 0.19,
      (STAIRS.near + STAIRS.far) / 2,
      [sign * Math.atan2(STAIRS.rise, run), 0, 0],
      2.2,
    );
  }
  for (let i = 0; i < STAIRS.steps; i++) {
    for (const [x, rev] of [
      [-1.04, false],
      [1.04, true],
    ]) {
      const top =
        STAIRS.rise * (rev ? 2 - i / STAIRS.steps : (i + 1) / STAIRS.steps);
      box(
        x,
        top - 0.13,
        STAIRS.near - (i + 0.5) * tread,
        1.99,
        0.26,
        tread + 0.012,
        floor,
        2.4,
      );
    }
  }
  for (const [x, y1, y2] of [
    [-0.095, 0, STAIRS.rise],
    [0.095, STAIRS.rise * 2, STAIRS.rise],
  ]) {
    for (let i = 0; i <= 4; i++) {
      const t = i / 4,
        z = STAIRS.near - run * t,
        y = y1 + (y2 - y1) * t;
      beam([x, y, z], [x, y + 0.91, z], 0.022);
    }
    for (const h of [0.43, 0.9])
      beam(
        [x, y1 + h, STAIRS.near],
        [x, y2 + h, STAIRS.far],
        h > 0.5 ? 0.035 : 0.014,
      );
  }
  // Service conduit and shallow pendant shades follow the supplied corridor frames.
  for (const [x, a, b] of [
    [1.83, 5.7, -14.08],
    [-1.2, 5.7, -0.92],
    [-1.2, -1.92, -14.08],
  ])
    beam([x, H - 0.075, a], [x, H - 0.075, b], 0.018);
  const cordRubber = new T.MeshStandardMaterial({
    color: 0x302d28,
    roughness: 0.8,
  });
  for (const z of [2.0, -4.3, -10.6, -19.8]) {
    const y = z < -15 ? 6.59 : H;
    beam([0, y, z], [0, y - 0.44, z], 0.011);
    ruin.electric.addWire(
      [
        [0.55, y - 0.025, z + 0.16],
        [0.34, y - 0.23, z + 0.12],
        [0.17, y - 0.36, z + 0.06],
        [0.025, y - 0.43, z],
      ],
      0.013,
      cordRubber,
      true,
      ["hall" + z],
    );
    put(
      new T.ConeGeometry(0.265, 0.14, 24, 1, true),
      steel,
      0,
      y - 0.48,
      z,
      [0, 0, 0],
      0.35,
    );
    const bulb = new T.Mesh(
      new T.SphereGeometry(0.037, 10, 6),
      new T.MeshStandardMaterial({
        color: 0x534a3c,
        emissive: 0xffd7a0,
        emissiveIntensity: 2.8,
        roughness: 0.42,
      }),
    );
    bulb.position.set(0, y - 0.53, z);
    const practical = new T.PointLight(0xffd299, 8, 5.5, 2);
    practical.position.copy(bulb.position);
    practical.position.y -= 0.05;
    scene.add(bulb, practical);
    const bounds = new T.Box3(
      new T.Vector3(-0.24, y - 0.58, z - 0.24),
      new T.Vector3(0.24, y - 0.4, z + 0.24),
    );
    ruin.electric.lamp("hall" + z, practical, bounds, bulb.material);
  }
  for (const [map, w, h, x, y, z, angle] of [
    [inspectionMark, 2.35, 1.175, 1.992, 1.6, 1, -Math.PI / 2],
    [inspectionMark, 1.65, 0.825, 0.32, 3.46, -21.985, 0],
    [quietMark, 1.88, 0.94, 8.75, 1.52, -7.885, 0],
    [quietMark, 1.48, 0.74, 16.115, 1.5, -16.42, Math.PI / 2],
  ])
    decal(map, w, h, x, y, z, angle);
  // Small, irregular fractures lie flat. Concentration grows against the walls and around doorways.
  const chipShape = new T.IcosahedronGeometry(1, 0);
  const chips = new T.InstancedMesh(
    chipShape,
    new T.MeshStandardMaterial({ roughness: 0.97, map: ceiling.map }),
    1100,
  );
  const o = new T.Object3D(),
    c = new T.Color();
  for (let i = 0; i < chips.count; i++) {
    const room = i > 825 && i < 935,
      landing = i >= 935 && i < 990,
      stair = i >= 990;
    const z = stair
      ? STAIRS.far + 0.12 + rng() * (run - 0.24)
      : landing
        ? -20.77 - rng() * 1.0
        : room
          ? -1.69 - rng() * 5.55
          : 5.75 - rng() * 19.63;
    const x = stair
      ? (rng() < 0.5 ? -1 : 1) * (0.18 + rng() * 1.69)
      : room
        ? 2.48 + rng() * 3.25
        : (rng() < 0.5 ? -1 : 1) * (1.93 * (1 - rng() ** 2.4));
    const size = 0.02 + rng() ** 2 * 0.14,
      thickness = size * (0.035 + rng() * 0.15);
    const stairIndex = Math.floor((STAIRS.near - z) / tread);
    const base = stair
      ? STAIRS.rise *
        (x > 0
          ? 2 - stairIndex / STAIRS.steps
          : (stairIndex + 1) / STAIRS.steps)
      : landing
        ? STAIRS.rise
        : 0;
    o.position.set(x, base + thickness * 0.72, z);
    o.scale.set(size, thickness, size * (0.45 + rng()));
    o.rotation.set(rng() * 0.2, rng() * 6.28, rng() * 0.14);
    o.updateMatrix();
    chips.setMatrixAt(i, o.matrix);
    const g = 0.07 + rng() ** 2.8 * 1.12;
    c.setRGB(g * 0.99, g * 0.97, g * 0.93);
    chips.setColorAt(i, c);
  }
  chips.receiveShadow = true;
  chips.castShadow = true;
  scene.add(chips);

  buildAnnex({
    ruin,
    scene,
    box,
    beam,
    surface,
    canvasTexture,
    wall,
    floor: factory.material,
    bayWall,
    ceiling,
    steel,
  });
  buildCableShop({scene, box, beam, surface, canvasTexture, floor, ceiling, steel, ruin});
  buildPumpRoom({scene, ruin, box, beam, put, surface, canvasTexture, floor:factory.material, concreteMap:concrete, ceiling, steel});
  for (const { material, geoms, block } of instances.values()) {
    const mesh = new T.Mesh(mergeGeometries(geoms), material);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    scene.add(mesh);
    if (block) {
      colliders.push(mesh);
      clearance.addArchitecture(mesh, geoms);
    }
    geoms.forEach((g) => g.dispose());
  }

  const loader3d = new GLTFLoader();
  const propNames = [...new Set(PROPS.map(p => p.model))];
  const [kit, propModels, updateRoller] = await Promise.all([
    loader3d.loadAsync("assets/props/cable-kit/kit.gltf"),
    Promise.all(propNames.map(name =>
      loader3d.loadAsync("assets/props/" + name + "/" + name + ".gltf")
    )),
    mountTransferRoller(scene),
    fitCableShop({scene, loader3d, load, surface, colliders, clearance}),
    fitShopDoorTrack({scene, loader3d, colliders, clearance}),
    fitPumpRoom({scene, loader3d, load, surface, colliders, clearance}),
  ]);
  ruin.dress(kit.scene, ceiling, steel);
  const props = new Map(propNames.map((name, i) => [name, propModels[i].scene]));
  const placements = [];
  for (const p of PROPS) {
    const obj = props.get(p.model).clone(true);
    const bounds = new T.Box3().setFromObject(obj),
      center = bounds.getCenter(new T.Vector3()),
      scale = p.height / (bounds.max.y - bounds.min.y);
    const mount = new T.Group();
    obj.position.set(
      -center.x * scale,
      -bounds.min.y * scale,
      -center.z * scale,
    );
    obj.scale.setScalar(scale);
    mount.add(obj);
    mount.position.set(p.x, p.y || 0, p.z);
    mount.rotation.y = p.yaw;
    const damagedLamp =
      p.model === "hanging_industrial_lamp" && p.x === 11 && p.z === -0.5;
    if (damagedLamp) {
      mount.rotation.z = 0.18;
      mount.position.x += 0.135;
    }
    obj.traverse((mesh) => {
      if (mesh.isMesh) {
        mesh.castShadow = mesh.receiveShadow = true;
        if (
          p.model === "hanging_industrial_lamp" &&
          mesh.material.name.endsWith("_glass")
        ) {
          mesh.material = mesh.material.clone();
          mesh.material.emissive.set(
            p.x > 26 && p.z > -8 ? 0xffcb93 : 0xffe3b7,
          );
          mesh.material.emissiveIntensity = 2.8;
          mount.updateWorldMatrix(true, true);
          const bounds = new T.Box3()
              .setFromObject(mount)
              .expandByScalar(0.004),
            meshes = [];
          mount.traverse((o) => {
            if (o.isMesh) meshes.push(o);
          });
          ruin.electric.bulb(p.x + "," + p.z, mesh.material, bounds, meshes);
        }
        mesh.userData.surface = /crate|chair|cardboard/.test(p.model)
          ? "wood"
          : "metal";
        colliders.push(mesh);
        clearance.add(mesh);
      }
    });
    scene.add(mount);
    placements.push({ prop: p, mount });
  }
  const scannedMeshes = batchStaticProps(scene, placements);
  if (renderer) cullCoveredProps(renderer, scene, scannedMeshes, walls);
  // A single low-resolution planar reflection serves both connected ground-floor slabs.
  const { reflector, texture, positionWorld, vec2, vec3 } = T.TSL;
  const reflection = reflector({
    resolutionScale: 0.38,
    bounces: false,
    samples: 0,
  });
  const ripple = texture(floor.normalMap, positionWorld.xz.mul(0.63))
    .rg.sub(0.5)
    .mul(0.024);
  reflection.uvNode = reflection.uvNode.add(ripple);
  const wet = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
  });
  wet.colorNode = reflection.rgb.mul(vec3(0.87, 0.91, 0.93));
  const mask = texture(wetMap, positionWorld.xz.mul(vec2(0.23, 0.17))).r;
  wet.opacityNode = T.TSL.select(
    positionWorld.x.greaterThan(6),
    factory.wet.mul(0.38),
    mask.smoothstep(0.4, 0.85).mul(0.4),
  );
  const sheet = new T.Mesh(new T.PlaneGeometry(3.98, 20.15), wet);
  sheet.rotation.x = -Math.PI / 2;
  sheet.position.set(0, 0.0025, -4.11);
  sheet.add(reflection.target);
  scene.add(sheet);
  const sideSheet = new T.Mesh(new T.PlaneGeometry(3.76, 5.94), wet);
  sideSheet.rotation.x = -Math.PI / 2;
  sideSheet.position.set(4.1, 0.0025, -4.5);
  scene.add(sideSheet);
  const baySheet = new T.Mesh(new T.PlaneGeometry(30, 28), wet);
  baySheet.rotation.x = -Math.PI / 2;
  baySheet.position.set(21, 0.003, -7);
  scene.add(baySheet);
  const terminal = new T.Group();
  terminal.position.set(TERMINAL.x, TERMINAL.y, TERMINAL.z);
  terminal.rotation.y = Math.PI;
  scene.add(terminal);
  const panel = new T.Mesh(
    new T.BoxGeometry(1.32, 1.34, 0.085),
    new T.MeshStandardMaterial({
      color: 0x2c302e,
      metalness: 0.42,
      roughness: 0.67,
    }),
  );
  terminal.add(panel);
  const terminalTex = canvasTexture(640, 640, (ctx, w, h) => {
    ctx.fillStyle = "#d6d4c8";
    ctx.fillRect(0, 0, w, h);
    const img = rover.image,
      rw = (img.width / img.height) * 455;
    ctx.drawImage(img, (w - rw) / 2, 72, rw, 455);
    ctx.fillStyle = "#25241f";
    ctx.font = "33px monospace";
    ctx.fillText("ROVER", 32, 52);
    ctx.fillRect(32, 70, 576, 2);
    ctx.fillRect(32, 544, 576, 2);
    ctx.font = "20px monospace";
    ctx.fillText("FIELD LINK  /  03", 32, 593);
  });
  const screen = new T.Mesh(
    new T.PlaneGeometry(1.22, 1.22),
    new T.MeshBasicMaterial({ map: terminalTex }),
  );
  screen.position.z = 0.046;
  terminal.add(screen);
  // The courtyard is only visible through the windows. Sample its original
  // panorama directly so each client can skip a six-face 2048px render target.
  yard.wrapS = T.RepeatWrapping;
  const skyDirection = T.TSL.backgroundRotation.mul(T.TSL.normalWorldGeometry).xyz.normalize();
  scene.backgroundNode = T.TSL.texture(yard, T.TSL.equirectUV(skyDirection));
  scene.backgroundIntensity = 0.43;
  scene.backgroundRotation.y = 0.78;
  scene.environment = environment;
  scene.environmentIntensity = 0.128;
  scene.fog = new T.FogExp2(0x384551, 0.016);
  scene.add(new T.HemisphereLight(0xbacfe3, 0x887565, 0.31));
  const sun = new T.DirectionalLight(0xc4d7ed, 2.10);
  sun.target.position.set(14, 0, -5);
  sun.position.copy(sun.target.position).add(eveningSky);
  sun.castShadow = true;
  sun.shadow.autoUpdate = false;
  sun.shadow.needsUpdate = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, {
    left: -29,
    right: 29,
    top: 23,
    bottom: -23,
    near: 0.5,
    far: 95,
  });
  sun.shadow.normalBias = 0.014;
  sun.shadow.bias = -0.00016;
  scene.add(sun, sun.target);
  // Cool reflected window light reaches the wall opposite each opening.
  for (const z of [3, -1.6, -6.2, -10.8, -18.1]) {
    const light = new T.PointLight(0xc0d6ee, z < -15 ? 9.6 : 6.5, 8, 2);
    light.position.set(-2.05, z < -15 ? 4.25 : 1.85, z);
    scene.add(light);
  }
  const fill = new T.PointLight(0xffbd75, 3.4, 6, 2);
  fill.position.set(4.3, 2.3, -5.2);
  scene.add(fill);
  const notice = canvasTexture(480, 640, (ctx, w, h) => {
    ctx.fillStyle = "#c3c0b3";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#333531";
    ctx.font = "36px Zeno, serif";
    ctx.fillText("巡检维修部", 25, 58);
    ctx.fillRect(25, 82, w - 50, 2);
    const image = rover.image,
      rw = (image.width / image.height) * 420;
    ctx.drawImage(image, (w - rw) / 2, 92, rw, 420);
    ctx.fillRect(25, 525, w - 50, 2);
    ctx.font = "42px Zeno, serif";
    ctx.fillText("ROVER", 24, 584);
    ctx.font = "17px monospace";
    ctx.fillText("FIELD LINK", w - 144, 579);
  });
  surface(
    new T.MeshStandardMaterial({ map: notice, roughness: 1 }),
    0.53,
    0.71,
    1.989,
    1.68,
    -5.57,
    -Math.PI / 2,
  );
  const factoryRoots = scene.children.filter(root => !sharedRoots.has(root));
  let lastShadow = -Infinity;
  function updateShadows(time, force = false) {
    if (force || time - lastShadow >= 1 / 14) {
      sun.shadow.needsUpdate = true;
      lastShadow = time;
    }
  }
  return {
    colliders,
    nearbyWalls: clearance.nearby,
    terminal,
    updateShadows,
    setShadowSize(size) {
      if (sun.shadow.mapSize.x === size) return;
      sun.shadow.mapSize.set(size, size);
      sun.shadow.needsUpdate = true;
    },
    ruin,
    campaignProps: {
      updateRoller,
      showFactory(show) {
        for (const root of factoryRoots) {
          if (show) scene.add(root);
          else root.removeFromParent();
        }
      },
      addYardCollider(mesh) {
        colliders.push(mesh);
        clearance.add(mesh);
      },
      addMetalCollider(mesh) {
        mesh.userData.surface = "metal";
        colliders.push(mesh);
        clearance.add(mesh);
      },
      respirator: props.get("old_gas_mask"),
      supplyBox: props.get("cardboard_box_01"),
      recordCase: props.get("metal_toolbox"),
    },
  };
}
