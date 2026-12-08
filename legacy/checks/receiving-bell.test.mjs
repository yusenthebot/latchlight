import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { bellHandle, bellStop, sleeperHome } from "../src/receiving-bell.js";
import { infectedState } from "../src/infected-state.js";
import { DEPOT, packStations } from "../src/chapter.js";
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
function room() {
  const g = new Campaign(),
    a = g.add(),
    b = g.add(),
    s = g.enemies.find((e) => e.sleeping);
  for (const enemy of g.enemies) if (enemy !== s) enemy.hp = 0;
  Object.assign(a, bellHandle);
  Object.assign(b,packStations[1]);
  return { g, a, b, s };
}
function use(g, p, press, extra = {}) {
  g.command(p, {
    kind: "input",
    seq: p.seq + 1,
    life: p.life,
    dx: 0,
    dz: 0,
    yaw: 0,
    pitch: 0,
    use: press,
    ...extra,
  });
}
function tick(g, n = 1) {
  for (let i = 0; i < n; i++) g.tick(1 / 30);
}
test("门外拉铃让沉睡者循声离车，队友能搜包，它随后折返", () => {
  const { g, a, b, s } = room();
  use(g, a, true);
  tick(g);
  const once = g.bellAt;
  assert(Number.isFinite(once));
  tick(g, 45);
  assert.equal(infectedState(s).sleeping, false);
  assert(dist(s, sleeperHome) > 1);
  tick(g, 205);
  assert(dist(s, bellStop) < 0.2);
  assert(dist(s, DEPOT) > 9);
  for (let i = 0; i < 42; i++) {
    use(g, b, true, { crouch: true });
    tick(g);
  }
  assert(b.collected);
  assert.equal(a.collected, false);
  use(g, a, false);
  tick(g);
  use(g, a, true);
  tick(g, 35);
  assert.equal(g.bellAt, once);
  assert.equal(s.sleeping, true);
  tick(g, 350);
  assert(!s.investigation);
  assert(dist(s, sleeperHome) < 0.2);
  assert.equal(infectedState(s).sleeping, true);
  assert.equal(g.snapshot().campaign.bellAt, once);
});
test("墙内、受击、救援和第二章都不会顺带拉铃", () => {
  const { g, a, b } = room();
  Object.assign(a, { x: 12.9, z: -8.48 });
  use(g, a, true);
  tick(g);
  assert.equal(g.bellAt, null);
  Object.assign(a, bellHandle, { interrupted: true });
  tick(g);
  assert.equal(g.bellAt, null);
  Object.assign(b, { x: 13.45, z: -7.3, hp: 0, respawnAt: Infinity });
  for (let i = 0; i < 64; i++) {
    use(g, a, true);
    tick(g);
  }
  assert(b.hp > 0);
  assert.equal(g.bellAt, null);
  use(g, a, false);
  tick(g);
  g.enterSafehouse([...g.players.values()]);
  g.startRelay();
  Object.assign(a, bellHandle);
  use(g, a, true);
  tick(g);
  assert.equal(g.bellAt, null);
  // A spent handle is tied to a first-chapter run and a fresh run re-arms it.
  g.begin();
  Object.assign(a, bellHandle);
  use(g, a, true);
  tick(g);
  assert(Number.isFinite(g.bellAt));
  g.begin();
  assert.equal(g.bellAt, null);
});
test("调查途中近身或枪响能立刻打断，已响过的铃不再引走追击者", () => {
  for (const method of ["shot", "close"]) {
    const { g, a, b, s } = room();
    use(g, a, true);
    tick(g, 45);
    const before = g.bellAt;
    Object.assign(b, { x: s.x - 0.75, z: s.z });
    use(g, b, false);
    if (method === "shot")
      g.command(b, { kind: "shot", seq: b.seq + 1, life: b.life });
    tick(g, 4);
    assert.equal(s.sleeping, false);
    assert(!s.investigation);
    assert.equal(s.heardId, b.id);
    use(g, a, false);
    tick(g);
    use(g, a, true);
    tick(g);
    assert.equal(g.bellAt, before);
    assert(!s.investigation);
  }
});
