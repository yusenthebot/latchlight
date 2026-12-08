import * as T from "three/webgpu";
import { circuitLevel } from "./factory-power.js";

export function mountPowerPanel(scene) {
  const box = new T.Group();
  box.position.set(24.18, 1.73, -7.81);
  const steel = new T.MeshStandardMaterial({
    color: 0x55564c,
    roughness: 0.66,
    metalness: 0.57,
  });
  const shell = new T.Mesh(new T.BoxGeometry(0.84, 0.58, 0.12), steel);
  box.add(shell);
  const plate = document.createElement("canvas");
  plate.width = 768;
  plate.height = 512;
  const c = plate.getContext("2d");
  c.fillStyle = "#b5b2a0";
  c.fillRect(0, 0, 768, 512);
  c.fillStyle = "#383c37";
  c.fillRect(20, 20, 728, 89);
  c.fillStyle = "#e8e4cf";
  c.font = "bold 47px sans-serif";
  c.fillText("DISTRIBUTION   DB–04", 40, 82);
  c.fillStyle = "#373b36";
  c.font = "bold 48px sans-serif";
  ["WORKSHOP", "STORES", "1F HALL"].forEach((label, i) => {
    c.fillText(label, 66, 209 + 122 * i);
    c.fillRect(43, 234 + 122 * i, 682, 3);
  });
  const texture = new T.CanvasTexture(plate);
  texture.colorSpace = T.SRGBColorSpace;
  const face = new T.Mesh(
    new T.PlaneGeometry(0.785, 0.528),
    new T.MeshStandardMaterial({ map: texture, roughness: 0.76 }),
  );
  face.position.z = 0.061;
  box.add(face);
  const ring = new T.CylinderGeometry(0.04, 0.043, 0.018, 16);
  const glass = new T.SphereGeometry(0.029, 12, 8);
  const lenses = [0, 1, 2].map((index) => {
    const bezel = new T.Mesh(ring, steel);
    bezel.rotation.x = Math.PI / 2;
    bezel.position.set(0.268, 0.076 - index * 0.126, 0.073);
    box.add(bezel);
    const mat = new T.MeshStandardMaterial({
      color: 0x264b36,
      emissive: 0x66e797,
      emissiveIntensity: 0,
      roughness: 0.28,
    });
    const lens = new T.Mesh(glass, mat);
    lens.position.copy(bezel.position);
    lens.position.z += 0.011;
    lens.scale.z = 0.6;
    box.add(lens);
    return mat;
  });
  scene.add(box);
  return (age) => {
    lenses.forEach((lens, i) => {
      lens.emissiveIntensity = 2.2 * circuitLevel(i, age);
    });
  };
}
