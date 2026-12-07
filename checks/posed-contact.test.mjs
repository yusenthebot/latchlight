import { test } from "node:test";
import assert from "node:assert/strict";
import { Ray, Vector3, Raycaster } from "three";
import { Campaign } from "../tools/campaign.mjs";
import { capsule } from "../tools/arena.mjs";
import {
  advanceInfectedPose,
  intersectInfected,
} from "../tools/infected-contact.mjs";
import { makeInfected } from "../src/infected.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { infectedState } from "../src/infected-state.js";

test("值班室真门框挡住身体，露出胶囊外的前臂可中，门边空隙可穿过", () => {
  const c = new Campaign(),
    p = c.add();
  c.add();
  const e = c.enemies[0];
  c.enemies = [e];
  Object.assign(e, { x: 2.68, z: -3.02, yaw: Math.PI / 2 });
  const targets = [
    { z: -2.99, surface: "stone" },
    { z: -3.32, surface: "infected" },
    { z: -3.42, surface: "stone" },
  ];
  for (const t of targets) {
    Object.assign(p, {
      x: 0,
      z: t.z,
      pitch: Math.atan2(1.01 - 1.6, 2.68),
      yaw: -Math.PI / 2,
      lastShot: -10,
    });
    const hp = e.hp;
    c.shoot(p);
    const s = c.snapshot().events.find((e) => e.kind === "shot");
    assert.equal(s.surface, t.surface);
    if (t.surface === "infected") {
      const ray = new Ray(
        new Vector3().fromArray(s.origin),
        new Vector3().fromArray(s.dir),
      );
      assert.equal(capsule(ray, e), Infinity);
      assert.equal(s.region.bone, "LeftForeArm");
      assert.equal(e.hp, hp - 2);
    } else assert.equal(e.hp, hp);
  }
});
test("两种实际皮肤的伸展与收回：同一条胶囊外射线随动作由空变中及再次落空", () => {
  for (const kind of [0, 1]) {
    const e = { kind, id: kind, x: 0, z: 0, yaw: 0, hp: 3, speed: 2.15 };
    const control = makeInfected(infectionRigs[kind], kind),
      meshes = [];
    control.root.traverse((m) => {
      if (m.isSkinnedMesh) meshes.push(m);
    });
    const candidates = [0.32, 0.35, 0.39].flatMap((x) =>
      [0.65, 0.85, 1.0, 1.15].map(
        (y) => new Ray(new Vector3(x, y, 2), new Vector3(0, 0, -1)),
      ),
    );
    for (const z of [0.32, 0.39, 0.48])
      for (const y of [0.85, 1.08, 1.26])
        candidates.push(new Ray(new Vector3(2, y, z), new Vector3(-1, 0, 0)));
    const records = candidates.map(() => []);
    const cast = new Raycaster();
    cast.far = 4;
    for (let i = 0; i < 66; i++) {
      if (i >= 25) {
        e.speed = 0;
        e.attack = Math.max(0, 0.64 - (i - 25) / 30);
      }
      advanceInfectedPose(e, 1 / 30);
      control.update(1 / 30, infectedState(e));
      if (i % 4) continue;
      for (const [j, ray] of candidates.entries()) {
        assert.equal(capsule(ray, e), Infinity);
        const h = intersectInfected(e, ray, 4);
        cast.ray.copy(ray);
        const native = cast.intersectObjects(meshes, false)[0];
        assert.equal(!!h, !!native);
        if (h) assert(Math.abs(native.distance - h.distance) < 0.00001);
        records[j].push(h?.region.part ?? ".");
      }
    }
    assert(
      records.some((r) =>
        /\.a+\./.test(r.map((p) => (p === "arm" ? "a" : ".")).join("")),
      ),
    );
  }
});

test("移动中以屏幕帧时间求交，半帧姿态与独立蒙皮射线一致", () => {
  for (const kind of [0, 1]) {
    const e = { id: kind, kind, x: 0, z: 0, yaw: 0, hp: 3, speed: 2.15 };
    const avatar = makeInfected(infectionRigs[kind], kind),
      meshes = [];
    avatar.root.traverse((m) => {
      if (m.isSkinnedMesh) meshes.push(m);
    });
    const dt = 1 / 30;
    for (let i = 0; i <= 60; i++) {
      e.x = i * dt * 2.15;
      advanceInfectedPose(e, dt, i * dt);
      if (i < 59) {
        avatar.root.position.x = e.x;
        avatar.update(dt, infectedState(e));
      }
    }
    const displayed = 58.5 * dt;
    avatar.root.position.x = displayed * 2.15;
    avatar.update(dt * 0.5, infectedState(e));
    const caster = new Raycaster();
    caster.far = 6;
    let expected = 0,
      matched = 0,
      currentMisses = 0;
    for (let x = -0.42; x <= 0.42; x += 0.038)
      for (let y = 0.6; y < 1.65; y += 0.077) {
        const ray = new Ray(
          new Vector3(avatar.root.position.x + x, y, 3),
          new Vector3(0, 0, -1),
        );
        caster.ray.copy(ray);
        const actual = caster.intersectObjects(meshes, false)[0];
        if (!actual) continue;
        expected++;
        const synced = intersectInfected(e, ray, 6, displayed);
        if (synced && Math.abs(synced.distance - actual.distance) < 0.035)
          matched++;
        if (!intersectInfected(e, ray, 6)) currentMisses++;
      }
    assert(
      expected > 50 && matched / expected >= 0.97 && currentMisses > 0,
      JSON.stringify({ kind, expected, matched, currentMisses }),
    );
  }
});
test("呼号者佩戴的防护面具与两种帽子能挡住本体以外的射线", async () => {
  const { respirator } = await import("../tools/infected-rigs.mjs");
  for (const [id, caller] of [
    [2, true],
    [3, false],
    [4, false],
  ]) {
    const kind = id % 3 === 1 ? 1 : 0,
      e = {
        id,
        kind,
        x: 0,
        z: 0,
        yaw: 0,
        hp: 3,
        speed: 0,
        ...(caller ? { call: "winding", callLeft: 0.6 } : {}),
      },
      control = makeInfected(
        infectionRigs[kind],
        id,
        caller ? respirator : null,
      );
    const skin = [],
      gear = [];
    control.root.traverse((n) => {
      if (n.isMesh)
        (n.name === "Caller respirator" || !n.isSkinnedMesh ? gear : skin).push(n);
    });
    for (let i = 0; i < 15; i++) {
      advanceInfectedPose(e, 1 / 30, i / 30);
      control.update(1 / 30, infectedState(e));
    }
    const cast = new Raycaster(),
      point = new Vector3();
    let visible = 0;
    for (const m of gear) {
      for (
        let i = 0;
        i < m.geometry.attributes.position.count && visible < 3;
        i += 23
      ) {
        m.getVertexPosition(i, point).applyMatrix4(m.matrixWorld);
        cast.set(
          new Vector3(2, point.y + 0.00001, point.z + 0.00001),
          new Vector3(-1, 0, 0),
        );
        const g = cast.intersectObjects(gear, false)[0];
        if (!g || cast.intersectObjects(skin, false).length) continue;
        const hit = intersectInfected(e, cast.ray, 4, 14 / 30);
        assert(hit);
        assert.equal(hit.region.part, "head");
        assert(Math.abs(hit.distance - g.distance) < 0.01);
        visible++;
      }
    }
    assert(visible >= 1, "No exposed accessory samples for " + id);
  }
});
test("重连首次显示直接恢复房主跑动片段的相位", () => {
  for (const kind of [0, 1]) {
    const bank = infectionRigs[kind],
      host = makeInfected(bank, kind),
      guest = makeInfected(bank, kind);
    const run = { speed: 2.15, down: false };
    for (let i = 0; i < 40; i++) host.update(1 / 30, run);
    guest.update(1 / 60, { ...run, clipTime: host.clipTime, hydrate: true });
    assert.equal(guest.action, "run");
    assert(Math.abs(host.clipTime - guest.clipTime) < 1e-6);
    const largest = Math.max(
      ...host.volumes
        .filter((v) => v.part === "arm")
        .map((v) =>
          v.pos.distanceTo(
            guest.volumes.find((m) => m.bone.name === v.bone.name).pos,
          ),
        ),
    );
    assert(largest < 0.025, kind + " arm displacement " + largest);
  }
});

test("急转 90 或 180 度，半帧轮廓随转身保持宽度", () => {
  for (const yaw of [Math.PI / 2, Math.PI]) {
    const e = { id: 0, kind: 0, x: 0, z: 0, yaw: 0, hp: 3, speed: 0 };
    const guest = makeInfected(infectionRigs[0], 0),
      meshes = [];
    guest.root.traverse((m) => {
      if (m.isSkinnedMesh) meshes.push(m);
    });
    advanceInfectedPose(e, 0, 0);
    e.yaw = yaw;
    advanceInfectedPose(e, 1 / 30, 1 / 30);
    guest.root.rotation.y = yaw / 2;
    guest.update(1 / 60, {
      ...infectedState(e),
      clipTime: e.clipTime,
      poseAge: -1 / 60,
    });
    const caster = new Raycaster();
    let visible = 0,
      correct = 0;
    for (let x = -0.4; x <= 0.4; x += 0.04)
      for (let y = 0.64; y < 1.7; y += 0.08) {
        caster.set(new Vector3(x, y, 2), new Vector3(0, 0, -1));
        const skin = caster.intersectObjects(meshes, false)[0];
        if (!skin) continue;
        visible++;
        const hit = intersectInfected(e, caster.ray, 5, 1 / 60);
        if (hit && Math.abs(hit.distance - skin.distance) < 0.02) correct++;
      }
    assert(
      visible > 55 && correct / visible > 0.97,
      JSON.stringify({ yaw, visible, correct }),
    );
  }
});
test("尸群首帧可命中，生成前的旧帧没有该感染者", () => {
  const room = new Campaign();
  room.add();
  room.add();
  room.stage = "hold";
  room.waveAt = 0;
  for (let i = 0; i < 80 && room.nextWave === 0; i++) room.tick(1 / 30);
  const e = room.enemies[5],
    frame = room.snapshot().campaign.enemies[5];
  assert.equal(frame.spawnedAt, room.now);
  assert(Number.isFinite(frame.clipTime));
  const ray = new Ray(new Vector3(e.x, 1.1, e.z + 3), new Vector3(0, 0, -1));
  assert(intersectInfected(e, ray, 5, room.now));
  assert.equal(intersectInfected(e, ray, 5, room.now - 1 / 30), null);
});

test("快速挥击沿原动画经过的半帧能命中前臂", () => {
  const e = {
      id: 0,
      kind: 0,
      x: 0,
      z: 0,
      yaw: 0,
      hp: 3,
      speed: 2.15,
      attack: 0,
    },
    guest = makeInfected(infectionRigs[0], 0),
    meshes = [];
  guest.root.traverse((m) => {
    if (m.isSkinnedMesh) meshes.push(m);
  });
  for (let k = 0; k <= 48; k++) {
    if (k >= 41) {
      e.speed = 0;
      e.attack = 0.64 - (k - 41) / 30;
    }
    advanceInfectedPose(e, 1 / 30, k / 30);
    if (k < 48)
      for (let i = 0; i < 2; i++) guest.update(1 / 60, infectedState(e));
  }
  guest.update(1 / 60, infectedState(e));
  const caster = new Raycaster();
  let visible = 0,
    correct = 0;
  for (let z = -0.52; z <= 0.74; z += 0.036)
    for (let y = 0.55; y < 1.8; y += 0.06) {
      caster.set(new Vector3(2, y, z), new Vector3(-1, 0, 0));
      const skin = caster.intersectObjects(meshes, false)[0];
      if (!skin) continue;
      visible++;
      const hit = intersectInfected(e, caster.ray, 5, 47.5 / 30);
      if (hit && Math.abs(hit.distance - skin.distance) < 0.025) correct++;
    }
  assert(
    visible >= 80 && correct / visible > 0.97,
    JSON.stringify({ visible, correct }),
  );
});
