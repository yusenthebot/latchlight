import { chromium } from "playwright-core";
import { writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  await page.route("**/src/game.js", (route) =>
    route.fulfill({ body: "", contentType: "application/javascript" }),
  );
  await page.goto(process.env.LATCHLIGHT_URL || "http://127.0.0.1:43187/");
  const collision = await page.evaluate(async () => {
    const T = await import("three/webgpu"),
      { buildWorld } = await import("/src/world.js");
    const scene = new T.Scene(),
      world = await buildWorld(scene);
    scene.updateMatrixWorld(true);
    const ids = new Map(),
      shapes = [],
      instances = [];
    const encode = (typed) => {
      const bytes = new Uint8Array(
        typed.buffer,
        typed.byteOffset,
        typed.byteLength,
      );
      let s = "";
      for (let i = 0; i < bytes.length; i += 8192)
        s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(s);
    };
    for (const mesh of world.colliders) {
      const g = mesh.geometry;
      if (!ids.has(g)) {
        const position = g.getAttribute("position"),
          xyz = new Float32Array(position.count * 3);
        for (let i = 0; i < position.count; i++) {
          xyz[i * 3] = position.getX(i);
          xyz[i * 3 + 1] = position.getY(i);
          xyz[i * 3 + 2] = position.getZ(i);
        }
        ids.set(g, shapes.length);
        shapes.push({
          xyz: encode(xyz),
          index: g.index ? encode(Uint32Array.from(g.index.array)) : null,
        });
      }
      instances.push({
        shape: ids.get(g),
        matrix: mesh.matrixWorld.toArray(),
        surface:
          mesh.userData.surface ||
          (mesh.material?.metalness > 0.3 ? "metal" : "stone"),
      });
    }
    return { shapes, instances };
  });
  await writeFile(
    new URL("./arena-collision.gz", import.meta.url),
    gzipSync(JSON.stringify(collision)),
  );
  console.log(
    "Baked",
    collision.shapes.length,
    "shapes and",
    collision.instances.length,
    "instances",
  );
} finally {
  await browser.close();
}
