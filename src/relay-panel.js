import * as T from "three/webgpu";

// Both enamel faces are wired to the same pair of contacts. Repaint only when a contact or segment changes.
export function stationFace(receiving) {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 440;
  const ctx = canvas.getContext("2d");
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  const mesh = new T.Mesh(
    new T.BoxGeometry(1.7, 0.78, 0.095),
    new T.MeshStandardMaterial({
      color: 0x474842,
      metalness: 0.45,
      roughness: 0.77,
    }),
  );
  const face = new T.Mesh(
    new T.PlaneGeometry(1.67, 0.753),
    new T.MeshStandardMaterial({
      map: texture,
      emissiveMap: texture,
      emissive: 0x69675e,
      roughness: 0.87,
    }),
  );
  face.position.z = 0.049;
  face.name = receiving ? "接收台联锁面板" : "交接位联锁面板";
  mesh.add(face);
  let shown = -1;
  function lamp(x, active, text) {
    ctx.fillStyle = "#151a18";
    ctx.fillRect(x, 208, 403, 82);
    ctx.fillStyle = active ? "#ffcf76" : "#504c3c";
    ctx.fillRect(x + 15, 225, 22, 48);
    ctx.fillStyle = active ? "#ffedc4" : "#b2b5a8";
    ctx.font = "bold 45px sans-serif";
    ctx.fillText(text, x + 55, 264);
  }
  function update(docked, engaged, bars) {
    const code = Number(docked) + 2 * Number(engaged) + 4 * bars;
    if (code === shown) return;
    shown = code;
    ctx.fillStyle = "#b7b4a1";
    ctx.fillRect(0, 0, 960, 440);
    ctx.fillStyle = "#343b37";
    ctx.fillRect(13, 13, 934, 414);
    ctx.fillStyle = receiving ? "#c3d6cf" : "#e0c48d";
    ctx.fillRect(36, 36, 116, 130);
    ctx.strokeStyle = "#323a35";
    ctx.lineWidth = 9;
    ctx.lineJoin = "round";
    if (receiving) {
      ctx.beginPath();
      ctx.moveTo(63, 136);
      ctx.lineTo(123, 136);
      ctx.moveTo(89, 136);
      ctx.lineTo(107, 78);
      ctx.stroke();
      ctx.fillStyle = "#323a35";
      ctx.fillRect(84, 66, 48, 14);
    } else {
      ctx.strokeRect(56, 83, 76, 49);
      ctx.strokeRect(78, 68, 31, 14);
      ctx.fillStyle = "#323a35";
      ctx.fillRect(51, 142, 86, 7);
    }
    ctx.fillStyle = "#ece8d4";
    ctx.font = "bold 80px sans-serif";
    ctx.fillText(receiving ? "接收台" : "交接位", 183, 120);
    ctx.font = "bold 38px sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(bars === 5 ? "循亮牌去货梯" : receiving ? "压住手柄" : "放稳记录箱", 908, 118);
    ctx.textAlign = "left";
    ctx.font = "24px monospace";
    ctx.fillStyle = "#cbccbc";
    ctx.fillText(
      receiving ? "RECEIVER  /  HOLD" : "RECORDER  /  DOCK",
      188,
      159,
    );
    ctx.fillStyle = "#878c7c";
    ctx.fillRect(40, 184, 880, 3);
    lamp(42, docked, docked ? "箱已就位" : "箱未就位");
    lamp(515, engaged, engaged ? "台已接通" : "台未接通");
    ctx.fillStyle = "#d2d1bd";
    ctx.font = "bold 32px sans-serif";
    ctx.fillText("移交", 45, 371);
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = "#171b19";
      ctx.fillRect(165 + 151 * i, 325, 133, 53);
      ctx.fillStyle = i < bars ? "#bcead0" : "#4d574e";
      ctx.fillRect(173 + 151 * i, 333, 117, 37);
    }
    for (const x of [24, 936])
      for (const y of [24, 416]) {
        ctx.fillStyle = "#98998a";
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    texture.needsUpdate = true;
  }
  update(false, false, 0);
  return { mesh, update };
}
