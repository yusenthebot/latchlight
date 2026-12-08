import { seededRandom } from "./seeded-random.js";
// Cosmetic damage is shared by the solo and LAN renderers. It never alters player collision.
import * as T from "three/webgpu";
import { createElectrical } from "./electrical.js";
import { floorAt } from "./route.js";

import { fracturePane, paneCoverage, paneUV, pieceAt, shardLandingTime } from "./pane-fracture.js";

function drawPane(pane) {
  const { texture, pieces, missing } = pane;
  const size = texture.image.width;
  const g = texture.image.getContext("2d", { willReadFrequently: true });
  g.clearRect(0, 0, size, size);
  g.save();
  g.scale(size, size);
  for (const [i, polygon] of pieces.entries()) {
    if (missing.has(i)) continue;
    g.save();
    g.beginPath();
    polygon.forEach(([x,y], n) => n ? g.lineTo(x,y) : g.moveTo(x,y));
    g.closePath();
    g.clip();
    g.globalAlpha = 0.24;
    g.drawImage(pane.clean.map.image, 0, 0, 1, 1);
    g.globalAlpha = 1;
    g.lineWidth = 1.0 / size;
    g.strokeStyle = "rgba(203,225,230,.72)";
    g.stroke();
    // A fine stress line follows part of the perimeter of the opening.
    const [a, bend, b] = polygon, d = polygon.at(-1), c = polygon.at(-3);
    const fraction = 0.25 + ((pane.seed + i * 71) % 63) / 140;
    const bx = a[0] + (b[0]-a[0])*fraction, by = a[1] + (b[1]-a[1])*fraction;
    const cx = d[0] + (c[0]-d[0])*(fraction+0.09), cy = d[1] + (c[1]-d[1])*(fraction+0.09);
    g.beginPath();
    g.moveTo(bx, by);
    g.lineTo(bx*0.49+cx*0.51, by*0.46+cy*0.54);
    if (i%4) g.lineTo(cx, cy);
    g.lineWidth = 0.55 / size;
    g.strokeStyle = "rgba(167,194,199,.6)";
    g.stroke();
    if (i%3 === 1) {
      g.beginPath();
      g.moveTo(bend[0], bend[1]);
      g.lineTo(bx*0.65+cx*0.35, by*0.61+cy*0.39);
      g.stroke();
    }
    // The exposed lip catches more light than an unbroken seam.
    g.beginPath();
    g.moveTo(d[0], d[1]);
    g.lineTo(a[0], a[1]);
    g.lineWidth = 1.7 / size;
    g.strokeStyle = "rgba(221,239,237,.9)";
    g.stroke();
    g.restore();
  }
  g.restore();
  // Canvas antialiasing can vary by graphics backend. Keep the visible opening tied
  // to the same piece geometry as collision and the falling fragment.
  pane.coverage = paneCoverage(pieces, size);
  pane.pixels = g.getImageData(0, 0, size, size);
  const data = pane.pixels.data;
  for (let i = 0; i < pane.coverage.length; i++) {
    const alpha = 4*i+3;
    data[alpha] = pane.coverage[i] ? Math.max(1, data[alpha]) : 0;
  }
  g.putImageData(pane.pixels, 0, 0);
  texture.needsUpdate = true;
}

function fragmentGeometry() {
  const s = new T.Shape();
  s.moveTo(-0.55, -0.3);
  s.lineTo(-0.32, 0.49);
  s.lineTo(0.19, 0.4);
  s.lineTo(0.56, -0.3);
  s.lineTo(0.1, -0.44);
  s.closePath();
  const geo = new T.ExtrudeGeometry(s, { depth: 0.14, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}
export function createWreckage(scene, groundAt = floorAt) {
  const electric = createElectrical(scene, groundAt);
  const panes = [],
    batches = [],
    clockPoint = new T.Vector3(),
    dummy = new T.Object3D();
  const specs = {
    plaster: [fragmentGeometry(), 0xccbd9e, 0, 0.88, 84],
    wood: [fragmentGeometry(), 0x976c41, 0, 0.91, 52],
    glass: [fragmentGeometry(), 0xa7cbd1, 0.65, 0.18, 84],
    brass: [
      new T.CylinderGeometry(0.26, 0.24, 1, 8).rotateZ(Math.PI / 2),
      0xb88d50,
      0.82,
      0.26,
      48,
    ],
  };
  const pools = {};
  for (const [name, [geo, color, metalness, roughness, cap]] of Object.entries(
    specs,
  )) {
    const mesh = new T.InstancedMesh(
      geo,
      new T.MeshStandardMaterial({ color, roughness, metalness }),
      cap,
    );
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    mesh.receiveShadow = true;
    scene.add(mesh);
    pools[name] = { name, mesh, cap, next: 0, items: [] };
    batches.push(pools[name]);
  }
  const vec = (x, y, z) => new T.Vector3(x, y, z);
  function toss(type, p, velocity, size, random = Math.random, bornAt = null) {
    const pool = pools[type],
      index = pool.next++ % pool.cap;
    const item = (pool.items[index] ??= {
      pos: new T.Vector3(),
      velocity: new T.Vector3(),
      scale: new T.Vector3(),
      rot: new T.Euler(),
    });
    item.pos.copy(p);
    item.velocity.copy(velocity);
    item.scale.set(
      size,
      size,
      type === "wood"
        ? size * 0.24
        : type === "brass"
          ? size
          : size * (0.5 + random() * 0.6),
    );
    item.rot.set(random() * 4, random() * 6, random() * 3);
    item.spin = (random() - 0.5) * 17;
    item.bounces = 0;
    item.rest = false;
    item.bornAt = bornAt;
    item.step = 0;
    pool.mesh.count = Math.max(pool.mesh.count, index + 1);
  }
  function debris(p, n, type, wear = 1, eventId, bornAt = null) {
    if (!pools[type] || type === "brass") return;
    const random = eventId === undefined ? Math.random : seededRandom(Math.imul(eventId, 2654435761));
    for (
      let i = 0;
      i <
      (type === "glass" ? Math.ceil(13 * wear) : type === "plaster" ? 5 + Math.min(5, wear) : 5);
      i++
    ) {
      const v = n.clone().multiplyScalar(0.27 + random() * 1.2);
      v.x += (random() - 0.5) * 1.8;
      v.y += random() * 1.3;
      v.z += (random() - 0.5) * 1.9;
      toss(
        type,
        p,
        v,
        ((type === "glass" ? 0.018 * wear : 0.025) + random() * (type === "glass" ? 0.045 : 0.072)) *
          (type === "plaster" && i < 2 ? 1 + wear * 0.2 : 1),
        random, bornAt,
      );
    }
  }
  const looseGlass = [];
  const shardMaterial = new T.MeshStandardMaterial({
    color: 0xb3cacd, metalness: 0.26, roughness: 0.2, transparent: true,
    opacity: 0.52, side: T.DoubleSide, depthWrite: false,
  });
  function removeShard(index) {
    const [{ mesh }] = looseGlass.splice(index, 1);
    scene.remove(mesh);
    mesh.geometry.dispose();
  }
  function dropPiece(pane, index, direction, age, time) {
    if (age >= 7) return;
    const polygon = pane.pieces[index];
    const shape = new T.Shape();
    polygon.forEach(([u,v], i) => {
      const x = (u - 0.5) * pane.w, y = (0.5 - v) * pane.h;
      if (i) shape.lineTo(x,y);
      else shape.moveTo(x,y);
    });
    shape.closePath();
    const geo = new T.ShapeGeometry(shape);
    geo.computeBoundingBox();
    const center = geo.boundingBox.getCenter(new T.Vector3());
    geo.translate(-center.x,-center.y,0);
    const mesh = new T.Mesh(geo, shardMaterial);
    mesh.rotation.y = Math.PI / 2;
    mesh.position.set(pane.x, pane.y + center.y, pane.z - center.x);
    if (looseGlass.length === 20) removeShard(0);
    const shard = {
      mesh, age, bornAt: time === null ? null : time-age, origin: mesh.position.clone(), direction,
      spin: direction * (2.2 + ((pane.seed + index * 149) % 211) / 85),
    };
    looseGlass.push(shard);
    placeShard(shard);
    scene.add(mesh);
  }
  function placeShard({ mesh, age, origin, direction, spin }) {
    // All panes are outside the west windows. A fragment comes to rest on the floor below.
    const floor = groundAt(origin.x, origin.z, origin.y) + 0.009;
    const landing = shardLandingTime(origin.y - floor);
    const t = Math.min(age, landing);
    mesh.position.set(origin.x + direction * 0.42 * t, origin.y - 0.25*t - 4.6*t*t, origin.z);
    if (age >= landing) mesh.rotation.set(-Math.PI/2, 0, spin*t*0.65);
    else mesh.rotation.set(0, Math.PI/2 + spin*t, spin*t*0.65);
  }
  function glassUnderfoot(point) {
    return looseGlass.some(({ mesh, age, origin }) =>
      age >= shardLandingTime(origin.y - mesh.position.y) &&
      Math.abs(point.y - mesh.position.y) < .16 &&
      Math.hypot(point.x - mesh.position.x, point.z - mesh.position.z) < .32);
  }
  function doorDust(point, intensity, eventId) {
    if (intensity < .27) return;
    debris(vec(point.x, point.y, point.z), vec(0, -.32, 0), "plaster", intensity * .62, eventId);
  }
  // Small interactive dressing for the existing records room and fire vestibule.
  // The scanned chair, toolbox and cartons are bound where their models are mounted.
  function dressPhysics(physics) {
    const steel = new T.MeshStandardMaterial({ color: 0x585b52, metalness: .58, roughness: .7, side: T.DoubleSide });
    const paper = new T.MeshStandardMaterial({ color: 0xa69975, roughness: .85 });
    const rubber = new T.MeshStandardMaterial({ color: 0x20201c, roughness: .86 });
    const amber = new T.MeshStandardMaterial({ color: 0x534123, metalness: .12, roughness: .29 });
    const mesh = (geometry, material, y) => {
      const part = new T.Mesh(geometry, material);
      part.position.y = y;
      part.castShadow = part.receiveShadow = true;
      part.layers.enable(1);
      return part;
    };
    function prop(name, surface, mass, [x, z], pieces, angle = 0) {
      const root = new T.Group();
      root.name = name;
      root.position.set(x, .005, z);
      root.rotation.y = angle;
      for (const part of pieces) {
        part.userData.surface = surface === "cardboard" ? "wood" : surface === "glass" ? "glass" : surface;
        root.add(part);
      }
      scene.add(root);
      physics.bindClutter(root, { material: surface, mass });
    }
    const clip = mesh(new T.BoxGeometry(.07, .015, .029), steel, .017);
    clip.position.z = -.146;
    prop("Dropped records clipboard", "wood", .44, [-1.39, 1.14], [
      mesh(new T.BoxGeometry(.235, .013, .334), rubber, .008),
      mesh(new T.BoxGeometry(.218, .003, .291), paper, .016),
      clip,
    ], -.57);
    prop("Empty steel waste bin", "metal", 2.2, [-3.36, 1.74], [
      mesh(new T.CylinderGeometry(.14, .113, .31, 22, 1, true), steel, .16),
      mesh(new T.CylinderGeometry(.114, .114, .012, 22), rubber, .017),
      mesh(new T.TorusGeometry(.138, .007, 6, 22).rotateX(-Math.PI / 2), steel, .316),
    ]);
    const can = mesh(new T.CylinderGeometry(.034, .034, .107, 18).rotateZ(Math.PI / 2), steel, .034);
    prop("Discarded drink can", "metal", .15, [1.34, 2.32], [can], .28);
    const bottleGeometry = new T.LatheGeometry([
      [0, 0], [.032, 0], [.037, .012], [.037, .163], [.017, .195], [.015, .221], [.019, .224], [.019, .231],
    ].map(([x, y]) => new T.Vector2(x, y)), 18).rotateZ(Math.PI / 2);
    const bottle = mesh(bottleGeometry, amber, .038);
    bottle.position.x = .115;
    prop("Discarded glass bottle", "glass", .38, [-.43, -2.47], [bottle], -.29);
    for (const [i, x, z] of [[0, -.58, -2.63], [1, .12, -2.8], [2, 2.68, 2.39]]) {
      const chunk = fragmentGeometry().scale(.15, .092, .12);
      prop("Loose plaster " + i, "debris", .34, [x, z], [mesh(chunk, paper, .034)], .48 + i);
    }
    const cable = new T.Group();
    cable.name = "Loose return-pipe cable";
    cable.position.set(-.39, 2.71, -.05);
    const curve = new T.CatmullRomCurve3([[0, 0, 0], [-.04, -.14, .04], [.04, -.34, .035],
      [.11, -.57, -.01], [.125, -.63, -.045]].map(p => new T.Vector3(...p)));
    cable.add(mesh(new T.TubeGeometry(curve, 16, .009, 6), rubber, 0));
    scene.add(cable);
    physics.bindFixture(cable, { length: .61 });
  }
  function updateShards(dt, time) {
    for (let i = looseGlass.length - 1; i >= 0; i--) {
      const shard = looseGlass[i];
      shard.age = shard.bornAt === null ? shard.age + dt : Math.max(0, time - shard.bornAt);
      if (shard.age >= 7) removeShard(i);
      else placeShard(shard);
    }
  }
  function shadePane(p, u, v) {
    if (!p.broken) {
      const c = document.createElement("canvas");
      c.width = c.height = 256;
      p.texture = new T.CanvasTexture(c);
      p.texture.colorSpace = T.SRGBColorSpace;
      p.glass.material = new T.MeshStandardMaterial({
        map: p.texture, transparent: true, side: T.DoubleSide, depthWrite: false,
        roughness: 0.32, metalness: 0.08,
      });
      if (p.authored) {
        p.authored.visible = false;
        p.glass.visible = true;
      }
    }
    p.pieces = fracturePane(u, v, p.seed);
    p.missing = new Set();
    p.broken = true;
    drawPane(p);
  }
  function panel(x, y, z, w, h, clean, initial, authored = null) {
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), clean);
    mesh.userData.surface="glass";
    mesh.position.set(x, y, z);
    mesh.rotation.y = Math.PI / 2;
    mesh.visible = !authored;
    scene.add(mesh);
    const p = {
      x,
      y,
      z,
      w,
      h,
      clean,
      glass: mesh,
      initial,
      authored,
      broken: false,
      seed: 657 + panes.length * 137,
    };
    panes.push(p);
    if (initial) shadePane(p, 0.43, 0.39);
    return mesh;
  }
  function crossGlass(start, end, audio, age, time, contacts) {
    const dx = end.x - start.x;
    if (Math.abs(dx) < 0.00001) return;
    for (const p of panes) {
      const t = (p.x - start.x) / dx;
      if (t < 0 || t > 1) continue;
      clockPoint.lerpVectors(start, end, t);
      const uv = paneUV(p, clockPoint);
      if (!uv) continue;
      const { u, v } = uv;
      const fractured = p.broken;
      if (fractured) {
        const index = pieceAt(p.pieces, u, v);
        if (index < 0 || p.missing.has(index)) continue;
        p.missing.add(index);
        for (let i = 0; i < p.coverage.length; i++) {
          if (p.coverage[i] === index+1) p.pixels.data[4*i+3] = 0;
        }
        p.texture.image.getContext("2d").putImageData(p.pixels, 0, 0);
        p.texture.needsUpdate = true;
        dropPiece(p, index, Math.sign(dx), age, time);
      } else {
        shadePane(p, u, v);
      }
      if (audio) {
        const point = clockPoint.clone();
        const scatter = () => {
          debris(point, vec(Math.sign(dx)*0.28, 0.05, 0), "glass", fractured ? 0.45 : 1);
          audio.glass(point, fractured ? 0.38 : 1);
        };
        if (contacts) contacts.push(scatter);
        else scatter();
      }
    }
  }
  const black = new T.MeshStandardMaterial({
      color: 0x282623,
      roughness: 0.69,
    }),
    brown = black.clone();
  brown.color.set(0x44372c);
  function cable(coords, r, mat, light) {
    electric.addWire(coords, r, mat, true, [light]);
  }
  function hanging(x, y, z, pts, phase) {
    electric.addWire(
      pts.map(([a, b, c]) => [a + x, b + y, c + z]),
      0.02,
      phase % 2 ? brown : black,
      false,
    );
  }
  function dress(kit, ceiling, steel) {
    // A void behind a delaminated ceiling, with two torn faces catching the window light.
    const fragment = fragmentGeometry();
    const backing = new T.MeshStandardMaterial({
      color: 0x786651,
      roughness: 0.98,
      map: ceiling.map,
      normalMap: ceiling.normalMap,
    });
    function fracturedSlab(seed) {
      const shape = new T.Shape();
      for (let k = 0; k < 52; k++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const a = (k * Math.PI) / 26,
          r = 0.42 + 0.08 * Math.cos(a * 3 + 0.6) + 0.12 * (seed / 4294967296);
        const x = r * Math.cos(a),
          y = r * Math.sin(a);
        if (k === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
      }
      shape.closePath();
      const g = new T.ExtrudeGeometry(shape, {
        depth: 0.18,
        bevelEnabled: false,
      });
      g.rotateX(-Math.PI / 2);
      g.center();
      return g;
    }
    function slab(x, y, z, w, h, d, rx, rz, material) {
      const mesh = new T.Mesh(
        fracturedSlab(Math.round((4 + x) * 1754)),
        material,
      );
      mesh.scale.set(w, h, d);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, 0.16, rz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
    }
    slab(-0.51, 3.425, -1.65, 2.17, 0.16, 1.43, 0, 0, backing);
    const mortar = new T.MeshStandardMaterial({
      color: 0xa39378,
      roughness: 0.97,
      map: ceiling.map,
    });
    slab(-0.6, 3.32, -2.06, 1.16, 0.24, 0.43, -0.43, -0.11, mortar);
    slab(0.21, 3.27, -1.49, 0.63, 0.27, 0.72, 0.51, 0.28, mortar);
    for (let i = 0; i < 3; i++) {
      const lath = new T.Mesh(
        new T.BoxGeometry(0.034, 0.038, 0.85 - i * 0.081),
        steel,
      );
      lath.position.set(-0.97 + i * 0.34, 3.375, -1.54);
      lath.rotation.x = 0.04 + i * 0.067;
      scene.add(lath);
    }
    // Stable scatter: the collapsed pieces collect below the opening and along the sill.
    const rubble = new T.InstancedMesh(fragment, mortar, 68);
    let seed = 10403;
    const rand = () =>
      (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < rubble.count; i++) {
      const collapse = i < 32,
        size = 0.06 + rand() ** 2 * 0.29;
      const x = collapse ? -0.67 + (rand() - 0.5) * 1.68 : -1.9 + rand() * 0.4;
      const z =
        (i < 48 ? -1.7 : -6.1) + (rand() - 0.5) * (collapse ? 1.7 : 2.2);
      dummy.position.set(x, floorAt(x, z) + size * 0.08 + 0.003, z);
      dummy.scale.set(size, size * 0.65, size * (0.5 + rand() * 0.7));
      dummy.rotation.set(rand() * 0.08, rand() * 6.28, rand() * 0.1);
      dummy.updateMatrix();
      rubble.setMatrixAt(i, dummy.matrix);
    }
    rubble.castShadow = true;
    rubble.receiveShadow = true;
    scene.add(rubble);
    function fitting(name, x, y, z, angle, scale = 1) {
      const o = kit.getObjectByName(name).clone(true);
      o.position.set(x, y, z);
      o.rotation.set(0, angle, 0);
      o.scale.setScalar(scale);
      o.traverse((m) => {
        if (m.isMesh) m.castShadow = m.receiveShadow = true;
      });
      scene.add(o);
    }
    // The real kit's mounting plane lies in local YZ; +X points out from the wall.
    fitting("cable_box_3way", 1.995, 2.34, -1.9, Math.PI, 1.45);
    fitting("cable_box_double", 1.995, 1.37, -2.08, Math.PI, 1.35);
    fitting("cable_lightswitch", 1.995, 1.15, -2.1, Math.PI, 1.35);
    cable(
      [
        [1.96, 2.5, -1.91],
        [1.96, 3.31, -1.91],
        [1.3, 3.39, -1.91],
        [-0.25, 2.98, -2.05],
        [-1.2, 3.375, -1.92],
      ],
      0.023,
      black,
      "hall-4.3",
    );
    hanging(
      -1.2,
      3.375,
      -1.92,
      [
        [0, 0, 0],
        [0.06, -0.3, 0.05],
        [0.34, -0.65, 0.22],
        [0.45, -1.12, 0.15],
        [0.39, -1.46, 0.22],
      ],
      1,
    );
    hanging(
      -1.2,
      3.375,
      -0.92,
      [
        [0, 0, 0],
        [0.1, -0.21, -0.14],
        [0.29, -0.56, -0.34],
        [0.21, -0.98, -0.37],
      ],
      2,
    );
    hanging(
      1.93,
      2.44,
      -1.94,
      [
        [0, 0, 0],
        [-0.06, -0.25, 0.03],
        [-0.065, -0.51, -0.1],
        [-0.105, -0.76, -0.13],
      ],
      3,
    );
    fitting("cable_box_turn", 6.13, 2.15, -2.16, 0, 1.6);
    cable(
      [
        [6.18, 2.31, -2.21],
        [6.19, 4.39, -2.21],
        [7.45, 4.54, -2.3],
        [9.1, 3.98, -1.4],
        [11, 4.51, -0.55],
      ],
      0.032,
      black,
      "11,-0.5",
    );
    hanging(
      10.78,
      4.5,
      -0.56,
      [
        [0, 0, 0],
        [-0.19, -0.44, 0.03],
        [-0.33, -0.92, 0.17],
        [-0.23, -1.46, 0.28],
      ],
      5,
    );
    fitting("cable_box_3way", 2.74, 2.39, -1.29, -Math.PI/2, 1.55);
    cable([[2.74,2.51,-1.24],[2.74,2.94,-1.19],[2.81,3.13,-.93],
      [3.29,2.79,-.20],[3.80,2.88,.44],[4.12,3.11,.74]],.022,black,"cable-shop");
  }
  function stepFragment(f, type, dt, audio) {
    const previousY = f.pos.y;
    f.velocity.y -= 8.8 * dt;
    f.pos.addScaledVector(f.velocity, dt);
    f.rot.x += f.spin * dt;
    f.rot.z += 0.6 * f.spin * dt;
    const floor =
      groundAt(f.pos.x, f.pos.z, Math.max(previousY, f.pos.y)) +
      f.scale.x * (type === "brass" ? 0.26 : 0.075);
    if (f.pos.y <= floor && f.velocity.y < 0) {
      f.pos.y = floor;
      f.bounces++;
      if (type === "brass" && f.bounces <= 2)
        audio.casing(f.pos, f.bounces);
      f.velocity.y *= -0.28;
      f.velocity.x *= 0.5;
      f.velocity.z *= 0.5;
      f.spin *= 0.53;
      if (f.bounces >= 3 || f.velocity.y < 0.14) {
        f.rest = true;
        f.rot.x = 0;
        f.rot.z = 0;
      }
    }
  }
  function update(dt, time, audio, eye, powerAge, fragmentTime = time) {
    updateShards(dt, time);
    electric.update(dt, time, audio, eye, powerAge);
    for (const pool of batches) {
      let changed = false;
      for (let i = 0; i < pool.items.length; i++) {
        const f = pool.items[i];
        if (f.rest) continue;
        changed = true;
        if (f.bornAt === null) {
          stepFragment(f, pool.name, dt, audio);
        } else {
          // Shared impacts use the room clock so missed frames and a late join reach the same pose.
          const target = Math.max(0, Math.floor((fragmentTime - f.bornAt) * 60));
          while (f.step < target && !f.rest) {
            stepFragment(f, pool.name, 1 / 60, audio);
            f.step++;
          }
        }
        dummy.position.copy(f.pos);
        dummy.scale.copy(f.scale);
        dummy.rotation.copy(f.rot);
        dummy.updateMatrix();
        pool.mesh.setMatrixAt(i, dummy.matrix);
      }
      if (changed) pool.mesh.instanceMatrix.needsUpdate = true;
    }
  }
  function reset() {
    electric.reset();
    while (looseGlass.length) removeShard(looseGlass.length - 1);
    for (const p of panes) {
      if (p.initial && p.missing.size) shadePane(p, 0.43, 0.39);
      if (!p.initial && p.broken) {
        p.glass.material.dispose();
        p.texture.dispose();
        p.glass.material = p.clean;
        if (p.authored) {
          p.authored.visible = true;
          p.glass.visible = false;
        }
        p.broken = false;
        p.pieces = p.missing = p.texture = p.coverage = p.pixels = null;
      }
    }
    for (const pool of batches) {
      pool.next = 0;
      pool.mesh.count = 0;
      pool.items.length = 0;
    }
  }
  return {
    get brokenCount() {
      return panes.filter((p) => p.broken).length;
    },
    panel,
    addSolidPanes(cast,contacts) {
      const {ray,near,far}=cast;
      if(Math.abs(ray.direction.x)<.00001)return;
      for(const p of panes) {
        const distance=(p.x-ray.origin.x)/ray.direction.x;
        if(distance<near || distance>far)continue;
        const uv=paneUV(p,ray.at(distance,clockPoint));
        if(!uv)continue;
        if(p.broken){
          const index=pieceAt(p.pieces,uv.u,uv.v);
          if(index<0 || p.missing.has(index))continue;
        }
        contacts.push(p.glass);
      }
    },
    electric,
    trace(start, end, audio, age = 0, time = null, contacts = null) {
      crossGlass(start, end, audio, age, time, contacts);
      electric.trace(start, end, audio, age, contacts);
    },
    dress,
    dressPhysics,
    update,
    debris,
    doorDust,
    glassUnderfoot,
    reset,
    eject(p, right) {
      const v = right.clone().multiplyScalar(1.1 + Math.random() * 0.55);
      v.y += 1.0 + Math.random() * 0.32;
      toss("brass", p, v, 0.032);
    },
  };
}
