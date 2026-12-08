import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

async function start(t, lan) {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const directory = await mkdtemp(join(tmpdir(), "latchlight-entry-"));
  const child = spawn(process.execPath, ["tools/serve.mjs", ...(lan ? ["--lan"] : [])], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: { ...process.env, LATCHLIGHT_PORT: String(port), LATCHLIGHT_SAVE_DIR: directory },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
    await rm(directory, { recursive: true, force: true });
  });
  await Promise.race([
    once(child.stdout, "data", { signal: AbortSignal.timeout(20000) }),
    exit.then(([code]) => { throw Error("Game server exited before startup: " + code); }),
  ]);
  return "http://127.0.0.1:" + port;
}

test("the public solo server serves the mission and returns room links to the same language", async t => {
  const base = await start(t, false);
  const home = await fetch(base);
  assert.equal(home.status, 200);
  assert.equal(home.redirected, false);
  assert.match(await home.text(), /class="wordmark" lang="en">Latchlight</);
  assert.match(await (await fetch(base + "/health")).text(), /^latchlight-solo-[a-f0-9]{24}$/);
  const room = await fetch(base + "/?coop=1&lang=zh", { redirect: "manual" });
  assert.equal(room.status, 302);
  const redirect = new URL(room.headers.get("location"), base);
  assert.equal(redirect.searchParams.get("solo"), "1");
  assert.equal(redirect.searchParams.get("lang"), "zh");
  assert.equal((await fetch(base + "/room-info")).status, 404);
});

test("the LAN server opens its lobby, both rooms and the solo mission at the same origin", async t => {
  const base = await start(t, true);
  const home = await fetch(base + "/?lang=en", { redirect: "manual" });
  assert.equal(home.status, 302);
  const redirect = new URL(home.headers.get("location"), base);
  assert.equal(redirect.searchParams.get("menu"), "1");
  assert.equal(redirect.searchParams.get("lang"), "en");
  for (const mode of ["menu", "duel", "coop", "solo"]) {
    const entry = await fetch(base + "/?" + mode + "=1", { method: "HEAD" });
    assert.equal(entry.status, 200);
    assert.equal(entry.redirected, false);
  }
  assert.match(await (await fetch(base + "/health")).text(), /^latchlight-lan-[a-f0-9]{24}$/);
  const status = await (await fetch(base + "/room-info")).json();
  assert.deepEqual(status.occupied, { coop: 0, duel: 0 });
});
