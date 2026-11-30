import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { packStations, RECORDER, DOCK, SWITCH, handoffHint } from "../src/chapter.js";
import { responseEntries, responseHoldOpen } from "../src/response-entry.js";
import { canStep } from "../src/route.js";
import { squadDriver } from "./squad-driver.mjs";
const dt = 1 / 30;
const command = (c, p, kind, data = {}) =>
  c.command(p, { kind, life: p.life, seq: p.seq + 1, ...data });
function checkpoint() {
  const c = new Campaign(),
    a = c.add(),
    b = c.add();
  Object.assign(a, { x: 1, z: -15.28 });
  Object.assign(b, { x: 1.52, z: -15.28 });
  a.reserve = [2, 3];
  a.hp = 74;
  b.patches = 1;
  c.stage = "extract";
  c.tick(dt);
  return { c, a, b };
}
function depart(c, a, b) {
  command(c, a, "continue");
  assert.equal(c.stage, "safehouse");
  command(c, b, "continue");
}
function controls(c, p, patch = {}) {
  command(c, p, "input", { dx: 0, dz: 0, yaw: 0, pitch: 0, ...patch });
}
test("checkpoint freezes both players and restores independent inventory after a relay wipe", () => {
  const { c, a, b } = checkpoint();
  assert.equal(c.stage, "safehouse");
  command(c, a, "shot");
  c.tick(2);
  assert.deepEqual(a.ammo, [6, 12]);
  depart(c, a, b);
  assert.equal(c.chapter, 2);
  assert.equal(c.stage, "recover");
  a.reserve[1] = 0;
  b.patches = 0;
  a.hp = b.hp = 0;
  a.respawnAt = b.respawnAt = Infinity;
  c.tick(dt);
  assert.equal(c.stage, "lost");
  const stale = a.life;
  command(c, a, "retry");
  command(c, b, "retry");
  assert.equal(c.stage, "recover");
  assert.equal(c.chapter, 2);
  assert.equal(a.hp, 74);
  assert.deepEqual(a.reserve, [2, 3]);
  assert.equal(b.patches, 1);
  assert.equal(c.enemies.length, 3);
  assert.notEqual(a.life, stale);
  assert.equal(c.cargo.carrier, null);
});
test("one case can be dropped, recovered after a carrier falls, and docked only with a live operator", async () => {
  const { c, a, b } = checkpoint();
  depart(c, a, b);
  for (const e of c.enemies) e.hp = 0;
  Object.assign(a, RECORDER);
  Object.assign(b, { x: RECORDER.x + 0.6, z: RECORDER.z });
  for (const p of [a, b]) controls(c, p, { use: true });
  c.tick(dt);
  assert.equal(c.cargo.carrier, 0);
  command(c, a, "drop");
  assert.equal(c.cargo.carrier, null);
  controls(c, a);
  controls(c, b, { use: true });
  c.tick(dt);
  assert.equal(c.cargo.carrier, 1);
  b.hp = 0;
  b.respawnAt = Infinity;
  c.tick(dt);
  assert.equal(c.cargo.carrier, null);
  Object.assign(a, { x: b.x + 0.7, z: b.z });
  for (let n = 0; n < 62; n++) {
    controls(c, a, { use: true });
    c.tick(dt);
  }
  assert.equal(b.hp, 45);
  assert.equal(c.cargo.carrier, null);
  controls(c, a);
  c.tick(dt);
  controls(c, a, { use: true });
  c.tick(dt);
  assert.equal(c.cargo.carrier, 0);
  for (const e of c.enemies) e.hp = 0;
  Object.assign(a, DOCK);
  Object.assign(b, SWITCH);
  controls(c, a);
  controls(c, b);
  c.tick(dt);
  for (let i = 0; i < 54; i++) {
    controls(c, a, { use: true });
    controls(c, b);
    c.tick(dt);
  }
  assert.equal(c.stage, "deliver");
  for (let i = 0; i < 25; i++) {
    controls(c, a, { use: true });
    controls(c, b, { use: true });
    c.tick(dt);
  }
  assert.ok(c.progress > 0);
  controls(c, b);
  c.tick(dt);
  assert.equal(c.progress, 0);
  for (let i = 0; i < 55; i++) {
    controls(c, a, { use: true });
    controls(c, b, { use: true });
    c.tick(dt);
  }
  assert.equal(c.stage, "egress");
  const {LIFT}=await import("../src/annex.js");
  Object.assign(a,{x:LIFT.x-0.52,z:LIFT.z});
  c.tick(dt);
  assert.equal(c.cargo.boarded,1);
  Object.assign(b,{x:LIFT.x+0.52,z:LIFT.z});
  c.tick(dt);
  assert.equal(c.stage,"lift");
  for(let i=0;i<80;i++) c.tick(dt);
  assert.equal(c.stage, "won");
  assert.deepEqual(
    c.report.crew.map((p) => [p.role, p.rescues]),
    [
      ["courier", 1],
      ["operator", 0],
    ],
  );
});
test("a two-chapter run traverses the factory from normal spawn with player input", (t) => {
  const c = new Campaign(),
    squad = [c.add(), c.add()],
    drive = squadDriver(true),
    seen = new Set();
  let previousCarrier = null,
    exchanged = false;
  for (let n = 0; n < 10000 && c.stage !== "won" && c.stage !== "lost"; n++) {
    seen.add(c.stage);
    if (c.cargo?.carrier != null) {
      if (previousCarrier === null) {
        previousCarrier = c.cargo.carrier;
        command(c, squad[previousCarrier], "drop");
      } else if (c.cargo.carrier !== previousCarrier) exchanged = true;
    }
    if (c.stage === "safehouse") {
      for (const p of squad) command(c, p, "continue");
    }
    for (const [i, p] of squad.entries()) {
      controls(c, p, drive(c, squad, i));
      if (!p.ammo[p.slot]) command(c, p, "reload");
    }
    c.tick(dt);
    c.snapshot();
  }
  assert.equal(
    c.stage,
    "won",
    JSON.stringify({
      stage: c.stage,
      cargo: c.cargo,
      squad: squad.map((p) => [p.x, p.z, p.hp]),
      enemies: c.enemies.filter((e) => e.hp).map((e) => [e.x, e.z]),
    }),
  );
  assert.deepEqual(
    [...seen],
    ["search", "hold", "extract", "safehouse", "recover", "deliver", "egress", "lift"],
  );
  assert.equal(exchanged, true);
  t.diagnostic("Run seconds " + c.now.toFixed(1));
});

test("carrying limits sprint, dropping restores it and a finished campaign starts fresh", () => {
  const { c, a, b } = checkpoint();
  depart(c, a, b);
  Object.assign(a, RECORDER);
  controls(c, a, { use: true, sprint: true });
  c.tick(dt);
  assert.equal(c.cargo.carrier, a.id);
  assert.equal(a.input.sprint, false);
  controls(c, a, { sprint: true });
  controls(c, b, { sprint: true });
  assert.equal(a.input.sprint, false);
  assert.equal(b.input.sprint, true);
  command(c, a, "drop");
  controls(c, a, { sprint: true });
  assert.equal(a.input.sprint, true);
  c.stage = "won";
  command(c, a, "retry");
  command(c, b, "retry");
  assert.equal(c.chapter, 1);
  assert.equal(c.stage, "search");
  assert.equal(c.cargo, null);
  assert.equal(c.checkpoint, null);
  assert.deepEqual(a.reserve, [4, 6]);
  assert.equal(b.patches, 0);
});

test("checkpoint retry retains earlier physical damage and removes damage from the failed second chapter", () => {
  const c = new Campaign(),
    a = c.add(),
    b = c.add();
  const impact = {
    origin: [0, 1, 0],
    point: [1, 2, 3],
    normal: [0, 0, 1],
    surface: "stone",
  };
  c.emit("shot", impact);
  const id = c.damageHistory[0].eid;
  Object.assign(a, { x: 1, z: -15.28 });
  Object.assign(b, { x: 1.52, z: -15.28 });
  c.stage = "extract";
  c.tick(dt);
  depart(c, a, b);
  c.emit("shot", impact);
  assert.equal(c.damageHistory.length, 2);
  const revision = c.damageRevision;
  a.hp = b.hp = 0;
  a.respawnAt = b.respawnAt = Infinity;
  c.tick(dt);
  command(c, a, "retry");
  command(c, b, "retry");
  assert.deepEqual(
    c.damageHistory.map((e) => e.eid),
    [id],
  );
  assert.ok(c.damageRevision > revision);
});

function callerEncounter() {
  const { c, a, b } = checkpoint();
  depart(c, a, b);
  const e = c.enemies.find((e) => e.call);
  for (const other of c.enemies) if (other !== e) other.hp = 0;
  Object.assign(a, RECORDER);
  Object.assign(b, { x: e.x, z: e.z + 1.14 });
  controls(c, a, { use: true });
  c.tick(dt);
  assert.equal(c.cargo.carrier, a.id);
  c.tick(dt);
  assert.equal(e.call, "winding");
  return { c, a, b, e };
}
test("the partner's confirmed shove interrupts the inhale once; a miss and stale input leave it alone", () => {
  const { c, b, e } = callerEncounter();
  controls(c, b, { yaw: Math.PI });
  command(c, b, "shove");
  assert.equal(e.call, "winding");
  for (let n = 0; n < 36; n++) c.tick(dt);
  controls(c, b, { yaw: 0 });
  c.command(b, { kind: "shove", life: b.life, seq: b.seq });
  assert.equal(e.call, "winding");
  command(c, b, "shove");
  assert.equal(e.call, "broken");
  for (let n = 0; n < 85; n++) c.tick(dt);
  assert.deepEqual(
    c.events.filter((e) => e.kind === "caller").map((e) => e.cue),
    ["inhale", "break"],
  );
  assert.equal(c.enemies.filter((e) => e.responder).length, 0);
  assert.equal(c.cargo.response, null);
  assert(!c.events.some(e => e.kind === "response"));
});
test("successful cry releases two walkers, late hit and repeated pickup cannot summon again", () => {
  const { c, a, b, e } = callerEncounter();
  for (let n = 0; n < 70; n++) c.tick(dt);
  assert.equal(e.call, "sounded");
  const start = c.snapshot();
  assert.deepEqual(start.events.filter(e => e.kind === "caller").map(e => e.cue), ["inhale","cry"]);
  const first = start.campaign.cargo.response;
  assert(first && first.phase === "waiting");
  assert.equal(c.enemies.filter(u => u.responder).length, 0);
  const door = responseEntries[first.gate];
  const events = [];
  while (c.now < first.strikeAt) {
    c.tick(dt);
    const frame = c.snapshot();
    events.push(...frame.events.filter(event => event.kind === "response"));
    if (frame.now < first.strikeAt) assert(!c.enemies.some(u => u.responder));
  }
  assert.deepEqual(events.map(v => [v.cue, v.gate, v.x, v.z]), [
    ["answer", first.gate, door.x, door.z], ["strike", first.gate, door.x, door.z],
  ]);
  const responders = c.enemies.filter((e) => e.responder);
  assert.equal(responders.length, 2);
  for (const [i, r] of responders.entries()) {
    assert.deepEqual([r.x,r.z], [door.backs[i].x,door.backs[i].z]);
    assert.equal(r.yaw, door.yaw);
    for (const p of [a, b]) assert.ok(Math.hypot(r.x - p.x, r.z - p.z) > 4);
  }
  while (c.now < first.arrival) c.tick(dt);
  assert.equal(c.cargo.response.phase, "entered");
  const entered = c.now;
  while (c.now < entered + 0.5) c.tick(dt);
  for (const [i, r] of responders.entries()) {
    const total = Math.hypot(door.backs[i].x - door.points[i].x, door.backs[i].z - door.points[i].z);
    const travelled = Math.hypot(r.x - door.backs[i].x, r.z - door.backs[i].z);
    assert(travelled > 0 && travelled < total && r.attack === 0);
  }
  controls(c, b, { yaw: 0 });
  command(c, b, "shot");
  command(c, a, "drop");
  for (let n = 0; n < 90; n++) {
    controls(c, a, { use: n > 0 });
    c.tick(dt);
  }
  assert.equal(c.cargo.carrier, a.id);
  assert.equal(c.enemies.filter((e) => e.responder).length, 2);
  assert.deepEqual(
    c.events.filter((e) => e.kind === "caller").map((e) => e.cue),
    [], // Snapshots taken above have already consumed the single inhale and cry.
  );
});

test("every response hatch leads from a recessed starting point onto continuous walkable floor", () => {
  for (const gate of responseEntries) for (const [i, from] of gate.backs.entries()) {
    const to = gate.points[i];
    for (let step = 0; step <= 20; step++) {
      const x = from.x + (to.x - from.x) * step/20;
      const z = from.z + (to.z - from.z) * step/20;
      assert(canStep(from, x, z), gate.name);
    }
  }
});

test("blocking a warned hatch moves the pair to a freshly announced entrance; the panel waits for its occupant", () => {
  const {c,a,b} = callerEncounter();
  while (!c.cargo.response) c.tick(dt);
  const first = {...c.cargo.response};
  Object.assign(a, responseEntries[first.gate].points[0]);
  while (c.now < first.strikeAt) c.tick(dt);
  const replacement = {...c.cargo.response};
  assert.notEqual(replacement.gate,first.gate);
  assert(replacement.at > c.now && replacement.arrival > replacement.strikeAt);
  assert(!c.enemies.some(u => u.responder));
  while (c.now < replacement.arrival) c.tick(dt);
  assert.equal(c.enemies.filter(u => u.responder).length,2);
  const beats = c.events.filter(event => event.kind === "response");
  assert.deepEqual(beats.map(e => [e.gate,e.cue]), [
    [first.gate,"answer"],[replacement.gate,"answer"],[replacement.gate,"strike"]
  ]);
  const gate = responseEntries[replacement.gate];
  while (c.now < replacement.arrival + 1.15) c.tick(dt);
  Object.assign(b, {x:gate.x, z:gate.z});
  for (const e of c.enemies) e.hp=0;
  while (c.now < replacement.arrival + 4.2) c.tick(dt);
  assert(c.cargo.response.closeAt > c.now);
  assert(c.cargo.response.closeAt > replacement.arrival + responseHoldOpen);
  // A downed survivor still occupies the vestibule while waiting for their partner.
  b.hp = 0;
  b.respawnAt = Infinity;
  for (let n=0;n<70;n++) c.tick(dt);
  assert(c.cargo.response.closeAt > c.now);
  assert(!c.responseFixtures.blocks(gate.x, gate.z));
  Object.assign(b, {x:21,z:-14});
  for (let n=0;n<70;n++) c.tick(dt);
  assert.equal(c.cargo.response,null);
  assert.equal(c.enemies.filter(u => u.responder).length,2);
});

test("chapter reports freeze at completion, drop on restart and exclude restored kills", () => {
  const { c, a, b } = checkpoint();
  assert.equal(c.report.chapter, 1);
  const frozen = structuredClone(c.report);
  command(c, a, "continue");
  c.tick(11);
  assert.deepEqual(c.snapshot().campaign.report, frozen);
  c.checkpoint.get(1).kills = 8;
  command(c, b, "continue");
  assert.equal(c.snapshot().campaign.report, undefined);
  b.kills++;
  a.hp = b.hp = 0;
  a.respawnAt = b.respawnAt = Infinity;
  c.tick(dt);
  assert.equal(c.report.lastStage, "recover");
  assert.deepEqual(
    c.report.crew.map((p) => p.kills),
    [0, 1],
  );
  command(c, a, "retry");
  command(c, b, "retry");
  assert.equal(b.kills, 8);
  assert.equal(c.snapshot().campaign.report, undefined);
  c.remove(b);
  assert.equal(c.snapshot().campaign.report, undefined);
});
test("case travel counts resolved motion only while carried and excludes movement after drop", () => {
  const { c, a, b } = checkpoint();
  depart(c, a, b);
  for (const e of c.enemies) e.hp = 0;
  Object.assign(a, { x: 20, z: -12 });
  Object.assign(b, { x: 24, z: -12 });
  c.stage = "deliver";
  c.cargo.carrier = a.id;
  const start = a.x;
  for (let i = 0; i < 20; i++) {
    controls(c, a, { dx: 1 });
    c.tick(dt);
  }
  const distance = a.x - start;
  assert(distance > 1 && Math.abs(distance - a.carriedMeters) < 1e-6);
  command(c, a, "drop");
  for (let i = 0; i < 4; i++) {
    controls(c, a, { dx: 1 });
    c.tick(dt);
  }
  assert(a.x > start + distance);
  assert.equal(a.carriedMeters, distance);
  assert.equal(b.carriedMeters, 0);
});

test("安全屋内停止跑动与换弹，整备时两端不再持续触发脚步", () => {
  const c = new Campaign(),
    a = c.add(),
    b = c.add();
  for (const p of [a, b])
    Object.assign(p, {
      vx: 1.7,
      vz: -1.3,
      aim: true,
      crouch: true,
      reloadAt: 4,
    });
  c.enterSafehouse([a, b]);
  c.tick(1 / 30);
  for (const p of c.snapshot().players)
    assert.deepEqual(
      [p.vx, p.vz, p.aim, p.crouch, p.reload],
      [0, 0, false, false, 0],
    );
});

test("交接托架的实体底座阻挡走动，两个岗位及面对面的操作空间可达", async () => {
  const { canStep, reachable } = await import("../src/route.js");
  const { TRANSFER_BENCH } = await import("../src/annex.js");
  assert.equal(canStep(DOCK, TRANSFER_BENCH.x, TRANSFER_BENCH.z), false);
  for (const spot of [DOCK, SWITCH]) {
    assert.equal(canStep(spot, spot.x, spot.z), true);
    assert.equal(reachable({ x: spot.x, z: spot.z + 1.35 }, spot), true);
  }
});

test("销单、错票和直接取箱改变呼号者遭遇；放下再提不会重置签票", async () => {
  const { ticketPresses } = await import("../src/dispatch.js");
  for (const option of ["quiet", "wrong", "direct"]) {
    const { c, a, b } = checkpoint();
    depart(c, a, b);
    const t = c.cargo.dispatch,
      caller = c.enemies.find((e) => e.call);
    Object.assign(a, RECORDER);
    a.z += 0.2;
    const index = (t.manifest + (option === "wrong" ? 1 : 0)) % 3;
    Object.assign(b, ticketPresses[index]);
    b.z += 0.02;
    if (option !== "direct") {
      controls(c, b, { use: true });
      c.tick(dt);
      assert(t.elapsed > 0);
      controls(c, b);
      c.tick(dt);
      assert.equal(t.elapsed, 0);
      controls(c, b, { use: true });
      for (let i = 0; i < 28; i++) {
        controls(c, b, { use: true });
        c.tick(dt);
      }
      assert.equal(t.posted, index);
      assert(b.useLatch);
      const copy = c.snapshot().campaign.cargo.dispatch;
      copy.posted = 9;
      assert.equal(t.posted, index);
    }
    controls(c, a, { use: true });
    c.tick(dt);
    assert.equal(c.cargo.carrier, a.id);
    assert.equal(caller.call, option === "quiet" ? "dormant" : "seeking");
    if (option === "quiet") {
      controls(c, a);
      c.tick(dt);
      assert.equal(caller.call, "dormant");
      Object.assign(b, { x: caller.x + 0.9, z: caller.z });
      c.tick(dt);
      assert.notEqual(caller.call, "dormant");
    }
    c.dropCargo(a);
    assert(c.cargo.ambushed);
    assert.equal(t.posted, option === "direct" ? null : index);
    c.startRelay();
    assert.equal(c.cargo.dispatch.posted, null);
  }
});

test("同时提箱和压票以提箱为准，团灭清空未完成的压杆动作", async () => {
  const { ticketPresses, pressTime } = await import("../src/dispatch.js");
  for (const wipe of [false, true]) {
    const { c, a, b } = checkpoint();
    depart(c, a, b);
    const ticket = c.cargo.dispatch;
    Object.assign(a, RECORDER);
    Object.assign(b, ticketPresses[ticket.manifest]);
    for (let i = 0; i < Math.floor(pressTime / dt); i++) {
      controls(c, b, { use: true });
      c.tick(dt);
    }
    assert.equal(ticket.seat, b.id);
    if (wipe) {
      a.hp = b.hp = 0;
      a.respawnAt = b.respawnAt = Infinity;
    } else controls(c, a, { use: true });
    c.tick(dt);
    assert.equal(c.stage, wipe ? "lost" : "deliver");
    assert.equal(ticket.posted, null);
    assert.equal(ticket.elapsed, 0);
    assert.equal(ticket.seat, null);
  }
});

test("正式销单不能安抚已经惊动的呼号者，货架与收货库西墙仍有碰撞", async () => {
  const { RECORDS_RACK } = await import("../src/annex.js");
  const { canStep } = await import("../src/route.js");
  const { pressAt, ticketPresses } = await import("../src/dispatch.js");
  assert.equal(canStep(RECORDER, RECORDS_RACK.x, RECORDS_RACK.z), false);
  for (const press of ticketPresses) {
    assert.equal(pressAt({ x: press.x - 1.12, z: press.z }), -1);
    assert.equal(canStep(press, press.x, press.z), true);
  }
  const { c, a, b } = checkpoint();
  depart(c, a, b);
  const caller = c.enemies.find((e) => e.call);
  c.disturbCaller(caller);
  const ticket = c.cargo.dispatch;
  Object.assign(b, ticketPresses[ticket.manifest]);
  for (let i = 0; i < 28; i++) {
    controls(c, b, { use: true });
    c.tick(dt);
  }
  assert.equal(ticket.posted, ticket.manifest);
  Object.assign(a, RECORDER);
  controls(c, a, { use: true });
  c.tick(dt);
  assert.equal(c.cargo.carrier, a.id);
  assert.notEqual(caller.call, "dormant");
});


test("handoff directions distinguish the other station, a distant partner and the edge of the handle", () => {
  const courier = { ...DOCK, id: 0 };
  const operator = { ...SWITCH, id: 1 };
  const cargo = { carrier: 0, docking: true, operating: false };
  assert.match(handoffHint(cargo, { ...SWITCH, id: 0 }, operator, 0, false), /这里是接收台/);
  assert.match(handoffHint(cargo, { ...DOCK, id: 1 }, courier, 0, false), /这里是交接位/);
  assert.match(handoffHint(cargo, courier, operator, 0, false), /等搭档压下手柄/);
  const justOutside = { ...operator, x: SWITCH.x + 0.97 };
  assert.match(handoffHint(cargo, courier, justOutside, 0, false), /等搭档到接收台/);
  assert.equal(handoffHint(cargo, justOutside, courier, 0, false), "");
  const swapped = { carrier: 1, docking: false, operating: true };
  assert.match(handoffHint(swapped, operator, courier, 0, false), /这里是接收台/);
});

test("holding use from pickup seats the case, but dropping it still requires releasing use to reclaim", () => {
  const { c, a, b } = checkpoint();
  depart(c, a, b);
  for (const enemy of c.enemies) enemy.hp = 0;
  Object.assign(a, RECORDER);
  Object.assign(b, SWITCH);
  for (const player of [a,b]) controls(c, player, { use: true });
  c.tick(dt);
  assert.equal(c.cargo.carrier, a.id);
  command(c, a, "drop");
  controls(c, a, { use: true });
  c.tick(dt);
  assert.equal(c.cargo.carrier, null);
  controls(c, a);
  c.tick(dt);
  controls(c, a, { use: true });
  c.tick(dt);
  assert.equal(c.cargo.carrier, a.id);
  Object.assign(a, DOCK);
  for (let i = 0; i < 53; i++) {
    for (const player of [a,b]) controls(c, player, { use: true });
    c.tick(dt);
  }
  assert.equal(c.stage, "egress");
});

test("回应后票号随席位保留，呼叫过期、改发求救和复活不会丢单", async () => {
  const { assignedPress, ticketPresses } = await import("../src/dispatch.js");
  const { taskMarker } = await import("../src/wayfinding.js");
  const { c, a, b } = checkpoint();
  depart(c,a,b);
  Object.assign(a, RECORDER);
  const radio = (p,kind,extra={}) => command(c,p,kind,{epoch:c.epoch,...extra});
  radio(a,"radio");
  const id = c.activeCalls()[0].id, ticket = c.cargo.dispatch;
  radio(b,"radio-ack",{callId:id+1});
  assert.equal(ticket.operator,null);
  radio(b,"radio-ack",{callId:id});
  assert.equal(ticket.operator,b.id);
  c.now += 19;
  assert.deepEqual(c.activeCalls(),[]);
  let snapshot=c.snapshot().campaign;
  assert.equal(assignedPress(snapshot,b.id),ticketPresses[ticket.manifest]);
  assert.equal(taskMarker(snapshot,a).label,"ROVER 记录箱");
  a.hp=0; c.broadcastCall(a,"rescue",true);
  assert.equal(c.activeCalls()[0].type,"rescue");
  a.hp=45; a.life++;
  snapshot=c.snapshot().campaign;
  assert.equal(taskMarker(snapshot,b).label,ticketPresses[ticket.manifest].code+" 号销单台");
  c.startRelay();
  assert.equal(c.cargo.dispatch.operator,null);
});

test("直接提箱、正确与错误销单都结束已接任务，放下箱子不会复开销单", async () => {
  const { assignedPress,ticketPresses } = await import("../src/dispatch.js");
  for(const branch of ["direct","quiet","wrong"]) {
    const {c,a,b}=checkpoint();depart(c,a,b);
    Object.assign(a,RECORDER);
    command(c,a,"radio",{epoch:c.epoch});
    command(c,b,"radio-ack",{epoch:c.epoch,callId:c.activeCalls()[0].id});
    const t=c.cargo.dispatch;assert.equal(t.operator,b.id);
    if(branch!=="direct"){
      const index=branch==="quiet"?t.manifest:(t.manifest+1)%3;
      Object.assign(b,ticketPresses[index]);controls(c,b,{use:true});
      for(let i=0;i<30;i++) { controls(c,b,{use:true}); c.tick(dt); }
      assert.equal(t.posted,index);
      assert.equal(t.operator,null);
    }
    controls(c,a,{use:true});c.tick(dt);assert.equal(c.cargo.carrier,a.id);
    c.dropCargo(a);
    assert.equal(t.operator,null);assert.equal(assignedPress(c,b.id),null);
  }
});

test("交叉报号时只有首位接单者获得任务，重报不会留下矛盾的回执", () => {
  const {c,a,b}=checkpoint();depart(c,a,b);
  Object.assign(a,RECORDER,{z:RECORDER.z+0.55});
  Object.assign(b,RECORDER,{z:RECORDER.z-0.55});
  const radio=(p,kind,extra={})=>command(c,p,kind,{epoch:c.epoch,...extra});
  radio(a,"radio");radio(b,"radio");
  const offers=c.activeCalls();
  assert.equal(offers.length,2);
  radio(b,"radio-ack",{callId:offers.find(x=>x.sender===a.id).id});
  radio(a,"radio-ack",{callId:offers.find(x=>x.sender===b.id).id});
  assert.equal(c.cargo.dispatch.operator,b.id);
  assert.deepEqual(c.activeCalls().map(x=>[x.sender,x.ack]),[[a.id,true]]);
  c.now+=20;radio(a,"radio");
  assert.deepEqual(c.activeCalls().map(x=>[x.type,x.ack]),[["ticket",true]]);
});

test("接单人压错票时可看见进度，搭档操作不会提示本人松手", async () => {
  const {newDispatch,pressHint}=await import("../src/dispatch.js");
  const t=newDispatch(1);t.operator=1;
  assert(pressHint(t,0,1).includes("02 号台"));
  assert(!pressHint(t,0,0).includes("错票"));
  Object.assign(t,{seat:1,press:0,elapsed:0.425});
  assert.match(pressHint(t,0,1),/50%.*松开 E 取消/);
  t.seat=0;assert.match(pressHint(t,0,1),/^搭档正在压错票 50%$/);
});

test("recovering a dropped case by the supply cart takes priority over opening the cart", () => {
  const { c, a, b } = checkpoint();
  depart(c, a, b);
  for (const e of c.enemies) e.hp = 0;
  Object.assign(a, RECORDER);
  controls(c, a, {use:true});
  c.tick(dt);
  Object.assign(a, {...packStations[1],yaw:0});
  c.dropCargo(a);
  Object.assign(b, {...packStations[1],collected:false});
  controls(c, b, {use:true});
  c.tick(dt);
  assert.equal(c.cargo.carrier,b.id);
  assert.equal(b.looting,0);
  assert.equal(b.collected,false);
});
test("结算撤票仅撤自己的当前选择，双方重新确认后从正确章节开始", () => {
  for (const [chapter,outcome] of [[1,"lost"],[2,"lost"],[2,"won"]]) {
    const {c,a,b}=checkpoint();
    if(chapter===2) depart(c,a,b);
    c.finishChapter(outcome);
    const epoch=c.epoch, report=structuredClone(c.report);
    command(c,a,"retry",{epoch});
    command(c,b,"cancel-ready",{epoch});
    command(c,a,"cancel-ready",{epoch:epoch-1});
    assert.deepEqual([...c.votes],[a.id]);
    command(c,a,"cancel-ready",{epoch});
    assert.deepEqual([...c.votes],[]);
    command(c,b,"retry",{epoch});
    assert.deepEqual([...c.votes],[b.id]);
    assert.equal(c.stage,outcome);
    assert.deepEqual(c.report,report);
    command(c,a,"retry",{epoch});
    assert.equal(c.epoch,epoch+1);
    assert.equal(c.stage,chapter===2 && outcome==="lost"?"recover":"search");
    assert.equal(c.report,null);
    assert.equal(c.votes.size,0);
    command(c,b,"retry",{epoch});
    assert.equal(c.votes.size,0);
  }
});
