import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function roomBuildId(root) {
  const hash = createHash("sha256");
  function addFile(name) {
    const bytes = readFileSync(join(root, name));
    hash.update(name + "\0" + bytes.length + "\0");
    hash.update(bytes);
  }
  function addTree(dir) {
    const entries = readdirSync(join(root, dir), { withFileTypes: true }).sort(
      (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const name = dir + "/" + entry.name;
      if (entry.isDirectory()) addTree(name);
      else if (entry.isFile()) addFile(name);
    }
  }
  // Two rooms can share a port only when they serve identical game data.
  // npm ci verifies the dependency tarballs against package-lock.json.
  addFile("index.html");
  addFile("package-lock.json");
  for (const dir of ["src", "tools", "assets"]) addTree(dir);
  return hash.digest("hex").slice(0, 24);
}
