import * as T from "three/webgpu";
import { nearTerminal, TERMINAL } from "./route.js";

// Use the same elevation and reach as the host's chapter transition.
export function landingSeat(player) {
  return !!player?.hp && nearTerminal(player);
}

export function landingRegister(stage, players) {
  if (stage === "safehouse") return 3;
  if (stage !== "extract") return -1;
  return players.reduce((mask, player) =>
    landingSeat(player) ? mask | (1 << player.id) : mask, 0);
}

// The stair entrance repeats the contacts on the upstairs terminal.
export function mountLandingRegisters(scene) {
  const face = document.createElement("canvas");
  face.width = 512;
  face.height = 128;
  const g = face.getContext("2d");
  const texture = new T.CanvasTexture(face);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  const enamel = new T.MeshStandardMaterial({ map: texture, emissiveMap: texture,
    emissive: 0xffffff, roughness: 0.62, metalness: 0.16 });
  const frame = new T.MeshStandardMaterial({ color: 0x3c403c, roughness: 0.72, metalness: 0.46 });
  const housing = new T.BoxGeometry(1.04, 0.29, 0.055);
  const dial = new T.PlaneGeometry(1.0, 0.25);
  for (const [name, x, y, z, yaw] of [
    ["Lower", 1.03, 1.66, -14.18, 0],
    ["Upper", TERMINAL.x, TERMINAL.y + 0.88, TERMINAL.z, Math.PI],
  ]) {
    const rack = new T.Mesh(housing, frame);
    rack.position.set(x, y, z);
    rack.rotation.y = yaw;
    const display = new T.Mesh(dial, enamel);
    display.name = name + " safe room register";
    display.position.z = 0.029;
    rack.add(display);
    scene.add(rack);
  }
  let previous;
  function show(mask) {
    if (mask === previous) return;
    previous = mask;
    g.fillStyle = "#343a35";
    g.fillRect(0, 0, face.width, face.height);
    g.fillStyle = "#e4dfc8";
    g.font = "bold 38px sans-serif";
    g.fillText("CREW", 21, 63);
    g.font = "bold 17px monospace";
    g.fillText("PRESENT", 22, 93);
    for (let id = 0; id < 2; id++) {
      const x = 131 + id * 182;
      const lit = mask >= 0 && (mask & (1 << id));
      g.fillStyle = lit ? "#c4e6b2" : mask < 0 ? "#494f48" : "#746e56";
      g.fillRect(x, 15, 170, 98);
      g.fillStyle = lit ? "#213b2c" : "#dedbc7";
      g.font = "bold 43px monospace";
      g.fillText("0" + (id + 1), x + 12, 78);
      g.lineWidth = 8;
      g.beginPath();
      g.moveTo(x + 93, 64);
      if (lit) { g.lineTo(x + 108, 79); g.lineTo(x + 142, 44); }
      else g.lineTo(x + 137, 64);
      g.strokeStyle = g.fillStyle;
      g.stroke();
    }
    enamel.emissiveIntensity = mask < 0 ? 0.045 : 0.83;
    texture.needsUpdate = true;
  }
  show(-1);
  return show;
}
