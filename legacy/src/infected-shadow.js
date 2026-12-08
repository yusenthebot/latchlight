import * as T from "three/webgpu";
let shadowMat, infectedMat, geometry;
function contactMaterial() {
  if (!shadowMat) {
    const shade = document.createElement("canvas");
    shade.width = shade.height = 64;
    const c = shade.getContext("2d"),
      g = c.createRadialGradient(32, 32, 0, 32, 32, 31);
    g.addColorStop(0, "#201b16aa");
    g.addColorStop(1, "#211a1500");
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
    shadowMat = new T.MeshBasicMaterial({
      map: new T.CanvasTexture(shade),
      transparent: true,
      depthWrite: false,
    });
    geometry = new T.PlaneGeometry(0.97, 0.8);
  }
  return shadowMat;
}
export function infectedShadeMaterial() {
  if (!infectedMat) {
    infectedMat = contactMaterial().clone();
    infectedMat.vertexColors = true;
  }
  return infectedMat;
}
export function makeContactShadow() {
  const material = contactMaterial();
  const shadow = new T.Mesh(geometry, material);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.008;
  return shadow;
}
