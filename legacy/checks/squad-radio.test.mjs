import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { Arena } from "../tools/arena.mjs";
import { DEPOT, SWITCH, DOCK, GENERATOR } from "../src/chapter.js";
import { responseEntries } from "../src/response-entry.js";
import { callTarget, callText, canReportResponse } from "../src/squad-radio.js";
import { mapGuide } from "../src/wayfinding.js";
function squad() {
  const game = new Campaign(),
    a = game.add(),
    b = game.add();
  const send = (p, kind = "radio", args = {}) =>
    game.command(p, {
      kind,
      seq: p.seq + 1,
      life: p.life,
      epoch: game.epoch,
      ...args,
    });
  const calls = () => game.snapshot().campaign.calls;
  return { game, a, b, send, calls };
}
test("集合坐标取自房主；可跨房寻路、确认、限频、过期", () => {
  const { game, a, b, send, calls } = squad();
  Object.assign(a, { x: 3.6, z: -4 });
  send(a, "radio", { x: 100, z: -100, type: "rescue" });
  const [call] = calls();
  assert.equal(call.type, "meet");
  assert.deepEqual([call.x, call.z], [a.x, a.z]);
  assert.equal(
    mapGuide(b, a, GENERATOR, "auto", callTarget(call)).next.room,
    "值班室",
  );
  send(a);
  assert.equal(calls()[0].id, call.id);
  send(b, "radio-ack", { callId: call.id + 1 });
  assert.equal(calls()[0].ack, false);
  send(b, "radio-ack", { callId: call.id });
  assert(calls()[0].ack);
  game.now += 2.1;
  send(a);
  assert.notEqual(calls()[0].id, call.id);
  assert(!calls()[0].ack);
  game.now += 18;
  assert.deepEqual(calls(), []);
});
test("倒地可呼救、不能代救；救起或换局清掉旧呼叫", () => {
  const { game, a, b, send, calls } = squad();
  send(a);
  a.hp = 0;
  send(a);
  assert.equal(calls()[0].type, "rescue");
  send(b, "radio-ack", { callId: calls()[0].id });
  assert.equal(a.hp, 0);
  assert.equal(a.aid, 0);
  a.hp = 45;
  a.life++;
  assert.deepEqual(calls(), []);
  game.now += 3;
  send(a);
  game.begin();
  assert.deepEqual(calls(), []);
  send(a, "radio", { epoch: game.epoch - 1 });
  assert.deepEqual(calls(), []);
});
test("交接双方收到各自岗位，回执不会完成交接，放箱或离岗取消", () => {
  const { game, a, b, send, calls } = squad();
  game.stage = "deliver";
  game.cargo = { carrier: a.id };
  Object.assign(a, DOCK);
  Object.assign(b, SWITCH);
  send(a);
  send(b);
  const [dock, station] = calls();
  assert.equal(dock.type, "dock");
  assert.equal(station.type, "switch");
  assert.deepEqual(callTarget(dock), { ...SWITCH, label: "接收台" });
  assert.deepEqual(callTarget(station), { ...DOCK, label: "记录箱交接位" });
  send(b, "radio-ack", { callId: dock.id });
  assert.equal(game.progress, 0);
  assert.equal(game.stage, "deliver");
  b.x += 2;
  assert.deepEqual(
    calls().map((c) => c.type),
    ["dock"],
  );
  game.dropCargo(a);
  assert.deepEqual(calls(), []);
});
test("补给随接收方领取失效，重复命令、主动离房与 PvP 均隔离", () => {
  const { game, a, b, send, calls } = squad();
  Object.assign(a, DEPOT);
  send(a, "radio", { seq: a.seq });
  assert.equal(calls().length, 0);
  send(a);
  assert.equal(calls()[0].type, "supply");
  b.collected = true;
  assert.deepEqual(calls(), []);
  send(a);
  assert.deepEqual(calls(), []);
  game.now += 3;
  send(a);
  game.remove(a);
  assert.deepEqual(calls(), []);
  const duel = new Arena(),
    p = duel.add();
  duel.add();
  duel.command(p, { kind: "radio", seq: p.seq + 1, life: p.life });
  assert.equal(
    duel.snapshot().events.some((e) => e.kind === "radio"),
    false,
  );
});

test("楼梯上段不能虚报安全屋，进入真实撤离区后指向可会合位置", () => {
  const { game, a, send, calls } = squad();
  game.stage = "extract";
  Object.assign(a, { x: 0.32, z: -16.1 });
  send(a);
  assert.equal(calls()[0].type, "meet");
  game.now += 3;
  Object.assign(a, { x: 0.12, z: -15.3 });
  send(a);
  assert.equal(calls()[0].type, "exit");
  const target = callTarget(calls()[0]);
  assert.equal(target.label, "二层安全屋");
  a.z = -16.1;
  assert.deepEqual(calls(), []);
});

test("可操作发电机的外侧位置可以呼叫，恢复供电后请求失效", () => {
  const { game, a, send, calls } = squad();
  Object.assign(a, { x: 22.45, z: -6.35 });
  send(a);
  assert.equal(calls()[0].type, "power");
  game.stage = "hold";
  assert.deepEqual(calls(), []);
});

test("a heard breach is reported at the committed gate and acknowledged by the partner", () => {
  const { game, a, b, send, calls } = squad();
  game.stage = "hold";
  game.waveCue = { gate: 1, wave: 0, at: 4, arrival: 6.3 };
  Object.assign(a, { x: 23.8, z: -4.2 });
  game.now = 4.1;
  send(a);
  assert.equal(calls()[0].type, "meet");
  game.now = 4.22;
  send(a, "radio", { gate: 2 });
  const call = calls()[0];
  assert.equal(call.type, "breach");
  send(a);
  assert.equal(calls()[0].id, call.id);
  assert.deepEqual(callTarget(call), { x: 26, z: 0.5, label: "发电机房门帘" });
  send(b, "radio-ack", { callId: call.id });
  assert.ok(calls()[0].ack);
  game.waveCue = { gate: 2, wave: 1, at: 7, arrival: 9.3 };
  assert.deepEqual(calls(), []);
});

function stageStrike(game, player, enemy) {
  Object.assign(player, { hp: 1 });
  Object.assign(enemy, {
    x: player.x,
    z: player.z - 0.6,
    hp: 40,
    stun: 0,
    attack: 0.3,
    victimId: player.id,
    alert: true,
    sleeping: false,
  });
}

test("真实倒地替换旧报点并只报警一次，重复提醒保留回执直到救起", () => {
  const { game, a, b, send } = squad();
  game.enemies = game.enemies.slice(0, 1);
  send(a);
  const initial = game.snapshot().campaign.calls[0];
  stageStrike(game, a, game.enemies[0]);
  game.tick(1 / 30);
  const frame = game.snapshot(),
    [sos] = frame.campaign.calls;
  assert.equal(a.hp, 0);
  assert(sos.automatic && sos.type === "rescue" && sos.id !== initial.id);
  assert.equal(
    frame.events.filter((e) => e.automatic && e.callId === sos.id).length,
    1,
  );
  game.enemies = [];
  send(a);
  assert.equal(game.snapshot().events.length, 0);
  send(b, "radio-ack", { callId: sos.id });
  game.snapshot();
  for (let i = 0; i < 600; i++) game.tick(1 / 30);
  a.z -= 0.6;
  const persistent = game.snapshot();
  assert.equal(persistent.events.length, 0);
  assert.deepEqual(persistent.campaign.calls, [{ ...sos, z: a.z, ack: true }]);
  send(a);
  const repeat = game.snapshot();
  assert.deepEqual(repeat.campaign.calls, persistent.campaign.calls);
  assert.equal(repeat.events.length, 1);
  assert.equal(repeat.events[0].callId, sos.id);
  assert(!repeat.events[0].automatic);
  Object.assign(b, { x: a.x + 0.57, z: a.z });
  for (let i = 0; i < 65; i++) {
    send(b, "input", { dx: 0, dz: 0, use: true, yaw: 0, pitch: 0 });
    game.tick(1 / 30);
  }
  assert.equal(a.hp, 45);
  assert.deepEqual(game.snapshot().campaign.calls, []);
  game.populate([[a.x, a.z - 0.6]]);
  stageStrike(game, a, game.enemies[0]);
  game.tick(1 / 30);
  const next = game.snapshot().campaign.calls[0];
  assert(next.automatic && next.id !== sos.id && !next.ack);
});
test("同一帧两位队员倒地不发出无人可回应的警报", () => {
  const { game, a, b } = squad();
  game.enemies = game.enemies.slice(0, 2);
  stageStrike(game, a, game.enemies[0]);
  stageStrike(game, b, game.enemies[1]);
  game.tick(1 / 30);
  const result = game.snapshot();
  assert.equal(result.campaign.stage, "lost");
  assert.deepEqual(result.campaign.calls, []);
  assert(!result.events.some((e) => e.automatic));
});

test("检修门的等待期、隔墙和远端均不能报位；各门响起后可从近处辨认", () => {
  for (const [gate, door] of responseEntries.entries()) {
    const cue = { gate, at: 4, strikeAt: 5.05, arrival: 5.77, phase: "waiting" };
    const witness = { hp: 100, x: door.x + 5 * Math.sin(door.yaw), z: door.z + 5 * Math.cos(door.yaw) };
    assert.equal(canReportResponse("deliver", cue, 4.05, witness), false);
    cue.phase = "answer";
    assert.equal(canReportResponse("deliver", cue, 3.99, witness), false);
    assert.equal(canReportResponse("deliver", cue, 4.05, witness), true);
    assert.equal(canReportResponse("deliver", cue, 4.05, { ...witness, hp: 0 }), false);
    assert.equal(canReportResponse("deliver", cue, 4.05, { hp: 100, x: 0, z: 2 }), false);
    assert.equal(canReportResponse("safehouse", cue, 4.05, witness), false);
    cue.phase = "entered";
    assert.equal(canReportResponse("egress", cue, 6, witness), true);
    assert.equal(canReportResponse("egress", cue, 7.5, witness), false);
  }
  const cue = { gate: 0, at: 4, arrival: 5.77, phase: "answer" };
  assert.equal(canReportResponse("deliver", cue, 4.05, { hp: 100, x: 15, z: 1.2 }), false);
});

test("第二章报位覆盖普通呼叫，按真实门位寻路，重复报位保留回执，改道清除旧回执", () => {
  const { game, a, b, send, calls } = squad();
  game.stage = "deliver";
  game.now = 4;
  const cue = { gate: 0, at: 4, strikeAt: 5.05, arrival: 5.77, phase: "waiting" };
  game.cargo = { carrier: null, response: cue };
  Object.assign(a, { x: 21.8, z: 1.2 });
  Object.assign(b, { x: 32.2, z: -12 });
  send(a, "radio", { type: "response", gate: 3 });
  const [first] = calls();
  assert.equal(first.type, "meet");
  assert.equal(first.gate, undefined);
  cue.phase = "answer";
  game.now += 0.05;
  send(b, "radio", { type: "response", gate: 0 });
  assert.equal(calls().find(call => call.sender === b.id).type, "meet");
  send(a, "radio", { gate: 3, cueAt: 0 });
  const own = () => calls().find(call => call.sender === a.id);
  const report = own();
  assert.equal(report.type, "response");
  assert.equal(report.cueAt, cue.at);
  assert.equal(report.gate, cue.gate);
  assert.equal(callText(report.type, report.gate), "维修车间检修门，感染者从这里来");
  const door = responseEntries[cue.gate];
  assert.deepEqual(callTarget(report), { x: door.x, z: door.z, label: "维修车间检修门" });
  assert.ok(mapGuide(b, a, GENERATOR, "auto", callTarget(report)).next);
  send(b, "radio-ack", { callId: report.id });
  game.now += 2.1;
  cue.phase = "entered";
  send(a);
  assert.deepEqual(own(), { ...report, ack: true });
  game.cargo.response = { ...cue, gate: 1, at: 6.3, strikeAt: 7.35, arrival: 8.07, phase: "waiting" };
  assert.equal(own(), undefined);
  Object.assign(a, { x: 30, z: 2.5 });
  send(a);
  assert.equal(own().type, "meet");
  game.now = 6.35;
  game.cargo.response.phase = "answer";
  send(a);
  const reroute = own();
  assert.equal(reroute.gate, 1);
  assert.notEqual(reroute.id, report.id);
  send(b, "radio-ack", { callId: report.id });
  assert.equal(own().ack, false);
  game.cargo.response = null;
  assert.equal(own(), undefined);
});

test("检修门报位随终局或离房作废", () => {
  for (const leave of [false, true]) {
    const { game, a, b, send, calls } = squad();
    game.stage = "egress";
    game.now = 8.2;
    game.cargo = { carrier: null, response: { gate: 3, phase: "strike", at: 7, strikeAt: 8.05, arrival: 8.77 } };
    Object.assign(a, { x: 12.2, z: -15 });
    send(a);
    assert.equal(calls()[0].type, "response");
    if (leave) game.remove(b);
    else game.stage = "safehouse";
    assert.deepEqual(calls(), []);
  }
});

test("two witnesses share one shutter report and one acknowledgement", () => {
  const { game, a, b, send, calls } = squad();
  game.stage = "deliver";
  game.now = 4.1;
  game.cargo = { carrier: b.id, response: { gate: 0, at: 4, arrival: 5.77, phase: "answer" } };
  Object.assign(a, {x: 21.1, z: 1.2});
  Object.assign(b, {x: 21.8, z: 1.2});
  send(a);
  send(b);
  const [call] = calls();
  assert.equal(call.type, "response");
  assert.equal(call.sender, a.id);
  assert.equal(calls().length, 1);
  send(b, "radio-ack", {callId: call.id});
  send(b);
  assert.deepEqual(calls(), [{...call, ack: true}]);
});
