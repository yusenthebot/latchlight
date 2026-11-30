import { test } from "node:test";
import assert from "node:assert/strict";
import { egressMounts } from "../src/egress-signs.js";
import { areaName, blocksAnnex } from "../src/annex.js";

test("both signed branches enter assembly and point through open doorways toward the lift", () => {
  const signs = egressMounts();
  assert.deepEqual(signs.map(s => s.from + "/" + s.to).sort(), [
    "转运厅/维修车间", "转运厅/收货库", "维修车间/装配间", "收货库/装配间", "装配间/联络廊",
  ].sort());
  for (const { x, z, nx, nz, from, to } of signs) {
    assert.equal(areaName(x + nx, z + nz), from);
    assert.equal(areaName(x - nx, z - nz), to);
    assert.equal(blocksAnnex(x, z, 0.29), false);
  }
});
