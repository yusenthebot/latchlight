import * as T from "three/webgpu";
import { PUMP_ROOM } from "./annex.js";

// Above the workbench side of the west door, facing players in the workshop.
export async function mountPumpReliefSign(scene) {
  const map = await new T.TextureLoader().loadAsync("assets/pump-relief-sign/bypass.webp");
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const material = new T.MeshStandardMaterial({
    map, roughness: 0.72, metalness: 0.12,
  });
  const plate = new T.Mesh(new T.PlaneGeometry(1.44, 1.2), material);
  plate.name = "Cooling pumps / workshop instruction plate";
  plate.position.set(PUMP_ROOM.doors[0][1] + 1.03, 1.72, PUMP_ROOM.front - 0.12);
  plate.rotation.y = Math.PI;
  plate.receiveShadow = true;
  scene.add(plate);
  return plate;
}
