import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { rackRollProgress } from "./case-roller.js";
import { ROLLER } from "./transfer-gallery.js";

export async function mountTransferRoller(scene) {
  const { scene: line } = await new GLTFLoader().loadAsync("assets/transfer-roller/line.glb");
  const barrelSurface = line.getObjectByName("RollerBarrels").material.map;
  line.position.set((ROLLER.left + ROLLER.right) / 2, 0, ROLLER.z);
  line.scale.set((ROLLER.right - ROLLER.left) / 12, ROLLER.top / .78, ROLLER.width / .86);
  line.traverse(part => {
    if (part.isMesh) part.castShadow = part.receiveShadow = true;
  });
  scene.add(line);

  // The drum UVs wrap along their circumference. Their machined diameter gives
  // 33 complete turns per trip, returning to the same resting surface at either end.
  return (roller, viewTime) => {
    const turns = roller ? 33 * rackRollProgress(roller, viewTime) : 0;
    barrelSurface.offset.y = -(turns % 1);
  };
}
