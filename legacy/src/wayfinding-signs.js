import { MeshStandardMaterial } from "three/webgpu";

// Weathered enamel plates attached to the approach side of the two junctions.
export function mountDirections(surface, canvasTexture) {
  function plate(title, subtitle, x, y, z, yaw) {
    const map = canvasTexture(768, 248, (g, w, h) => {
      g.fillStyle = "#55574c";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#d8d0aa";
      g.fillRect(6, 6, w - 12, h - 12);
      g.fillStyle = "#303e3d";
      g.fillRect(15, 15, w - 30, h - 30);
      g.fillStyle = "#e6debc";
      g.beginPath();
      for (const [i, [ax, ay]] of [
        [45, 119],
        [105, 59],
        [105, 91],
        [166, 91],
        [166, 145],
        [105, 145],
        [105, 179],
      ].entries()) {
        if (i === 0) g.moveTo(ax, ay);
        else g.lineTo(ax, ay);
      }
      g.closePath();
      g.fill();
      g.textAlign = "left";
      g.font = "bold 85px system-ui";
      g.fillText(title, 195, 125, 520);
      g.font = "33px monospace";
      g.fillText(subtitle, 200, 187, 510);
      let seed = 43;
      const unit = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      for (let i = 0; i < 2400; i++) {
        const gx = unit() * w,
          gy = unit() * h;
        g.fillStyle =
          gx < 20 || gy < 20 || gx > w - 20 || gy > h - 20
            ? "rgba(99,64,43,.65)"
            : "rgba(180,155,115,.12)";
        g.fillRect(gx, gy, 1 + unit() * 5, 1 + unit() * 2);
      }
      for (const sx of [22, w - 22])
        for (const sy of [22, h - 22]) {
          g.fillStyle = "#aaa99a";
          g.beginPath();
          g.arc(sx, sy, 5, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = "#504d43";
          g.fillRect(sx - 3, sy - 1, 6, 2);
        }
    });
    surface(
      new MeshStandardMaterial({ map, roughness: 0.67, metalness: 0.18 }),
      1.23,
      0.397,
      x,
      y,
      z,
      yaw,
    );
  }
  plate("WORKSHOP", "AUXILIARY POWER", 1.992, 1.92, -1.05, -Math.PI / 2);
  plate("SAFE ROOM", "2F  /  RETURN STAIRS", 1.03, 2.05, -14.192, 0);
}
