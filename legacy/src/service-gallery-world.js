import * as T from "three/webgpu";
import { GALLERY, ROLLER } from "./transfer-gallery.js";

function galleryPlaque(canvasTexture, title, subtitle) {
  const map = canvasTexture(768, 192, (ctx, w, h) => {
    ctx.fillStyle = "#354443";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#c3aa71";
    ctx.fillRect(0, 0, 16, h);
    ctx.fillStyle = "#e5dec6";
    ctx.font = "bold 82px system-ui";
    ctx.fillText(title, 41, 91, w - 80);
    ctx.font = "38px monospace";
    ctx.fillText(subtitle, 43, 159, w - 86);
    for (const x of [28, w - 18]) for (const y of [15, h - 15]) {
      ctx.fillStyle = "#161d1b";
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  return new T.MeshStandardMaterial({map, roughness:.85});
}

export function buildServiceGallery({scene, ruin, slab, box, beam, surface, canvasTexture, floor, ceiling, steel}) {
  const {left, right, north, south, doors} = GALLERY;
  const midZ = (north + south) / 2;
  const galleryFloor = new T.MeshStandardMaterial({
    map:floor.map, normalMap:floor.normalMap, color:0xa5a79c, roughness:.89, vertexColors:true,
  });
  slab(left, right, north, south, -.11, galleryFloor);
  slab(left, right, north, south, 3.40, ceiling);

  // The load-bearing tray lies immediately beneath the replaceable rollers. It is also
  // part of the baked level geometry used by both clients and the headless host.
  box((ROLLER.left + ROLLER.right) / 2, ROLLER.top - .12, ROLLER.z,
    ROLLER.right - ROLLER.left - .02, .15, ROLLER.width - .10, steel, 1.4);
  for (const x of [18.05, 22.4, 26.7, 31.2, 34.1]) {
    box(x, 3.15, midZ, .14, .19, south - north, steel);
    box(x, 3.05, midZ, .23, .045, south - north, steel);
  }

  // An overhead cable ladder runs along the north wall, leaving the escape aisle clear.
  const railZ = north + .43;
  for (const z of [railZ, railZ + .42]) {
    box((left + right) / 2, 2.59, z, right - left - .4, .10, .043, steel, 1.8);
  }
  for (let x = left + .66; x < right - .3; x += .62) {
    box(x, 2.55, railZ + .21, .047, .04, .47, steel, 1.2);
  }
  for (const x of [19, 23, 27, 31, 34]) {
    box(x, 2.40, north + .37, .08, .09, .69, steel);
    beam([x, 2.05, north + .12], [x, 2.4, north + .70], .018, steel);
  }
  const cable = new T.MeshStandardMaterial({color:0x262c29, roughness:.83});
  for (let i = 0; i < 4; i++) {
    beam([left + .16, 2.625, railZ + .07 + i * .085],
      [right - .16, 2.625, railZ + .07 + i * .085], .032, cable);
  }

  const entry = galleryPlaque(canvasTexture, "SERVICE GALLERY", "NORTH ACCESS");
  const destinations = [["TRANSFER HALL", "FREIGHT HANDOVER"], ["PARTS STORES", "MAINTENANCE STOCK"]];
  const stripe = new T.MeshStandardMaterial({map:floor.map, color:0xa89765, roughness:.95});
  for (const [n, [lo, hi]] of doors.entries()) {
    const x = (lo + hi) / 2;
    surface(entry, 1.57, .393, x, 3.00, south + .117);
    const back = galleryPlaque(canvasTexture, ...destinations[n]);
    surface(back, 1.55, .387, x, 2.98, south - .117, Math.PI);
    for (const z of [south - .32, south - .68])
      box(x, .006, z, hi - lo - .16, .01, .07, stripe, 1, false);
  }
  for (const z of [ROLLER.z - .82, ROLLER.z + .82])
    box((ROLLER.left+ROLLER.right)/2, .005, z, ROLLER.right - ROLLER.left + .7, .009, .052, stripe, 1, false);

  for (const [i,x] of [20.45, 30.50].entries()) {
    const z = midZ + .45, tint = i ? 0xe3cf98 : 0xb7d6cf;
    box(x, 3.12, z, 1.61, .16, .36, steel);
    const glass = new T.MeshStandardMaterial({
      roughness:.59, color:0xaaa99c, emissive:tint, emissiveIntensity:2.0,
    });
    const mesh = new T.Mesh(new T.BoxGeometry(1.42,.075,.22), glass);
    mesh.position.set(x,3.00,z);
    scene.add(mesh);
    const light = new T.PointLight(tint, i ? 23 : 28, 8, 2);
    light.position.set(x,2.89,z);
    scene.add(light);
    const id = "gallery-" + i;
    ruin.electric.lamp(id,light,null,glass);
    ruin.electric.bulb(id,glass,new T.Box3().setFromObject(mesh),[mesh]);
  }
}
