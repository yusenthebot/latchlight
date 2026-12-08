import * as T from "three/webgpu";
import { CABLE_SHOP as shop } from "./annex.js";

export function buildCableShop({ scene, box, beam, surface, canvasTexture, floor, ceiling, steel, ruin }) {
  const h = 3.45, w = shop.right - shop.left, d = shop.south - shop.north;
  const cx = (shop.left + shop.right) / 2, cz = (shop.north + shop.south) / 2;
  box(cx, -.11, cz, w, .22, d, floor, 2.4);
  box(cx, h + .11, cz, w, .22, d, ceiling);
  const [lo, hi] = shop.hallDoor, head = 2.52;
  box(shop.left, (h + head) / 2, (lo + hi) / 2, .28, h-head, hi-lo);
  for (const z of shop.hallDoor) box(shop.left, head/2, z, .31, head, .05, steel);
  box(shop.left, head-.03, (lo+hi)/2, .31, .06, hi-lo, steel);

  // The unused cable tray turns above the assembly door, leaving shoulder height clear.
  for (const x of [5.52, 5.83]) box(x, 2.99, 2.25, .047, .10, 6.45, steel);
  for (let z = -.85; z < 5.49; z += .46) box(5.68, 2.96, z, .34, .035, .045, steel);
  for (const z of [-.65, 2.45, 5.08]) {
    box(5.71, 2.92, z, .57, .052, .071, steel);
    beam([5.94,2.65,z],[5.49,2.91,z],.017,steel);
  }
  const rubber = new T.MeshStandardMaterial({ color:0x302e29, roughness:.81 });
  for (const x of [5.58,5.66,5.74]) beam([x,3.012,-1.06],[x,3.012,5.65],.028,rubber);
  // Warm task lamp over the winder. The battery ballast supplies it before power returns.
  const lamp = shop.lamp;
  box(lamp.x, 3.12, lamp.z, 1.27, .12, .24, steel);
  for (const x of [lamp.x-.49,lamp.x+.49]) beam([x,3.16,lamp.z],[x,3.46,lamp.z],.014,steel);
  const glass = new T.MeshStandardMaterial({color:0xdad5bf, emissive:lamp.color, emissiveIntensity:2.8, roughness:.53});
  const bulb = new T.Mesh(new T.BoxGeometry(1.15,.048,.16),glass);
  bulb.position.set(lamp.x,3.048,lamp.z);
  const light = new T.PointLight(lamp.color, 29, 6.7, 2);
  light.position.set(lamp.x,lamp.y,lamp.z);
  scene.add(bulb,light);
  ruin.electric.lamp(lamp.id,light,null,glass,false,.38);
  ruin.electric.bulb(lamp.id,glass,new T.Box3().setFromObject(bulb),[bulb]);

  // A folded return and a narrow shadow gap keep the panel proud of the masonry.
  box(shop.winder.x,1.80,shop.north+.035,2.40,1.30,.05,steel);
  const nameplate = canvasTexture(640,152,(g,width,height)=>{
    g.fillStyle="#333e3a";g.fillRect(0,0,width,height);
    g.strokeStyle="#9f9e85";g.lineWidth=3;g.strokeRect(7,7,width-14,height-14);
    g.fillStyle="#ddd9bd";g.font="bold 64px sans-serif";g.fillText("CABLE SHOP",39,77);
    g.font="34px sans-serif";g.fillText("SERVICE ACCESS   /   C-04",41,126);
    for(const x of [17,width-17])for(const y of [17,height-17]) {
      g.fillStyle="#827f6d";g.beginPath();g.arc(x,y,3,0,Math.PI*2);g.fill();
    }
  });
  const enamel = new T.MeshStandardMaterial({map:nameplate,roughness:.72,metalness:.16});
  surface(enamel,1.23,.292,1.993,2.78,(lo+hi)/2,-Math.PI/2);
  surface(enamel,1.23,.292,6.117,2.97,(shop.assemblyDoor[0]+shop.assemblyDoor[1])/2,Math.PI/2);
}

export async function fitCableShop({scene, loader3d, load, surface, colliders, clearance}) {
  const [machine, color, roughness] = await Promise.all([
    loader3d.loadAsync("assets/cable-shop/winder.glb"),
    load("cable-shop/board.webp",true),
    load("cable-shop/board-roughness.webp"),
  ]);
  const boardMaterial = new T.MeshStandardMaterial({map:color, roughnessMap:roughness, roughness:1, metalness:.19});
  const board = surface(boardMaterial,2.40,1.30,shop.winder.x,1.80,shop.north+.062);
  board.name = "Cable shop / tool board";
  board.userData.surface = "metal";
  colliders.push(board);
  clearance.add(board);
  const unit = machine.scene;
  unit.name = "Cable shop / winder";
  unit.position.set(shop.winder.x,0,shop.winder.z);
  scene.add(unit);
  unit.updateWorldMatrix(true,true);
  unit.traverse(mesh=>{
    if (!mesh.isMesh) return;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.surface = /Spare[ _]bobbins/i.test(mesh.name) ? "wood" : "metal";
    colliders.push(mesh);
    clearance.add(mesh);
  });
}
