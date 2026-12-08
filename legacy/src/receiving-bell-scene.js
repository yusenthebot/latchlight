import * as T from "three/webgpu";
import { bellGong } from "./receiving-bell.js";

// A pull station on the assembly side of the partition drives a gong inside receiving.
export function mountReceivingBell(scene) {
  const root = new T.Group();
  root.name = "Receiving bell";
  root.visible = false;
  scene.add(root);
  const iron = new T.MeshStandardMaterial({
    color: 0x3c4037,
    roughness: 0.79,
    metalness: 0.54,
  });
  const copper = new T.MeshStandardMaterial({
    color: 0x92734b,
    roughness: 0.53,
    metalness: 0.65,
  });
  const oxblood = new T.MeshStandardMaterial({
    color: 0x963d28,
    roughness: 0.73,
    metalness: 0.22,
  });
  const mesh = (parent, geometry, material, x, y, z) => {
    const m = new T.Mesh(geometry, material);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  function casing(parent, w, h, d, x, y, z, material = iron) {
    return mesh(parent, new T.BoxGeometry(w, h, d), material, x, y, z);
  }
  const front = new T.Group();
  front.position.set(bellGong.x, 1.46, -7.865);
  root.add(front);
  casing(front, 0.35, 0.42, 0.092, 0, 0, 0.044);
  const paper = document.createElement("canvas");
  paper.width = 640;
  paper.height = 310;
  const ink = paper.getContext("2d");
  ink.fillStyle = "#393e36";
  ink.fillRect(0, 0, 640, 310);
  ink.fillStyle = "#c0b697";
  ink.fillRect(9, 9, 622, 292);
  ink.strokeStyle = "#454a3e";
  ink.lineWidth = 4;
  ink.strokeRect(23, 23, 594, 264);
  ink.fillStyle = "#37392e";
  ink.textAlign = "center";
  ink.font = "bold 62px sans-serif";
  ink.fillText("RECEIVING BELL", 320, 123);
  ink.font = "34px sans-serif";
  ink.fillText("PULL ONCE TO CALL STORES", 320, 195);
  ink.font = "25px monospace";
  ink.fillText("RECEIVING   /   MANUAL CALL", 320, 253);
  let seed = 44;
  function grain() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let i = 0; i < 1700; i++) {
    ink.fillStyle = i % 3 ? "rgba(32,29,20,.13)" : "rgba(211,210,188,.4)";
    ink.fillRect(
      grain() * 640,
      grain() * 310,
      grain() * 8 + 0.6,
      grain() * 3 + 0.6,
    );
  }
  const label = new T.CanvasTexture(paper);
  label.colorSpace = T.SRGBColorSpace;
  label.anisotropy = 4;
  mesh(
    front,
    new T.PlaneGeometry(0.49, 0.238),
    new T.MeshStandardMaterial({ map: label, roughness: 0.86 }),
    0,
    0.358,
    0.02,
  );
  const note = document.createElement("canvas");
  note.width = 420;
  note.height = 280;
  const pen = note.getContext("2d");
  pen.fillStyle = "#a69f85";
  pen.fillRect(0, 0, 420, 280);
  pen.strokeStyle = "#878774";
  pen.lineWidth = 2;
  for (let y = 60; y < 275; y += 32) {
    pen.beginPath();
    pen.moveTo(10, y);
    pen.lineTo(412, y + 1);
    pen.stroke();
  }
  pen.rotate(-0.023);
  pen.fillStyle = "#3a3931";
  pen.font = "48px serif";
  pen.fillText("I'll ring.", 37, 111);
  pen.fillText("You take the pack.", 36, 183);
  pen.fillStyle = "#bfb399";
  pen.fillRect(149, 3, 107, 24);
  const noteMap = new T.CanvasTexture(note);
  noteMap.colorSpace = T.SRGBColorSpace;
  const memo = mesh(
    front,
    new T.PlaneGeometry(0.33, 0.22),
    new T.MeshStandardMaterial({ map: noteMap, roughness: 1 }),
    0.4,
    0.12,
    -0.005,
  );
  memo.rotation.z = -0.055;
  const screw = new T.CylinderGeometry(0.012, 0.014, 0.008, 8);
  for (const x of [-0.14, 0.14])
    for (const y of [-0.17, 0.17])
      mesh(front, screw, copper, x, y, 0.092).rotation.x = Math.PI / 2;
  const pivot = new T.Group();
  pivot.position.set(0, 0.045, 0.104);
  front.add(pivot);
  pivot.name = "Bell pull";
  for (const x of [-0.074, 0.074])
    casing(pivot, 0.019, 0.16, 0.022, x, -0.068, 0.024, copper);
  casing(pivot, 0.2, 0.043, 0.048, 0, -0.142, 0.026, oxblood);
  const inside = new T.Group();
  inside.position.set(bellGong.x, 1.92, bellGong.z);
  inside.rotation.y = Math.PI;
  root.add(inside);
  casing(inside, 0.48, 0.42, 0.086, 0, -0.025, 0);
  const profile = [
    [0.012, 0.112],
    [0.061, 0.105],
    [0.115, 0.088],
    [0.162, 0.06],
    [0.199, 0.025],
    [0.206, 0.003],
    [0.203, -0.012],
  ];
  const dome = mesh(
    inside,
    new T.LatheGeometry(
      profile
        .slice()
        .reverse()
        .map(([r, y]) => new T.Vector2(r, y)),
      48,
    ),
    copper,
    0,
    0.045,
    0.065,
  );
  dome.rotation.x = Math.PI / 2;
  mesh(inside, new T.SphereGeometry(0.024, 12, 8), iron, 0, 0.045, 0.182);
  const striker = new T.Group();
  inside.add(striker);
  striker.position.set(0.24, -0.155, 0.094);
  casing(striker, 0.015, 0.125, 0.015, 0, 0.056, 0, copper);
  mesh(striker, new T.SphereGeometry(0.026, 12, 8), iron, 0, 0.13, 0);
  const pipe = new T.CylinderGeometry(0.013, 0.013, 0.76, 8);
  mesh(inside, pipe, iron, 0, 0.56, -0.018);
  return (state, now) => {
    root.visible =
      state?.chapter === 1 &&
      ["search", "hold", "extract"].includes(state.stage);
    if (!root.visible) return;
    const used = Number.isFinite(state.bellAt);
    const age = used ? Math.max(0, now - state.bellAt) : 0;
    pivot.rotation.x = used
      ? -0.08 - 0.98 * Math.exp(-age * 9)
      : state.stage === "search" ? -1.1 : -0.08;
    const bounce = (t) =>
      t >= 0 && t < 0.5 ? Math.sin(t * 41) * Math.exp(-t * 11) : 0;
    striker.rotation.z = used ? 0.25 * (bounce(age) + bounce(age - 0.28)) : 0;
  };
}
