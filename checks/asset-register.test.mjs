import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../assets/", import.meta.url));
const register = JSON.parse(readFileSync(join(root, "asset-register.json"), "utf8"));

function mediaFiles(directory = "") {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap(entry => {
    if (entry.name.startsWith(".")) return [];
    const name = directory ? directory + "/" + entry.name : entry.name;
    return entry.isDirectory() ? mediaFiles(name) : [name];
  });
}

test("every distributed media file has a source, license and matching digest", () => {
  const verified = new Map();
  for (const entry of register) {
    assert.ok(entry.title && entry.creators && entry.license, entry.title);
    for (const [name, expected] of Object.entries(entry.files)) {
      const digest = verified.get(name) ?? createHash("sha256").update(readFileSync(join(root, name))).digest("hex");
      assert.equal(digest, expected, name);
      verified.set(name, digest);
    }
  }
  const media = mediaFiles().filter(name => !["credits.html", "asset-register.json"].includes(name));
  assert.deepEqual([...verified.keys()].sort(), media.sort());
});

test("shipped glTF object, material and image names contain no Han lettering", () => {
  for (const name of mediaFiles().filter(name => /\.gl(?:tf|b)$/.test(name))) {
    const data = readFileSync(join(root, name));
    const doc = name.endsWith(".gltf") ? JSON.parse(data) : JSON.parse(data.toString("utf8", 20, 20 + data.readUInt32LE(12)));
    for (const group of [doc.nodes, doc.meshes, doc.materials, doc.images, doc.animations]) {
      for (const item of group ?? []) assert.doesNotMatch(item.name ?? "", /\p{Script=Han}/u, name);
    }
  }
});

test("source archives package the same program files as the tagged checkout", () => {
  const repository = fileURLToPath(new URL("../", import.meta.url));
  const files = JSON.parse(readFileSync(join(repository, "packaging/macos/program-files.json"), "utf8"));
  for (const name of files) assert.ok(existsSync(join(repository, name)), name);
  if (existsSync(join(repository, ".git"))) {
    const tracked = execFileSync("git", ["-C", repository, "ls-files", "-z", "--", "src", "tools"], { encoding: "utf8" });
    assert.deepEqual(
      files,
      tracked
        .split("\0")
        .filter((name) => Boolean(name) && !name.startsWith("tools/blender/")),
    );
  }
});
