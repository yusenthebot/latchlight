import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { pursuitField, nextStep } from "../tools/pursuit.mjs";
import { movePlayer, nearTerminal } from "../src/route.js";
import { GENERATOR, RENDEZVOUS } from "../src/chapter.js";
const dt = 1 / 30;
function match() {
  const c = new Campaign();
  return [c, c.add(), c.add()];
}
function control(c, p, patch = {}) {
  c.command(p, {
    kind: "input",
    seq: p.seq + 1,
    life: p.life,
    dx: 0,
    dz: 0,
    yaw: 0,
    pitch: 0,
    ...patch,
  });
}
function advance(c, n, p, action) {
  for (let i = 0; i < n; i++) {
    if (p) control(c, p, action);
    c.tick(dt);
  }
}
test("new chapter, authoritative hits, no friendly damage, actual walls block fire", () => {
  const [c, a, b] = match();
  assert.equal(c.stage, "search");
  assert.ok(Math.abs(a.z - b.z) < 2);
  Object.assign(a, { x: 0, z: 4, yaw: 0, pitch: -0.08 });
  Object.assign(b, { x: 0, z: 2 });
  Object.assign(c.enemies[0], { x: 0, z: -1 });
  c.shoot(a);
  assert.equal(b.hp, 100);
  assert.equal(c.enemies[0].hp, 1);
  Object.assign(c.enemies[0], { x: 4, z: -6 });
  Object.assign(a, { x: 0, z: -6, yaw: -Math.PI / 2, lastShot: -10 });
  c.shoot(a);
  assert.equal(c.enemies[0].hp, 1);
});
test("a downed teammate stays down, releasing use cancels rescue, both must vote after wipe", () => {
  const [c, a, b] = match();
  for (const e of c.enemies) e.hp = 0;
  b.hp = 0;
  b.respawnAt = Infinity;
  advance(c, 110);
  assert.equal(b.hp, 0);
  advance(c, 30, a, { use: true });
  assert.ok(b.aid > 0.9);
  advance(c, 1, a);
  assert.equal(b.aid, 0);
  assert.equal(a.rescues, 0);
  advance(c, 63, a, { use: true });
  assert.equal(b.hp, 45);
  a.hp = b.hp = 0;
  a.respawnAt = b.respawnAt = Infinity;
  c.tick(dt);
  assert.equal(c.stage, "lost");
  assert.deepEqual(
    c.snapshot().campaign.report.crew.map((p) => p.rescues),
    [1, 0],
  );
  const epoch = c.epoch;
  for (const p of [a, b]) {
    c.command(p, { kind: "retry", seq: p.seq + 1, life: p.life });
    if (p === a) assert.equal(c.epoch, epoch);
  }
  assert.equal(c.epoch, epoch + 1);
  assert.equal(c.stage, "search");
  assert.equal(a.hp, 100);
});
test("generator hold, three waves, coordinated extraction, restart on disconnect", () => {
  const [c, a, b] = match();
  Object.assign(a, { x: GENERATOR.x, z: GENERATOR.z + 1.15 });
  advance(c, 50, a, { use: true });
  assert.equal(c.stage, "hold");
  for (let i = 0; i < 650 && c.stage === "hold"; i++) {
    for (const e of c.enemies) e.hp = 0;
    c.tick(dt);
  }
  assert.equal(c.stage, "extract");
  assert.equal(c.nextWave, 3);
  Object.assign(a, RENDEZVOUS);
  c.tick(dt);
  assert.equal(c.stage, "extract");
  Object.assign(b, { x: -0.6, z: RENDEZVOUS.z });
  c.tick(dt);
  assert.equal(c.stage, "extract");
  Object.assign(b, { x: 1.42, z: RENDEZVOUS.z });
  c.tick(dt);
  assert.equal(c.stage, "safehouse");
  c.remove(b);
  assert.equal(c.stage, "waiting");
  c.add();
  assert.equal(c.stage, "search");
  assert.equal(c.enemies.filter((e) => !e.sleeping).length, 4);
});
test("pursuit routes around partitions and up both stair flights", () => {
  const p = { x: 21, z: -13.7 },
    field = pursuitField(RENDEZVOUS);
  for (let i = 0; i < 5000 && !nearTerminal(p); i++) {
    const n = nextStep(p, RENDEZVOUS, field),
      d = Math.hypot(n.x - p.x, n.z - p.z);
    if (!d) break;
    const step = Math.min(d, 0.06);
    movePlayer(p, ((n.x - p.x) * step) / d, ((n.z - p.z) * step) / d);
  }
  assert.ok(nearTerminal(p), JSON.stringify(p));
});
test("the horde can pursue into the receiving bay beside the stacked crates", () => {
  const target = { x: 15.3, z: -20 },
    p = { x: 13.15, z: -18.8 },
    field = pursuitField(target);
  for (
    let i = 0;
    i < 800 && Math.hypot(target.x - p.x, target.z - p.z) > 0.22;
    i++
  ) {
    const n = nextStep(p, target, field),
      d = Math.hypot(n.x - p.x, n.z - p.z);
    if (!d) break;
    const step = Math.min(d, 0.045);
    movePlayer(p, ((n.x - p.x) * step) / d, ((n.z - p.z) * step) / d);
  }
  assert.ok(
    Math.hypot(target.x - p.x, target.z - p.z) < 0.22,
    JSON.stringify(p),
  );
});
test("strikes allow retreat during windup and recheck contact at impact", () => {
  const [c, p] = match(),
    e = c.enemies[0];
  for (const other of c.enemies.slice(1)) other.hp = 0;
  Object.assign(e, { x: p.x, z: p.z - 0.9, cool: 0 });
  c.tick(dt);
  assert.ok(e.attack > 0);
  assert.equal(p.hp, 100);
  advance(c, 13, p, { dz: 1, sprint: true });
  assert.equal(p.hp, 100);
  Object.assign(e, { x: p.x, z: p.z - 0.9, cool: 0, attack: 0 });
  advance(c, 14, p, {});
  assert.ok(p.hp < 100);
});
test("horde members preserve separate positions approaching a stationary squad", () => {
  const [c, a, b] = match();
  c.stage = "hold";
  Object.assign(a, { x: 23.5, z: -4.5 });
  Object.assign(b, { x: 24.5, z: -4.5 });
  for (let i = 0; i < 1000; i++) {
    c.tick(dt);
    for (const e of c.enemies)
      for (const f of c.enemies.slice(e.id + 1))
        assert.ok(
          Math.hypot(e.x - f.x, e.z - f.z) >= 0.449,
          "overlapping actors " + e.id + "/" + f.id,
        );
  }
});
test("a pressured squad gets a bounded recovery window between reinforcements", () => {
  const [c, a, b] = match();
  c.stage = "hold";
  for (const e of c.enemies) e.hp = 0;
  function until(predicate, limit = 410) {
    for (let i = 0; i < limit && !predicate(); i++) c.tick(dt);
    assert(predicate());
  }
  c.tick(dt);
  const first = c.waveCue;
  assert.equal(first.gate, 0);
  assert.equal(c.nextWave, 0);
  a.hp = 25;
  until(() => c.nextWave === 1);
  assert(c.now >= first.arrival && c.now < first.arrival + dt);
  for (const e of c.enemies) e.hp = 0;
  const due = c.waveAt;
  until(() => c.waveCue.gate === 1);
  assert(c.now >= due + 7 && c.now < due + 7 + dt);
  const committed = { ...c.waveCue };
  a.hp = b.hp = 100;
  advance(c, 32);
  assert.deepEqual(c.waveCue, committed);
  until(() => c.nextWave === 2);
  assert(c.now >= committed.arrival && c.now < committed.arrival + dt);
  for (const e of c.enemies) e.hp = 0;
  const cleared = c.now;
  until(() => c.waveCue.gate === 2);
  assert(c.now >= cleared + 5 && c.now <= cleared + 5 + 2 * dt + 1e-7);
  until(() => c.nextWave === 3);
});
test("sprinting against a living infected cannot pass through its body", () => {
  const [c, p] = match(),
    e = c.enemies[0];
  for (const other of c.enemies.slice(1)) other.hp = 0;
  Object.assign(e, { x: p.x, z: p.z - 1, cool: 0 });
  advance(c, 25, p, { dz: -1, sprint: true });
  assert.ok(p.z >= e.z + 0.449);
});

test("a rescued squad keeps a short recovery window before the door warns", () => {
  const [c, a] = match();
  c.stage = "hold";
  for (const e of c.enemies) e.hp = 0;
  while (c.nextWave === 0 && c.now < 4) c.tick(dt);
  assert.equal(c.nextWave, 1);
  for (const e of c.enemies) e.hp = 0;
  a.hp = 24;
  advance(c, 96);
  const recovered = c.now;
  a.hp = 45;
  advance(c, 60);
  assert.equal(c.waveCue.gate, 0);
  advance(c, 15);
  assert.equal(c.waveCue.gate, 1);
  assert(c.waveCue.at - recovered >= 2.39 && c.waveCue.at - recovered < 2.45);
});
