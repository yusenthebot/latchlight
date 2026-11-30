import test from "node:test";
import assert from "node:assert/strict";
import {Campaign} from "../tools/campaign.mjs";
import {audibleImpacts, curtainSwing, warningSeconds} from "../src/reinforcements.js";

const dt = 1 / 30;
function warnedDoor() {
  const game = new Campaign();
  const crew = [game.add(), game.add()];
  for (const enemy of game.enemies) enemy.stun = 90;
  game.stage = "hold";
  game.tick(dt);
  const cue = game.waveCue;
  return {game, crew, cue};
}
function swipe(game, player, attacker = game.enemies[0]) {
  player.hp = 1;
  Object.assign(attacker,{x:player.x,z:player.z-0.85,yaw:0,alert:true,
    stun:0, cool:40, attack:0.30, victimId:player.id});
}
function advanceTo(game, at) {
  while (game.now + dt <= at) game.tick(dt);
}

test("a late swipe holds the announced door once, even when nobody helps", () => {
  const {game,crew,cue} = warnedDoor();
  const due = cue.arrival;
  advanceTo(game,due-dt/2);
  game.broadcastCall(crew[0],"breach");
  const report = game.radio.get(crew[0].id);
  game.command(crew[1],{kind:"radio-ack",epoch:game.epoch,seq:crew[1].seq+1,life:crew[1].life,callId:report.id});
  swipe(game,crew[1]);
  game.tick(dt);
  assert.equal(crew[1].hp,0);
  assert.equal(game.nextWave,0);
  assert.equal(cue.at + warningSeconds, due);
  assert(Math.abs(cue.arrival - crew[1].downAt - 4.2) < 1e-6);
  const updated = {...cue};
  advanceTo(game,cue.arrival - 0.02);
  assert.equal(game.nextWave,0);
  game.tick(dt);
  if (game.now < cue.arrival) game.tick(dt);
  assert.equal(game.nextWave,1);
  assert.equal(game.usedGates[0],cue.gate);
  assert(game.activeCalls().some(call=>call.id===report.id && call.ack && call.until===cue.arrival+3.2));
  assert.deepEqual(cue,updated);
});

test("repeated casualties at the same announced door cannot extend its deadline", () => {
  const {game, crew, cue} = warnedDoor();
  swipe(game,crew[1]);
  game.tick(dt);
  const deadline = cue.arrival;
  for (let i=0;i<64;i++) {
    const p=crew[0];
    game.command(p,{kind:"input",seq:p.seq+1,life:p.life,yaw:0,pitch:0,dx:0,dz:0,use:true});
    game.tick(dt);
  }
  assert.equal(crew[1].hp,45);
  swipe(game,crew[1]);
  game.tick(dt);
  assert.equal(crew[1].hp,0);
  assert.equal(cue.arrival,deadline);
  swipe(game,crew[0],game.enemies[1]);
  game.tick(dt);
  assert.equal(game.stage,"lost");
});

test("a casualty from before the warning leaves the announced countdown intact", () => {
  const game = new Campaign();
  game.add();
  const casualty = game.add();
  casualty.hp = 0;
  casualty.downAt = 0;
  for (const e of game.enemies) e.stun = 90;
  game.stage = "hold";
  game.tick(dt);
  const cue = game.waveCue;
  advanceTo(game,cue.arrival+dt);
  assert.equal(game.nextWave,1);
  assert.equal(cue.reboundAt,undefined);
});

test("both the extra door impact and curtain swing resolve on room time", () => {
  const cue={at:15,reboundAt:20};
  assert.deepEqual(audibleImpacts(cue,19.91,20.07),[3]);
  assert.deepEqual(audibleImpacts(cue,20.07,20.11),[]);
  assert.deepEqual(audibleImpacts(cue,null,20.07),[]);
  assert.deepEqual(audibleImpacts(cue,19,20.4),[]);
  assert.equal(curtainSwing(5,-0.01),0);
  assert(curtainSwing(5.1,0.1)>0.4);
  assert.equal(curtainSwing(9,4),0);
});
