import test from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  readdirSync,
  readFileSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Campaign } from "../tools/campaign.mjs";
import { checkpointStore } from "../tools/checkpoint-store.mjs";
function box(t) {
  const dir = mkdtempSync(join(tmpdir(), "latchlight-save-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return {
    dir,
    path: join(dir, "厂区安全屋.json"),
    store: checkpointStore(dir),
  };
}
function safehouse(store) {
  const c = new Campaign(store),
    a = c.add(),
    b = c.add();
  Object.assign(a, { x: 0.55, z: -15.2, hp: 71, reserve: [4, 8], lamp: true, pitch: -0.32 });
  Object.assign(b, { x: 1.25, z: -15.2, hp: 46, reserve: [1, 0], lamp: false, pitch: 0.27 });
  c.now = 35;
  c.emit("shot", {
    origin: [0, 1, 0],
    point: [-2, 2, 3],
    normal: [1, 0, 0],
    surface: "stone",
  });
  c.now = 65;
  c.enterSafehouse([a, b]);
  return { c, a, b };
}
function pick(c, p, choice, override = {}) {
  c.command(p, {
    kind: "choose-start",
    pick: choice,
    life: p.life,
    epoch: c.epoch,
    seq: p.seq + 1,
    ...override,
  });
}
test("安全屋保存双人装备；换房时可以交换认领，独立恢复时钟、破坏和事件编号", (t) => {
  const { store, path } = box(t);
  const { a, b } = safehouse(store);
  assert.equal(JSON.parse(readFileSync(path)).crew[1].hp, 46);
  const c = new Campaign(store),
    x = c.add(),
    y = c.add();
  assert.equal(c.stage, "departure");
  pick(c, x, 0, { epoch: -1 });
  assert.deepEqual(c.saveChoices, [null, null]);
  pick(c, x, 0);
  pick(c, y, 0);
  assert.equal(c.stage, "departure");
  c.tick(1);
  pick(c, x, 1);
  assert.equal(c.stage, "recover");
  assert.equal(x.hp, b.hp);
  assert.equal(y.hp, a.hp);
  assert.deepEqual(x.reserve, b.reserve);
  assert.equal(c.now - c.damageHistory[0].at, 30);
  const id = c.eventId;
  c.emit("shot", {
    surface: "metal",
    origin: [0, 0, 0],
    point: [1, 0, 0],
    normal: [0, 1, 0],
  });
  assert(c.eventId > id);
  c.stage = "lost";
  c.startRelay();
  assert.equal(c.damageHistory.length, 1);
  assert.equal(c.players.get(0).hp, 46);
});
test("分歧可改票，双人新开不覆盖旧档；未就绪、离房和新搭档不会继承投票", (t) => {
  const { store, path } = box(t);
  safehouse(store);
  const old = readFileSync(path);
  const c = new Campaign(store),
    a = c.add(),
    b = c.add();
  pick(c, a, 0);
  pick(c, b, "new");
  assert.equal(c.stage, "departure");
  c.remove(b);
  const next = c.add();
  assert.deepEqual(c.saveChoices, [null, null]);
  pick(c, next, "new");
  pick(c, a, "new");
  assert.equal(c.stage, "search");
  assert.equal(a.hp, 100);
  assert.deepEqual(old, readFileSync(path));
});
test("存档异常可继续首章，旧文件在修复性写盘时另存，校验失败不会覆盖上次成功保存", (t) => {
  const { store, dir, path } = box(t);
  writeFileSync(path, "broken");
  assert.match(store.read().warning, /读取/);
  const { c } = safehouse(store);
  assert.equal(c.saveResult, "saved");
  const backup = readdirSync(dir).find((n) => n.endsWith(".bak"));
  assert.equal(readFileSync(join(dir, backup), "utf8"), "broken");
  const raw = readFileSync(path),
    record = JSON.parse(raw);
  for (const patch of [
    { version: 2 },
    { crew: [record.crew[0], { ...record.crew[1], hp: 999 }] },
    { damage: [{ ...record.damage[0], point: [1, null, 2] }] },
  ]) {
    assert.throws(() => store.write({ ...record, ...patch }));
    assert.deepEqual(readFileSync(path), raw);
  }
});
test("写盘失败照常进入第二章，排除磁盘故障可在安全屋重试", (t) => {
  const { dir } = box(t),
    where = join(dir, "blocked");
  writeFileSync(where, "file");
  const store = checkpointStore(where),
    { c, a } = safehouse(store);
  assert.equal(c.saveResult, "failed");
  assert(c.checkpoint.get(0));
  rmSync(where);
  mkdirSync(where);
  c.command(a, {
    kind: "save-again",
    seq: a.seq + 1,
    life: a.life,
    epoch: c.epoch,
  });
  assert.equal(c.saveResult, "saved");
  assert.equal(store.read().record.crew[0].hp, 71);
  c.startRelay();
  assert.equal(c.stage, "recover");
});

test("已运行的房主为新队伍刷新存档，同一队伍投票期间锁定看到的装备", (t) => {
  const { store } = box(t),
    c = new Campaign(store),
    a = c.add();
  safehouse(store);
  const b = c.add();
  assert.equal(c.stage, "departure");
  pick(c, a, 0);
  const later = store.read().record;
  later.crew[0].hp = 99;
  store.write(later);
  pick(c, b, 1);
  assert.equal(c.stage, "recover");
  assert.equal(a.hp, 71);
});

test("重叠的两套装备站位不能加载为双方都走不动的存档", (t) => {
  const { store, dir, path } = box(t);
  safehouse(store);
  const record = store.read().record;
  Object.assign(record.crew[1], { x: record.crew[0].x, z: record.crew[0].z });
  writeFileSync(path, JSON.stringify(record));
  // Reject this impossible floor position even when both generations contain it.
  writeFileSync(join(dir, "厂区安全屋备用.json"), JSON.stringify(record));
  assert.equal(store.read().record, null);
});

function stockCommand(c, p, kind, extra = {}) {
  const message = {
    kind,
    epoch: c.epoch,
    life: p.life,
    seq: p.seq + 1,
    ...extra,
  };
  c.command(p, message);
  return message;
}
test("双人整备以实际余量交接，锁定可撤回，出发和团灭读同一份物资", (t) => {
  const { store } = box(t),
    { c, a, b } = safehouse(store);
  const first = stockCommand(c, a, "handoff", { item: "rifle", amount: 6 });
  c.command(a, first);
  assert.deepEqual([a.reserve[1], b.reserve[1]], [2, 6]);
  for (const edit of [
    { item: "rifle", amount: 3 },
    { item: "rifle", amount: -4 },
    { item: "rifle", amount: 0.4 },
    { item: "ammo", amount: 1 },
    { item: "patch", amount: 1 },
    { item: "rifle", amount: 1, epoch: c.epoch - 1 },
  ]) {
    stockCommand(c, a, "handoff", edit);
  }
  assert.deepEqual([a.reserve[1], b.reserve[1]], [2, 6]);
  stockCommand(c, a, "continue");
  stockCommand(c, b, "handoff", { item: "rifle", amount: 6 });
  stockCommand(c, b, "cancel-ready");
  assert.deepEqual(c.snapshot().campaign.votes, [a.id]);
  assert.equal(b.reserve[1], 6);
  stockCommand(c, a, "cancel-ready");
  stockCommand(c, a, "handoff", { item: "rifle", amount: 2 });
  assert.deepEqual(
    store.read().record.crew.map((p) => p.reserve[1]),
    [0, 8],
  );
  for (const p of [a, b]) stockCommand(c, p, "continue");
  assert.equal(c.stage, "recover");
  b.reserve[1] = 0;
  a.hp = b.hp = 0;
  a.respawnAt = b.respawnAt = Infinity;
  c.tick(1 / 30);
  for (const p of [a, b]) stockCommand(c, p, "retry");
  assert.deepEqual([a.reserve[1], b.reserve[1]], [0, 8]);
});
test("交接写盘失败后现场物资守恒，重试原子保存两份装备", (t) => {
  const { store } = box(t),
    { c, a, b } = safehouse(store);
  const write = store.write.bind(store);
  store.write = () => {
    throw Error("test: storage unavailable");
  };
  stockCommand(c, a, "handoff", { item: "rifle", amount: 6 });
  assert.equal(c.saveResult, "failed");
  assert.deepEqual(
    store.read().record.crew.map((p) => p.reserve[1]),
    [8, 0],
  );
  assert.deepEqual(
    [...c.checkpoint.values()].map((p) => p.reserve[1]),
    [2, 6],
  );
  store.write = write;
  stockCommand(c, b, "save-again");
  assert.equal(c.saveResult, "saved");
  assert.deepEqual(
    store.read().record.crew.map((p) => p.reserve[1]),
    [2, 6],
  );
});

test("双方同时给出不同物资时按各自确认数量结算，整队总量不变", (t) => {
  const { store } = box(t),
    { c, a, b } = safehouse(store);
  b.patches = 1;
  c.checkpoint.get(b.id).patches = 1;
  const revision = c.saveRevision;
  stockCommand(c, a, "handoff", { item: "rifle", amount: 6, revision });
  stockCommand(c, b, "handoff", { item: "patch", amount: 1, revision });
  assert.deepEqual(
    store.read().record.crew.map((p) => [p.reserve[1], p.patches]),
    [
      [2, 1],
      [6, 0],
    ],
  );
  stockCommand(c, a, "continue", { revision });
  assert.equal(c.votes.size, 0);
  b.reserve[1] = 999;
  stockCommand(c, a, "handoff", { item: "rifle", amount: 2 });
  assert.equal(b.reserve[1], 999);
});

test("首次保存即有备用，缺主档可读，读取和选装不写回", (t) => {
  const { store, dir, path } = box(t);
  assert.deepEqual(store.read(), { record: null, warning: null });
  safehouse(store);
  const backup = join(dir, "厂区安全屋备用.json");
  const first = readFileSync(path);
  assert.deepEqual(readFileSync(backup), first);
  rmSync(path);
  const c = new Campaign(store), a = c.add(), b = c.add();
  assert.equal(c.snapshot().campaign.departure.recovered, true);
  pick(c, a, 1);
  pick(c, b, 0);
  assert.equal(c.stage, "recover");
  assert.deepEqual([a.hp, b.hp], [46, 71]);
  assert.deepEqual(readFileSync(backup), first);
  assert.deepEqual(readdirSync(dir).filter(name => name !== ".checkpoint-lock.sqlite"), ["厂区安全屋备用.json"]);
});

test("三次保存保留上一份，主档损坏后的修复保存保留备用和损坏原件", (t) => {
  const { store, dir, path } = box(t);
  const { c, a } = safehouse(store);
  const backup = join(dir, "厂区安全屋备用.json");
  const first = readFileSync(path);
  stockCommand(c, a, "handoff", { item: "rifle", amount: 2 });
  assert.deepEqual(readFileSync(backup), first);
  const second = readFileSync(path);
  stockCommand(c, a, "handoff", { item: "rifle", amount: 3 });
  assert.deepEqual(readFileSync(backup), second);
  assert.deepEqual(store.read().record.crew.map(p => p.reserve[1]), [3, 5]);
  const invalid = Buffer.from('{"version":1,"map":');
  writeFileSync(path, invalid);
  const recovered = store.read();
  assert.equal(recovered.recovered, true);
  assert.deepEqual(recovered.record.crew.map(p => p.reserve[1]), [6, 2]);
  assert.deepEqual(readFileSync(path), invalid);
  stockCommand(c, a, "handoff", { item: "rifle", amount: 1 });
  assert.deepEqual(readFileSync(backup), second);
  const archived = readdirSync(dir).filter(name => name.endsWith(".bak"));
  assert.equal(archived.length, 1);
  assert.deepEqual(readFileSync(join(dir, archived[0])), invalid);
  assert.deepEqual(store.read().record.crew.map(p => p.reserve[1]), [2, 6]);
});

test("旧版单文件正常读取；备用位置写入失败时主档原封不动", (t) => {
  const { store, dir, path } = box(t);
  safehouse(store);
  const backup = join(dir, "厂区安全屋备用.json");
  const first = readFileSync(path);
  rmSync(backup);
  const old = store.read();
  assert.deepEqual(old.record, JSON.parse(first));
  assert.equal(old.warning, null);
  assert.deepEqual(readdirSync(dir).filter(name => name !== ".checkpoint-lock.sqlite"), ["厂区安全屋.json"]);
  mkdirSync(backup);
  const updated = { ...old.record, savedAt: old.record.savedAt + 1000 };
  assert.throws(() => store.write(updated));
  assert.deepEqual(readFileSync(path), first);
  assert.equal(store.read().record.savedAt, old.record.savedAt);
  rmSync(backup, { recursive: true });
  store.write(updated);
  assert.deepEqual(readFileSync(backup), first);
});

test("两份都无法读取时允许首章开局，下一次保存保留两份原始字节", (t) => {
  const { store, dir, path } = box(t);
  const backup = join(dir, "厂区安全屋备用.json");
  writeFileSync(path, '{"version":4}');
  writeFileSync(backup, "broken");
  const read = store.read();
  assert.equal(read.record, null);
  assert.match(read.warning, /第一章/);
  const { c } = safehouse(store);
  assert.equal(c.saveResult, "saved");
  assert.deepEqual(readFileSync(backup), readFileSync(path));
  const archives = readdirSync(dir).filter(n => n.endsWith(".bak"));
  assert.deepEqual(archives.map(n => readFileSync(join(dir, n), "utf8")).sort(), ["broken", '{"version":4}']);
});

test("连续重试备用写入失败时不会反复复制损坏主档", (t) => {
  const { store, dir, path } = box(t);
  safehouse(store);
  const record = store.read().record;
  const backup = join(dir, "厂区安全屋备用.json");
  rmSync(backup);
  mkdirSync(backup);
  writeFileSync(path, "damaged");
  for (let i = 0; i < 3; i++) assert.throws(() => store.write(record));
  assert.equal(readFileSync(path, "utf8"), "damaged");
  assert.equal(readdirSync(dir).filter(n => n.endsWith(".bak")).length, 0);
});

// Pause an independent real writer immediately before its primary rename.
async function competingWriter(dir, record, t) {
  const writer = spawn(process.execPath, ["--input-type=module", "-e", `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    import { join } from "node:path";
    const [module, dir, raw] = process.argv.slice(1);
    const rename = fs.renameSync;
    fs.renameSync = function(from, to) {
      if (to === join(dir, "厂区安全屋.json")) {
        fs.writeSync(1, "ready");
        fs.readSync(0, Buffer.alloc(1), 0, 1);
      }
      return rename(from, to);
    };
    syncBuiltinESMExports();
    const {checkpointStore} = await import(module);
    checkpointStore(dir).write(JSON.parse(raw));
  `, new URL("../tools/checkpoint-store.mjs", import.meta.url).href, dir, JSON.stringify(record)],
  { stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => writer.kill());
  const exit = once(writer, "exit");
  await Promise.race([
    once(writer.stdout, "data").then(([chunk]) => assert.equal(String(chunk), "ready")),
    exit.then(() => { throw Error("写入进程未取得存档锁"); }),
  ]);
  return { writer, exit };
}

test("并发房主可以重试，提交顺序保存在两代文件中；崩溃的房主自动释放锁", async (t) => {
  const { store, dir } = box(t);
  const { c, a } = safehouse(store);
  const base = store.read().record;
  const second = { ...base, savedAt: base.savedAt + 1 };
  let job = await competingWriter(dir, second, t);
  stockCommand(c, a, "handoff", { item: "rifle", amount: 2 });
  assert.equal(c.saveResult, "failed");
  assert.match(c.saveWarning, /另一个房间/);
  assert.equal(store.read().record.savedAt, base.savedAt);
  job.writer.stdin.end("1");
  assert.deepEqual(await job.exit, [0, null]);
  stockCommand(c, a, "save-again");
  assert.equal(c.saveResult, "saved");
  const backup = join(dir, "厂区安全屋备用.json");
  assert.deepEqual(JSON.parse(readFileSync(backup)), second);
  assert.deepEqual(store.read().record.crew.map(p => p.reserve[1]), [6, 2]);

  const beforeCrash = store.read().record;
  job = await competingWriter(dir, { ...base, savedAt: base.savedAt + 2 }, t);
  job.writer.kill("SIGKILL");
  await job.exit;
  assert.deepEqual(store.read().record, beforeCrash);
  store.write(base);
  assert.deepEqual(JSON.parse(readFileSync(backup)), beforeCrash);
  assert.deepEqual(store.read().record, base);
});


test("a cold host restores the chosen kit's light and view angle again after a wipe", (t) => {
  const { store } = box(t);
  const { a, b } = safehouse(store);
  const restarted = new Campaign(store);
  const x = restarted.add(), y = restarted.add();
  pick(restarted, x, 1);
  pick(restarted, y, 0);
  const look = (p) => [p.lamp, p.pitch];
  assert.deepEqual([look(x), look(y)], [look(b), look(a)]);
  x.lamp = true;
  y.pitch = 1;
  restarted.stage = "lost";
  restarted.startRelay();
  assert.deepEqual([look(x), look(y)], [look(b), look(a)]);
});

test("old safehouse kits default to a level view with the lamp off", (t) => {
  const { store, path } = box(t);
  safehouse(store);
  const original = JSON.parse(readFileSync(path));
  for (const kit of original.crew) {
    delete kit.lamp;
    delete kit.pitch;
  }
  writeFileSync(path, JSON.stringify(original));
  const loaded = store.read();
  assert.ok(!loaded.recovered);
  assert.deepEqual(loaded.record.crew.map(p => [p.lamp, p.pitch]), [[false, 0], [false, 0]]);
  for (const bad of [{lamp:"on"}, {pitch:null}, {pitch:1.5}]) {
    const invalid = structuredClone(original);
    Object.assign(invalid.crew[0],bad);
    assert.throws(() => store.write(invalid));
  }
});

test("安全屋修补按看到的护甲与包数扣费，准备锁定，同一目标同时修只结算一次", (t) => {
  const { store } = box(t);
  const { c, a, b } = safehouse(store);
  for (const p of [a,b]) {
    p.patches = 2;
    c.checkpoint.get(p.id).patches = 2;
  }
  const request = {target:b.id, armor:b.hp, packs:2};
  const revision = c.saveRevision;
  for (const invalid of [
    {target:3}, {target:"1"}, {armor:b.hp+1}, {packs:0}, {epoch:c.epoch-1}, {life:a.life+1},
  ]) stockCommand(c,a,"bench-repair",{...request,...invalid});
  stockCommand(c,a,"continue",{revision});
  stockCommand(c,b,"bench-repair",request);
  assert.equal(c.saveRevision,revision);
  stockCommand(c,a,"cancel-ready");
  const accepted = stockCommand(c,a,"bench-repair",request);
  c.command(a,accepted);
  stockCommand(c,b,"bench-repair",request);
  assert.deepEqual([a.patches,b.hp,b.patches],[1,81,2]);
  assert.equal(c.saveRevision,revision+1);
  stockCommand(c,b,"bench-repair",{target:b.id,armor:81,packs:2});
  stockCommand(c,b,"bench-repair",{target:b.id,armor:100,packs:1});
  stockCommand(c,a,"continue",{revision});
  assert.deepEqual([a.patches,b.hp,b.patches,c.votes.size],[1,100,1,0]);
  assert.deepEqual(store.read().record.crew.map(v=>[v.hp,v.patches]),[[71,1],[100,1]]);
  stockCommand(c,a,"continue");stockCommand(c,b,"continue");
  assert.equal(c.stage,"recover");
  a.hp=b.hp=1;
  c.finishChapter("lost");
  stockCommand(c,a,"retry");stockCommand(c,b,"retry");
  assert.deepEqual([a.hp,a.patches,b.hp,b.patches],[71,1,100,1]);
});

test("安全屋修补写盘失败保留本场护甲，重试保存不再扣包", (t) => {
  const {store} = box(t);
  const {c,a,b} = safehouse(store);
  a.patches=c.checkpoint.get(a.id).patches=1;
  const write=store.write;
  store.write=()=>{throw Error("测试写入失败");};
  stockCommand(c,a,"bench-repair",{target:b.id,armor:b.hp,packs:a.patches});
  assert.deepEqual([c.saveResult,b.hp,a.patches],["failed",81,0]);
  stockCommand(c,a,"bench-repair",{target:b.id,armor:b.hp,packs:0});
  assert.equal(b.hp,81);
  store.write=write;
  stockCommand(c,b,"save-again");
  assert.deepEqual(store.read().record.crew.map(v=>[v.hp,v.patches]),[[71,0],[81,0]]);
});

test("同一帧两人各自整备，独立保留动画时间，过期后只保留最后的文字回执", (t) => {
  const {store}=box(t);
  const {c,a,b}=safehouse(store);
  for (const player of [a,b]) {
    player.patches = c.checkpoint.get(player.id).patches = 1;
    stockCommand(c,player,"bench-repair",{target:player.id,packs:1,armor:player.hp});
  }
  const frame=c.snapshot().campaign;
  assert.deepEqual(frame.benchActions,[{target:a.id,at:c.now},{target:b.id,at:c.now}]);
  assert.equal(frame.benchRepair.donor,b.id);
  c.tick(3);
  assert.deepEqual(c.snapshot().campaign.benchActions,[null,null]);
  assert.equal(c.snapshot().campaign.benchRepair.after,b.hp);
});

test("yard entrance equipment rotates alongside older safehouse saves", t => {
  const {store, path} = box(t);
  safehouse(store);
  const old = store.read().record;
  const next = {...old, version:2, map:"night-yard", damage:[],
    crew:old.crew.map((p,i)=>({...p, x:100 + (i ? .65 : -.65), z:16.15}))};
  assert.deepEqual(store.write(next), next);
  for (const bad of [
    {...next, map:"blackout-east"}, {...next, version:1}, {...next, damage:old.damage},
    {...next, crew:old.crew}, {...next, crew:[next.crew[0],next.crew[0]]},
  ]) assert.throws(()=>store.write(bad));
  assert.deepEqual(store.read().record,next);
  writeFileSync(path, "{");
  assert.deepEqual(store.read().record,old);
});
