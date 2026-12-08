import { execFileSync } from "node:child_process";
import { constants } from "node:fs";
import { access, copyFile, cp, link, mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const source = dirname(fileURLToPath(import.meta.url));
const root = resolve(source, "../..");
const [nodeFile, nodeLicense, output] = process.argv.slice(2).map(name => resolve(name));
if (!nodeFile || !nodeLicense || !output || !output.endsWith(".zip"))
  throw Error("Usage: node packaging/macos/build.mjs NODE NODE-LICENSE NEW-ARCHIVE.zip");
if (await stat(output).then(() => true, error => {
  if (error.code !== "ENOENT") throw error;
  return false;
})) throw Error("The requested archive already exists.");
await mkdir(dirname(output), { recursive: true });
const staging = await mkdtemp(join(tmpdir(), "latchlight-macos-"));
try {
  const folder = join(staging, "Latchlight");
  const app = join(folder, "Latchlight LAN.app");
  const contents = join(app, "Contents");
  const resources = join(contents, "Resources");
  const game = join(resources, "Game");
  const helpers = join(contents, "Helpers");
  const executable = join(contents, "MacOS", "RoomHost");
  for (const dir of [game, helpers, dirname(executable), join(game, "node_modules")])
    await mkdir(dir, { recursive: true });
  const creditFile = "assets/asset-register.json";
  const register = JSON.parse(await readFile(join(root, creditFile), "utf8"));
  const media = new Set(register.flatMap(entry => Object.keys(entry.files).map(name => "assets/" + name)));
  const runtime = [...media, creditFile, "assets/credits.html", "index.html", "package.json", "package-lock.json", "LICENSE", "THIRD_PARTY.md"];
  // A synced checkout may contain backup copies. Only the tracked program is part of a release.
  const checkout = await access(join(root, ".git")).then(() => true, error => {
    if (error.code !== "ENOENT") throw error;
    return false;
  });
  if (checkout) {
    const files = execFileSync("git", ["-C", root, "ls-files", "-z", "--", "src", "tools"], { encoding: "utf8" });
    runtime.push(...files.split("\0").filter(name => name && !name.startsWith("tools/blender/")));
  } else {
    runtime.push(...JSON.parse(await readFile(join(source, "program-files.json"), "utf8")));
  }
  for (const item of runtime) {
    if (item.split("/").some(part => !part || part === "." || part === ".."))
      throw Error("Invalid relative release path: " + item);
    await mkdir(dirname(join(game, item)), { recursive: true });
    await copyFile(join(root, item), join(game, item));
  }
  for (const library of ["three", "three-mesh-bvh", "ws", "@dimforge/rapier3d-compat"])
    await cp(join(root, "node_modules", library), join(game, "node_modules", library), { recursive: true, dereference: true });
  for (const item of ["en.lproj", "zh.lproj", "host-lifetime.mjs"])
    await cp(join(source, item), join(resources, item), { recursive: true });
  await copyFile(join(source, "Info.plist"), join(contents, "Info.plist"));
  await copyFile(nodeFile, join(helpers, "node"));
  await copyFile(nodeLicense, join(resources, "Node-License" + (nodeLicense.endsWith(".rtf") ? ".rtf" : ".txt")));
  for (const name of ["Play.command", "Readme.txt"]) await copyFile(join(source, name), join(folder, name));
  execFileSync("xcrun", ["clang", "-arch", "arm64", "-arch", "x86_64", "-mmacosx-version-min=11.0",
    "-fobjc-arc", "-Os", "-Wall", "-Wextra", "-Werror", "-framework", "Cocoa", join(source, "RoomHost.m"), "-o", executable]);
  // Finder metadata copied from source art is invalid inside a sealed app bundle.
  execFileSync("xattr", ["-cr", app]);
  execFileSync("codesign", ["--verify", "--strict", "--all-architectures", join(helpers, "node")]);
  execFileSync("codesign", ["--force", "--sign", "-", "--options", "runtime", app]);
  execFileSync("codesign", ["--verify", "--deep", "--strict", "--all-architectures", app]);
  const zip = join(staging, "archive.zip");
  execFileSync("ditto", ["-c", "-k", "--norsrc", "--keepParent", folder, zip]);
  // The destination may be on an external volume.
  const publication = await mkdtemp(join(dirname(output), ".latchlight-"));
  try {
    const local = join(publication, "archive.zip");
    await copyFile(zip, local);
    try {
      await link(local, output);
    } catch (error) {
      // Some removable volumes do not implement hard links. Preserve exclusive creation there too.
      if (!["ENOTSUP", "EOPNOTSUPP", "EPERM", "ENOSYS"].includes(error.code)) throw error;
      await copyFile(local, output, constants.COPYFILE_EXCL);
    }
  } finally {
    await rm(publication, { recursive: true, force: true });
  }
} finally {
  await rm(staging, { recursive: true, force: true });
}
