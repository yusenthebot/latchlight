import http from "node:http";
import { randomUUID } from "node:crypto";
import { roomBuildId } from "./build-id.mjs";
import { bindRoom } from "./room-port.mjs";
import { sendStatic } from "./static-file.mjs";
import { dirname, join, resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
const lan = process.argv.includes("--lan");
const requestedPort = process.env.LATCHLIGHT_PORT;
const firstPort = Number(requestedPort ?? (lan ? 43188 : 43187));
if (!Number.isInteger(firstPort) || firstPort < 1 || firstPort > 65535)
  throw Error("启动端口需要是 1 到 65535 之间的整数");
let port = firstPort;
const network = lan ? await import("./lan.mjs") : null;

const invite = () =>
  network
    .interfaces()
    .map(({ ip }) => "http://" + ip + ":" + port + "/?duel=1");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const health =
  (lan ? "latchlight-lan-" : "latchlight-solo-") +
  roomBuildId(root);
const instance = randomUUID();
let networkRoom;
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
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
  join(root, "node_modules/ws/LICENSE"),
  join(root, "THIRD_PARTY.md"),
  join(root, "LICENSE"),
]);
const server = http.createServer(async (req, res) => {
  try {
    if (
      lan &&
      (!network.localPeer(req.socket.remoteAddress) ||
        !network.allowedHost(req.headers.host, port))
    ) {
      res.writeHead(403);
      res.end();
      return;
    }
    const url = new URL(req.url, "http://localhost");
    const path = decodeURIComponent(url.pathname);
    if ((path === "/" || path === "/index.html") && (req.method === "GET" || req.method === "HEAD")) {
      const isRoom = ["menu", "coop", "duel"].some(mode => url.searchParams.has(mode));
      if ((lan && !isRoom && !url.searchParams.has("solo")) || (!lan && isRoom)) {
        for (const key of ["menu", "coop", "duel", "solo"]) url.searchParams.delete(key);
        url.searchParams.set(lan ? "menu" : "solo", "1");
        res.writeHead(302, { Location: "/" + url.search, "Cache-Control": "no-store" });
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
    if (lan && path === "/room-info") {
      if (!networkRoom) {
        res.writeHead(503, { "Cache-Control": "no-store", "Retry-After": "1" });
        res.end();
        return;
      }
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      res.end(
        JSON.stringify({
          urls: invite(),
          ...networkRoom.status(),
        }),
      );
      return;
    }
    const name = path === "/" ? "index.html" : path.slice(1);
    const file = resolve(root, name);
    const allowed = [
      "assets",
      "src",
      "node_modules/three/build",
      "node_modules/three/examples/jsm",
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
  if (process.argv.includes("--open-menu")) url.search = "?menu=1";
  else if (process.argv.includes("--open-solo")) url.search = "?solo=1";
  else if (lan && process.argv.includes("--open")) url.search = "?duel=1";
  const language = process.argv.find(arg => arg === "--lang=en" || arg === "--lang=zh");
  if (language) url.searchParams.set("lang", language.slice("--lang=".length));
  console.log("Latchlight — local game / 本机游戏 " + url.href);
  if (lan) {
    console.log("LAN lobby / 局域网大厅", invite().map(address => address.replace("?duel=1", "?menu=1")).join("  "));
    console.log(
      "LAN co-op / 双人合作",
      invite()
        .map((url) => url.replace("?duel=1", "?coop=1"))
        .join("  "),
    );
    console.log("LAN versus / 双人对战", invite().join("  "));
  }
  if (!process.argv.some((arg) => ["--open", "--open-solo", "--open-menu"].includes(arg))) return;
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
    firstPort,
    lastPort: lan && requestedPort === undefined ? firstPort + 9 : firstPort,
    host: lan ? "0.0.0.0" : "127.0.0.1",
    addresses: lan
      ? [...new Set(network.interfaces().map((row) => row.ip))]
      : [],
    health,
  });
  port = room.port;
  if (room.reused) console.log("已有房间正在运行。");
  else if (lan) {
    const { checkpointStore } = await import("./checkpoint-store.mjs");
    networkRoom = network.attachRoom(server, port, { store: checkpointStore(), build: health });
  }
  launch();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
