import { CABLE_SHOP } from "./annex.js";

// The track is bolted to the inside face of the west wall. The wheel carriage
// and the low cart guard are both parked north of the traversable jamb.
export async function fitShopDoorTrack({scene, loader3d, colliders, clearance}) {
  const {scene: track} = await loader3d.loadAsync("assets/cable-shop/door-track.glb");
  track.name = "Cable shop / door track";
  track.rotation.y = Math.PI / 2;
  track.position.set(CABLE_SHOP.left + .14, 0, (CABLE_SHOP.hallDoor[0] + CABLE_SHOP.hallDoor[1]) / 2);
  scene.add(track);
  track.updateWorldMatrix(true, true);
  track.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.surface = "metal";
    colliders.push(mesh);
    clearance.add(mesh);
  });
}
