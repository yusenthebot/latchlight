import { open } from "node:fs/promises";
import { extname } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

const compressible = new Set([
  ".html", ".js", ".css", ".svg", ".gltf", ".glb", ".bin", ".wav", ".hdr",
]);

function selectEncoding(header = "", canCompress) {
  const qualities = new Map();
  for (const entry of header.toLowerCase().split(",")) {
    const [name, weight] = entry.trim().split(/\s*;\s*/);
    const q = weight?.match(/^q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/);
    qualities.set(name, weight === undefined ? 1 : q ? Number(q[1]) : 0);
  }
  const gzip = qualities.get("gzip") ?? qualities.get("*") ?? 0;
  const identity = qualities.get("identity");
  if (canCompress && gzip > 0 && gzip >= (identity ?? 0)) return "gzip";
  if ((identity ?? (qualities.get("*") === 0 ? 0 : 1)) > 0) return "identity";
  return null;
}

export async function sendStatic(req, res, path, type, build) {
  const file = await open(path);
  try {
    const info = await file.stat({ bigint: true });
    if (!info.isFile()) throw Error("missing");
    const tag = '"' + [build, info.ino, info.size, info.ctimeNs].join("-") + '"';
    const headers = {
      "Cache-Control": "private, no-cache",
      ETag: "W/" + tag,
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
    };
    const canCompress = info.size >= 1024n && compressible.has(extname(path));
    if (canCompress) headers.Vary = "Accept-Encoding";
    const encoding = selectEncoding(req.headers["accept-encoding"], canCompress);
    if (!encoding) {
      res.writeHead(406, { "Cache-Control": "no-store", Vary: "Accept-Encoding" });
      res.end();
      return;
    }
    const conditional = req.method === "GET" || req.method === "HEAD";
    const matches = (req.headers["if-none-match"] ?? "").split(",").some((value) => {
      const candidate = value.trim();
      return candidate === "*" || candidate.replace(/^W\//, "") === tag;
    });
    if (conditional && matches) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    const gzip = encoding === "gzip";
    if (gzip) headers["Content-Encoding"] = "gzip";
    else headers["Content-Length"] = String(info.size);
    res.writeHead(200, headers);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    const source = file.createReadStream({ autoClose: false });
    if (gzip) await pipeline(source, createGzip({ level: 3 }), res);
    else await pipeline(source, res);
  } finally {
    await file.close();
  }
}
