import http from "node:http";
import { stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { roomBuildId } from "./build-id.mjs";
import { bindRoom } from "./room-port.mjs";
import { sendStatic } from "./static-file.mjs";
import { dirname, join, resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
const port = Number(process.env.LATCHLIGHT_PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error("启动端口需要是 1 到 65535 之间的整数");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const health = "latchlight-solo-" + roomBuildId(root);
const instance = randomUUID();
const optionalArchitecture = "/assets/level/night-quarters-arch.glb";
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".css": "text/css",
  ".md": "text/plain; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
};
const licenseFiles = new Set([
  join(root, "node_modules/three/LICENSE"),
  join(root, "node_modules/three-mesh-bvh/LICENSE"),
  join(root, "node_modules/ws/LICENSE"),
  join(root, "node_modules/@dimforge/rapier3d-compat/LICENSE"),
  join(root, "THIRD_PARTY.md"),
  join(root, "LICENSE"),
]);
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const path = decodeURIComponent(url.pathname);
    if (req.method === "HEAD" && path === optionalArchitecture) {
      const info = await stat(join(root, path)).catch(error => {
        if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      });
      if (!info?.isFile()) {
        // A staged level may not ship the optional modular shell yet.
        res.writeHead(204, { "Cache-Control": "no-store" });
        res.end();
        return;
      }
    }
    if (path === "/health") {
      res.setHeader("X-Latchlight-Room", instance);
      res.setHeader("Cache-Control", "no-store");
      res.end(health);
      return;
    }
    const name = path === "/" ? "index.html" : path.slice(1);
    const file = resolve(root, name);
    const allowed = [
      "assets",
      "src",
      "node_modules/three/build",
      "node_modules/three/examples/jsm",
      "node_modules/three-mesh-bvh/src",
      "node_modules/@dimforge/rapier3d-compat/dist",
    ].some((dir) => file.startsWith(join(root, dir) + sep));
    if (!allowed && !licenseFiles.has(file) && file !== join(root, "index.html"))
      throw Error("missing");
    const type = licenseFiles.has(file) && !extname(file)
      ? "text/plain; charset=utf-8"
      : types[extname(file)] || "application/octet-stream";
    await sendStatic(req, res, file, type, health);
  } catch {
    if (res.headersSent || res.destroyed) return res.destroy();
    res.writeHead(404);
    res.end("Not found");
  }
});
function launch() {
  const url = new URL("http://127.0.0.1:" + port + "/");
  const language = process.argv.find(arg => arg === "--lang=en" || arg === "--lang=zh");
  if (language) url.searchParams.set("lang", language.slice("--lang=".length));
  console.log("Latchlight — local game / 本机游戏 " + url.href);
  if (!process.argv.some(arg => arg === "--open" || arg === "--open-solo")) return;
  const [command, ...args] = process.platform === "win32"
    ? ["rundll32.exe","url.dll,FileProtocolHandler",url.href]
    : [process.platform === "darwin" ? "open" : "xdg-open",url.href];
  const opener = spawn(command, args, { stdio: "ignore" });
  const manual = () => console.error("Open in your browser / 请在浏览器中打开 " + url.href);
  opener.once("error", manual);
  opener.once("exit", (code) => {
    if (code !== 0) manual();
  });
}
try {
  const room = await bindRoom(server, {
    firstPort: port,
    lastPort: port,
    host: "127.0.0.1",
    addresses: [],
    health,
  });
  if (room.reused) console.log("已有房间正在运行。");
  launch();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
