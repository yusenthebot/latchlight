import assert from "node:assert/strict";
import test from "node:test";
import { Campaign } from "../tools/campaign.mjs";
import { ROLLER } from "../src/transfer-gallery.js";
import { atRollerEnd, caseHandPose, rackRollProgress, rackTravelSeconds, rollerCasePose } from "../src/case-roller.js";
import { RECORDER, DOCK, SWITCH } from "../src/chapter.js";
import { droppedCase } from "../src/case-drop.js";

const dt = 1/30;
function command(game, player, kind, payload = {}) {
  game.command(player, {kind, seq: player.seq + 1, life: player.life, ...payload});
}
function input(game, player, use) {
  command(game, player, "input", {dx: 0, dz: 0, yaw: 0, pitch: 0, use});
}
function campaign() {
  const game = new Campaign(), sender = game.add(), receiver = game.add();
  Object.assign(sender, {x: 1, z: -15.28});
  Object.assign(receiver, {x: 1.52, z: -15.28});
  game.stage = "extract";
  game.tick(dt);
  command(game, sender, "continue");
  command(game, receiver, "continue");
  game.enemies = [];
  Object.assign(sender, RECORDER);
  input(game, sender, true);
  game.tick(dt);
  assert.equal(game.cargo.carrier, sender.id);
  Object.assign(sender, ROLLER.loadAccess);
  game.tick(dt);
  assert.equal(game.cargo.carrier, sender.id, "the key held since Stores must not start the optional belt");
  input(game, sender, false);
  game.tick(dt);
  input(game, sender, true);
  game.tick(dt);
  assert.equal(game.cargo.carrier, null);
  return {game, sender, receiver};
}

test("the case is placed from the real hand, accelerates, coasts and comes to rest on the rollers", () => {
  const from = caseHandPose({...ROLLER.loadAccess, yaw: 1.7, crouch: true});
  const roller = {at: 12, ready: false, from};
  assert.deepEqual(rollerCasePose(roller, 11), from);
  assert.equal(rackRollProgress(roller, 12.2), 0);
  for (let n = 0; n < 180; n++) {
    const t = 12 + n/30;
    assert.ok(rackRollProgress(roller,t) <= rackRollProgress(roller,t+dt));
  }
  assert.equal(rackRollProgress(roller, 18), 1);
  assert.deepEqual(rollerCasePose(roller, 28), {...ROLLER.unload, y: ROLLER.top, yaw: 0});
  assert.equal(atRollerEnd({x: ROLLER.unload.x, z: -20.8}, false), false);
});

test("two players can send the only case, meet it at the outlet and complete the real handoff", () => {
  const {game, sender, receiver} = campaign();
  const run = game.cargo.roller;
  assert.equal(run.ready, false);
  assert.equal(droppedCase(game), false);
  const log = game.snapshot().events.filter(e => e.kind === "case-roller");
  Object.assign(receiver, ROLLER.unloadAccess);
  input(game, receiver, true);
  for (let n = 0; n < 180 && game.now + dt < run.at + rackTravelSeconds; n++) {
    input(game, receiver, true);
    game.tick(dt);
    assert.equal(game.cargo.carrier, null);
    assert.equal(droppedCase(game), false);
  }
  const inTransit = game.snapshot().campaign.cargo;
  assert.equal(inTransit.roller.at, run.at);
  assert.equal(inTransit.roller.ready, false);
  assert.notEqual(inTransit.roller, run);
  assert.notEqual(inTransit.roller.from, run.from);
  game.tick(dt);
  assert.equal(game.cargo.carrier, receiver.id);
  assert.equal(game.cargo.roller, null);
  log.push(...game.snapshot().events.filter(e => e.kind === "case-roller"));
  assert.deepEqual(log.map(e => e.cue), ["load", "arrive", "take"]);
  assert.ok(log.every(e => e.at === run.at));
  assert.equal(game.stage, "deliver");
  Object.assign(receiver, DOCK);
  Object.assign(sender, SWITCH);
  input(game, sender, false);
  game.tick(dt);
  input(game, sender, true);
  for (let i = 0; i < 50; i++) {
    input(game, sender, true);
    input(game, receiver, true);
    game.tick(dt);
  }
  assert.equal(game.stage, "egress");
  assert.equal(game.cargo.finalCourier, receiver.id);
});

test("a downed sender and a remote receiver leave the single case waiting at the outlet", () => {
  const {game, sender, receiver} = campaign();
  sender.hp = 0;
  sender.respawnAt = Infinity;
  Object.assign(receiver, {x: ROLLER.unload.x, z: -20.7});
  input(game, receiver, true);
  for (let n = 0; n < 210; n++) game.tick(dt);
  assert.equal(game.cargo.carrier, null);
  assert.equal(game.cargo.roller.ready, true);
  assert.equal(game.cargo.x, ROLLER.unload.x);
  assert.equal(game.cargo.z, ROLLER.unload.z);
  assert.equal(game.snapshot().events.filter(e => e.kind === "case-roller" && e.cue === "arrive").length, 1);
  Object.assign(receiver, ROLLER.unloadAccess);
  input(game, receiver, true);
  game.tick(dt);
  assert.equal(game.cargo.carrier, receiver.id);
  command(game, receiver, "drop");
  assert.equal(droppedCase(game), true);
  assert.equal(game.cargo.roller, null);
});

test("losing the crew stops an in-flight case, and both retries restore the Stores pickup", () => {
  const {game, sender, receiver} = campaign();
  for (let n = 0; n < 60; n++) game.tick(dt);
  for (const p of [sender, receiver]) {
    p.hp = 0;
    p.respawnAt = Infinity;
  }
  game.tick(dt);
  assert.equal(game.stage, "lost");
  const roller = game.snapshot().campaign.cargo.roller;
  const stopped = rollerCasePose(roller, game.now);
  const stoppedPhase = rackRollProgress(roller, game.now);
  game.tick(8);
  assert.equal(rackRollProgress(roller, game.now), stoppedPhase);
  assert.deepEqual(rollerCasePose(roller, game.now), stopped);
  assert.equal(game.cargo.x, stopped.x);
  for (const p of [sender, receiver]) command(game, p, "retry");
  assert.equal(game.stage, "recover");
  assert.equal(game.cargo.roller, null);
  assert.equal(game.cargo.x, RECORDER.x);
  assert.equal(game.cargo.z, RECORDER.z);
  assert.equal(game.cargo.carrier, null);
});
