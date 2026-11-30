import test from "node:test";
import assert from "node:assert/strict";
import {railPhonePrompt, railPhoneRole} from "../src/yard-line-prompt.js";
import {taskMarker} from "../src/wayfinding.js";
import {englishHud} from "../src/hud-english.js";
import {YARD_PHONES, YARD_ENTRY, YARD_MUSTER} from "../src/yard.js";

const idle = {crank:null, line:null, progress:0, clearedAt:null};
const player = (id, station) => ({...(station ? YARD_PHONES[station].access : YARD_ENTRY), id});
const marker = (call, p) => taskMarker({stage:"yard", yardLine:call}, p);
test("two seats receive separate route markers before they arrive", () => {
  assert.equal(marker(idle, player(0)).label, "手摇电源");
  assert.equal(marker(idle, player(1)).label, "线路话机");
});
test("an occupied generator directs the other seat to the line", () => {
  const call = {...idle, crank:1};
  assert.equal(marker(call, player(0,"crank")).x, YARD_PHONES.line.x);
  assert.match(englishHud(railPhonePrompt(call,player(1,"crank"))), /Keep cranking/);
  assert.match(englishHud(railPhonePrompt(call,player(0,"crank"))), /right gatepost/);
});
test("both operators can swap seats and see the same connection progress", () => {
  const call = {...idle, crank:1, line:0, progress:.43};
  for (const [id,side] of [[1,"crank"],[0,"line"]]) {
    assert.equal(railPhoneRole(call,id),side);
    assert.match(englishHud(railPhonePrompt(call,player(id,side))), /Calling for pickup\s+43%/);
  }
  assert.equal(railPhoneRole({...call, line:null},0),null);
});
test("confirmed line releases hands and directs both seats to the gate", () => {
  const call = {crank:1,line:0,progress:1,clearedAt:0};
  for (const id of [0,1]) {
    assert.equal(railPhoneRole(call,id),null);
    assert.equal(marker(call,player(id)).z,YARD_MUSTER.z);
    assert.equal(marker(undefined,player(id)).x,YARD_MUSTER.x);
  }
});
