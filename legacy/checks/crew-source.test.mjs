import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("shipped inspection suit, cloth maps and 20 clips are rebuilt entirely from editable sources", async () => {
  const cwd = fileURLToPath(new URL("../", import.meta.url));
  const scratch = await mkdtemp(join(tmpdir(), "latchlight-crew-source-"));
  try {
    const target = join(scratch, "inspection.glb");
    execFileSync(process.execPath, ["tools/make-inspector.mjs", target], {
      cwd,
    });
    const [fresh, shipped] = await Promise.all([
      readFile(target),
      readFile(join(cwd, "assets/units/operator.glb")),
    ]);
    assert.ok(
      fresh.equals(shipped),
      "Authored source and playable asset differ",
    );
    const doc = JSON.parse(shipped.subarray(20, 20 + shipped.readUInt32LE(12)));
    const expected = [
      "idle",
      "idle_aiming",
      "idle_crouching_aiming",
      "death_from_the_front",
      "death_from_right",
      "injured_crawl",
      "injured_rest",
      "rescue_kneel",
    ];
    for (const gait of ["walk", "walk_crouching", "run"])
      for (const side of ["forward", "backward", "left", "right"])
        expected.push(gait + "_" + side);
    assert.deepEqual(doc.animations.map((a) => a.name).sort(), expected.sort());
    assert.equal(doc.images.length, 2);
    assert.ok(
      doc.images.every(
        (im) => im.mimeType === "image/png" && Number.isInteger(im.bufferView),
      ),
    );
    assert.ok(
      doc.meshes.every((m) =>
        m.primitives.every(
          (p) =>
            Number.isInteger(p.attributes.WEIGHTS_0) &&
            Number.isInteger(p.attributes.JOINTS_0),
        ),
      ),
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
