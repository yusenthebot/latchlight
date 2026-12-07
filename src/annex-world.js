import * as T from "three/webgpu";
import { GALLERY } from "./transfer-gallery.js";
import { buildServiceGallery } from "./service-gallery-world.js";
import { BAYS, PARTITIONS, LIFT, LIFT_WINDOW, clearRoofZ, bayLampColors } from "./annex.js";

export function buildAnnex({
  scene,
  ruin,
  box,
  beam,
  surface,
  canvasTexture,
  wall,
  bayWall,
  floor,
  ceiling,
  steel,
}) {
  const H = 4.75,
    tan = new T.Color(0x9d7952),
    white = new T.Color(0xc8c1aa);
  // A single atlas covers each roof strip. The welded wire and accumulated
  // grime sit behind the opaque mullions and leave the courtyard visible.
  const roofGlass = (clearNorth) => {
    const map = canvasTexture(384, 1536, (ctx, w, h) => {
      const edge = ctx.createLinearGradient(0, 0, w, 0);
      edge.addColorStop(0, "rgba(83,76,58,.71)");
      edge.addColorStop(.11, "rgba(120,132,128,.28)");
      edge.addColorStop(.54, "rgba(143,157,159,.16)");
      edge.addColorStop(.88, "rgba(101,119,120,.28)");
      edge.addColorStop(1, "rgba(78,78,64,.68)");
      ctx.fillStyle = edge;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(53,58,53,.45)";
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      for (let u = -h; u < w + h; u += 19) {
        ctx.moveTo(u,0); ctx.lineTo(u+h,h);
        ctx.moveTo(u,0); ctx.lineTo(u-h,h);
      }
      ctx.stroke();
      let seed = 715;
      const noise = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
      for (let k = 0; k < 600; k++) {
        const x = noise()*w, z = noise()*h;
        ctx.fillStyle = "rgba(86,85,67," + (.02 + .09*noise()) + ")";
        ctx.fillRect(x,z,1 + noise()*4,3 + noise()*56);
      }
      if (clearNorth) {
        // CanvasTexture's bottom edge faces the north end of the strip.
        ctx.clearRect(3, h*.69, w-6, h*.29);
        ctx.fillStyle = "rgba(161,182,190,.1)";
        ctx.fillRect(3,h*.69,w-6,h*.29);
        ctx.fillStyle = "rgba(67,72,67,.7)";
        ctx.fillRect(0,h*.69,w,5);
      }
    });
    map.anisotropy = 4;
    return new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
  };
  const wired = roofGlass(false), repaired = roofGlass(true);
  function slab(x0, x1, z0, z1, h, mat) {
    if (x1 <= x0 || z1 <= z0) return;
    box((x0 + x1) / 2, h, (z0 + z1) / 2, x1 - x0, 0.22, z1 - z0, mat, 3.4);
  }
  for (const w of PARTITIONS) {
    const outerGalleryWall = w.axis === "z" ? w.at === GALLERY.north : w.lo === GALLERY.north;
    const top = outerGalleryWall ? 3.38 :
      (w.at === 6 && w.axis === "z") ||
      (w.axis === "x" && w.at === -2) ||
      (w.axis === "z" && w.at === 10)
        ? 3.45
        : H;
    const bottom = w.lintel ? 2.74 : 0;
    const mid = (w.lo + w.hi) / 2,
      h = top - bottom;
    if (w.axis === "z" && w.at === LIFT.rear) {
      const { width, bottom: sill, top: head } = LIFT_WINDOW;
      const side = (w.hi - w.lo - width) / 2;
      const gap = head - sill;
      box(mid, sill / 2, w.at, w.hi - w.lo, sill, 0.22, wall);
      box(mid, (head + top) / 2, w.at, w.hi - w.lo, top - head, 0.22, wall);
      for (const sign of [-1, 1]) {
        box(mid + sign * (width + side) / 2, (head + sill) / 2, w.at, side, gap, 0.22, wall);
        box(mid + sign * (width / 2 + 0.055), (head + sill) / 2, w.at + 0.39, 0.11, gap, 0.84, steel);
      }
      for (const y of [sill, head]) box(mid, y, w.at + 0.29, width + 0.10, 0.065, 1.0, steel);
      box(mid, (head + sill) / 2, w.at + 0.83, width + 0.22, gap + 0.18, 0.14, steel);
      for (const offset of [-0.81, 0.74]) {
        box(mid + offset, (head + sill) / 2, w.at + 0.68, 0.07, gap, 0.12, steel, 1);
      }
      for (let i = -3; i <= 3; i++) {
        box(mid + i * 0.31, (head + sill) / 2, w.at - 0.08, 0.031, gap, 0.045, steel, 1);
      }
      continue;
    }
    box(
      w.axis === "x" ? w.at : mid,
      (top + bottom) / 2,
      w.axis === "x" ? mid : w.at,
      w.axis === "x" ? 0.22 : w.hi - w.lo,
      h,
      w.axis === "x" ? w.hi - w.lo : 0.22,
      (w.axis === "z" && (w.at === -8 || w.at === -21)) ||
        (w.axis === "x" && w.at === 26)
        ? bayWall
        : wall,
    );
    if (w.lintel) {
      for (const t of [w.lo, w.hi])
        box(
          w.axis === "x" ? w.at : t,
          1.37,
          w.axis === "x" ? t : w.at,
          w.axis === "x" ? 0.26 : 0.055,
          2.74,
          w.axis === "x" ? 0.055 : 0.26,
          steel,
          1.1,
        );
    }
  }
  const titles = [
    "ASSEMBLY",
    "WORKSHOP",
    "POWER",
    "RECEIVING",
    "TRANSFER",
    "STORES",
  ];
  for (const [i, [, l, r, n, s]] of BAYS.entries()) {
    const cx = (l + r) / 2,
      cz = (n + s) / 2;
    slab(l, r, n, s, -0.11, floor);
    // Inset roof strips are glazed openings, including separate mullions and deep reveals.
    slab(l, l + 1.8, n, s, H + 0.11, ceiling);
    slab(l + 4.05, r, n, s, H + 0.11, ceiling);
    slab(l + 1.8, l + 4.05, n, n + 1.45, H + 0.11, ceiling);
    slab(l + 1.8, l + 4.05, s - 1.4, s, H + 0.11, ceiling);
    const clearZ = clearRoofZ(i, n, s);
    const sky = new T.Mesh(new T.PlaneGeometry(2.25, s - n - 2.85), clearZ === null ? wired : repaired);
    sky.position.set(l + 2.925, H + 0.23, cz);
    sky.rotation.x = Math.PI / 2;
    scene.add(sky);
    for (let z = n + 1.45; z < s - 1.35; z += 1.58)
      box(l + 2.925, H, z, 2.3, 0.11, 0.055, steel, 1.4);
    for (const z of [n + 3.2, s - 3.15]) {
      box(cx, H - 0.12, z, r - l, 0.27, 0.14, steel, 1.8);
      box(cx, H - 0.25, z, r - l, 0.055, 0.26, steel, 1.8);
    }
    for (const h of [2.95, 3.22, 3.38])
      beam(
        [r - 0.28, h, n + 0.38],
        [r - 0.28, h, s - 0.4],
        h > 3.3 ? 0.045 : 0.071,
        steel,
      );
    for (const z of [n + 0.38, s - 0.38])
      box(r - 0.27, 2.6, z, 0.39, H - 0.42, 0.41, ceiling, 2.2);
    const sign = canvasTexture(1024, 370, (c, w, h) => {
      c.fillStyle = i % 2 ? "#4b514c" : "#403f38";
      c.fillRect(0, 0, w, h);
      c.fillStyle = i % 2 ? "#c7c4ad" : "#dfcca3";
      c.fillRect(25, 23, 8, h - 46);
      c.font = "bold 140px monospace";
      c.fillText("0" + (i + 1), 55, 171);
      c.font = "bold 74px sans-serif";
      c.fillText(titles[i], 267, 155, w - 318);
      c.font = "42px monospace";
      c.fillText("OPERATIONS   /   BAY 0" + (i + 1), 60, 294);
    });
    surface(
      new T.MeshStandardMaterial({ map: sign, roughness: 0.85 }),
      2.12,
      0.765,
      l + 0.12,
      2.63,
      s - 1.95,
      Math.PI / 2,
    );
    // Two bays have a clear replacement section in the roof glazing.
    if (clearZ !== null) {
      const roofFill = new T.SpotLight(0xc9dcea, i === 3 ? 92 : 35, 7.6, 0.58, 0.87, 2);
      roofFill.position.set(l + 2.925, H - 0.03, clearZ);
      roofFill.target.position.set(l + 5.8, 0, clearZ + (i === 3 ? -0.9 : 0.9));
      scene.add(roofFill, roofFill.target);
    }
    const lamp = new T.SpotLight(
      bayLampColors[i],
      i === 2 ? 54 : 47,
      12,
      1.12,
      0.72,
      2,
    );
    lamp.position.set(cx, 3.87, cz);
    lamp.target.position.set(cx, 0.05, cz);
    scene.add(lamp, lamp.target);
    ruin.electric.lamp(cx + "," + cz, lamp, null, null, i === 0);
    if (i === 0) {
      lamp.target.position.x += 0.65;
    }
    // Faded pedestrian stripes share the actual floor texture, so peeling and wear stay visible.
    const paint = new T.MeshStandardMaterial({
      map: floor.map,
      color: i % 2 ? white : tan,
      roughness: 0.9,
    });
    for (const x of [cx - 1.25, cx + 1.25]) {
      const strip = new T.Mesh(new T.PlaneGeometry(0.047, s - n - 0.6), paint);
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(x, 0.006, cz);
      scene.add(strip);
    }
    if (i === 3) {
      box(cx, 1.66, n + 0.14, 4.65, 3.32, 0.13, steel, 2.3);
      for (let y = 0.13; y < 3.31; y += 0.14)
        box(cx, y, n + 0.235, 4.55, 0.026, 0.035, steel, 1.8);
    }
  }
  buildServiceGallery({scene, ruin, slab, box, beam, surface, canvasTexture, floor, ceiling, steel});
  slab(-2, 6, 6, 10, -0.11, floor);
  slab(6, 12, 7, 10, -0.11, floor);
  slab(-2, 6, 6, 10, 3.57, ceiling);
  slab(6, 12, 7, 10, 3.57, ceiling);
  slab(LIFT.left, LIFT.right, LIFT.front, LIFT.rear, -0.11, steel);
  slab(LIFT.left, LIFT.right, LIFT.front, LIFT.rear, 3.57, ceiling);
  for (const x of [LIFT.left+0.17, LIFT.right-0.17]) {
    beam([x,0.96,10.45],[x,0.96,13.0],0.035,steel);
    for (const z of [10.55,11.7,12.85]) box(x,1.66,z,0.045,3.15,0.07,steel,1.4);
  }
  for (const z of [10.22,10.37,10.52]) box(LIFT.x,0.009,z,1.95,0.015,0.043,steel,1.5,false);
  const cabinLamp = new T.MeshBasicMaterial({color:0xf2e3c8});
  box(LIFT.x,3.35,11.75,1.78,0.048,0.15,cabinLamp,1,false);
  const cabinLight=new T.PointLight(0xffe9c8,7,5);
  cabinLight.position.set(LIFT.x,3.12,11.75);
  scene.add(cabinLight);
  const lamp = new T.PointLight(0xffdcb8, 17, 11, 2);
  lamp.position.set(5, 2.75, 8.3);
  scene.add(lamp);
}
