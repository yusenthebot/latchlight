import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:net";
import test from "node:test";
import { fileURLToPath } from "node:url";

async function start(t) {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const child = spawn(process.execPath, ["tools/serve.mjs"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: { ...process.env, LATCHLIGHT_PORT: String(port) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  });
  await Promise.race([
    once(child.stdout, "data", { signal: AbortSignal.timeout(20000) }),
    exit.then(([code]) => { throw Error("Game server exited before startup: " + code); }),
  ]);
  return "http://127.0.0.1:" + port;
}

test("the solo server opens the bodycam directly and preserves legacy bookmarks", async t => {
  const base = await start(t);
  for (const query of ["", "?solo=1&lang=en", "?menu=1&lang=zh", "?webgl=1&hud=1&freeAim=0"]) {
    const home = await fetch(base + "/" + query);
    assert.equal(home.status, 200);
    assert.equal(home.redirected, false);
    const html = await home.text();
    assert.match(html, /AXON-CLASS BWC \/\/ UNIT 01/);
    assert.match(html, /type="module" src="src\/entry\.js"/);
    assert.doesNotMatch(html, /id="(?:mast|foyer)"/);
  }
  assert.match(await (await fetch(base + "/health")).text(), /^latchlight-solo-[a-f0-9]{24}$/);
  assert.equal((await fetch(base + "/room-info")).status, 404);
  assert.equal((await fetch(base + "/legacy/src/duel.js")).status, 404);
});

test("the staged Blender architecture can be probed without a browser resource error", async t => {
  const base = await start(t);
  const path = "assets/level/night-quarters-arch.glb";
  const exists = await stat(new URL("../" + path, import.meta.url)).then(file => file.isFile(), () => false);
  const probe = await fetch(base + "/" + path, { method: "HEAD" });
  assert.equal(probe.status, exists ? 200 : 204);
  if (exists) assert.equal(probe.headers.get("content-type"), "model/gltf-binary");
  assert.equal(await probe.text(), "");
});

test("active runtime and shipped helper imports resolve without the archive", async () => {
  const root = new URL("../", import.meta.url);
  const files = JSON.parse(await readFile(new URL("packaging/macos/program-files.json", root), "utf8"));
  for (const path of files.filter(path => /\.(?:m?js)$/.test(path))) {
    const importer = new URL(path, root);
    const source = await readFile(importer, "utf8");
    const references = source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)["'](\.[^"'\n]+)["']/g);
    for (const [, path] of references) {
      const dependency = new URL(path, importer);
      assert.ok(!dependency.pathname.includes("/legacy/"), dependency.href);
      assert.ok((await stat(dependency)).isFile(), dependency.href);
    }
  }
});
