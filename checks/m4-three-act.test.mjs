import assert from "node:assert/strict";
import test from "node:test";
import { createSoloActs, RADIO_TUNE_SECONDS, RADIO_TX_SECONDS } from "../src/solo-director-acts.js";

function fixture() {
  const events = [];
  const director = createSoloActs({
    prepareScare: () => events.push("cctv-approach"),
    scare: () => events.push("cctv-static", "cart-impulse"),
    stairEncounter: () => events.push("stair-encounter"),
    pursue: actors => events.push(actors.map(actor => actor.id)),
    radioCue: cue => events.push(cue),
    archive: () => events.push("archive"),
  });
  return { director, events };
}

test("breaker starts Act 2, cues the CCTV pass and cart once, and stairs cue the staff encounter", () => {
  const { director, events } = fixture();
  assert.equal(director.act, 1);
  assert.equal(director.beginTune(), false);
  director.advanceEncounter(10, false, false);
  assert.deepEqual(events, []);
  director.powerOn();
  assert.equal(director.act, 2);
  director.advanceEncounter(.70, true, false);
  assert.deepEqual(events, ["cctv-approach"]);
  director.advanceEncounter(.06, true, false);
  assert.deepEqual(events, ["cctv-approach", "cctv-static", "cart-impulse"]);
  director.advanceEncounter(2, true, true);
  director.advanceEncounter(2, true, true);
  assert.equal(events.filter(cue => cue === "stair-encounter").length, 1);
  assert.equal(events.filter(cue => cue === "cart-impulse").length, 1);
  assert.equal(director.beginTune(), true);
  assert.equal(director.act, 3);
});

test("tuner waits for contact, cancels partial holds, and transmits for 12 seconds independently", () => {
  const { director, events } = fixture();
  director.powerOn();
  director.beginTune();
  director.advanceRadio(4, false, []);
  assert.equal(director.radio, "tuning");
  director.advanceRadio(1.7, true, []);
  director.cancelTune();
  director.beginTune();
  director.advanceRadio(RADIO_TUNE_SECONDS - .01, true, []);
  assert.equal(director.radio, "tuning");
  director.advanceRadio(.01, true, []);
  director.cancelTune();
  assert.equal(director.radio, "transmitting");
  assert.equal(director.remaining, RADIO_TX_SECONDS);
  for (let i = 0; i < 719; i++) director.advanceRadio(1 / 60, false, []);
  assert(director.remaining > 0);
  assert(!events.includes("archive"));
  director.advanceRadio(1 / 60, false, []);
  director.advanceRadio(24, false, []);
  assert.equal(director.remaining, 0);
  assert.equal(director.radio, "archived");
  assert.deepEqual(events.slice(-2), ["end", "archive"]);
  assert.equal(events.filter(cue => cue === "archive").length, 1);
});

const custodian = { id: "downstairs_custodian" };
const staff = { id: "upstairs_staff" };
for (const survivors of [[custodian], [staff], [custodian, staff]]) {
  test(`carrier calls ${survivors.map(actor => actor.id).join(" and ")} and blocks archiving`, () => {
    const { director, events } = fixture();
    director.powerOn();
    director.beginTune();
    director.advanceRadio(RADIO_TUNE_SECONDS, true, survivors);
    assert.deepEqual(events[0], survivors.map(actor => actor.id));
    director.advanceRadio(16, false, survivors);
    if (survivors.length > 1) director.advanceRadio(16, false, survivors.slice(1));
    assert.equal(director.radio, "blocked");
    assert.equal(director.remaining, 12);
    assert.deepEqual(events.slice(1, 4), ["lock", "blocked", "interference"]);
    assert(!events.includes("archive"));
    director.advanceRadio(.02, false, []);
    assert.equal(director.radio, "transmitting");
    assert.equal(director.remaining, 12);
    director.advanceRadio(11.9, false, []);
    director.advanceRadio(.1, false, []);
    assert.equal(director.radio, "archived");
  });
}

test("Replay clears pending scare, stair, tune, carrier and archive state", () => {
  const { director, events } = fixture();
  const fresh = director.snapshot();
  director.powerOn();
  director.advanceEncounter(.56, true, true);
  director.beginTune();
  director.advanceRadio(1.7, true, [custodian]);
  director.reset();
  assert.deepEqual(director.snapshot(), fresh);
  director.advanceEncounter(1, false, false);
  director.advanceRadio(20, false, []);
  assert.deepEqual(events, ["cctv-approach", "stair-encounter"]);
  director.powerOn();
  director.advanceEncounter(.77, true, false);
  director.beginTune();
  director.advanceRadio(RADIO_TUNE_SECONDS, true, [staff]);
  director.advanceRadio(8, false, [staff]);
  director.advanceRadio(0, false, []);
  director.advanceRadio(12, false, []);
  director.reset();
  assert.deepEqual(director.snapshot(), fresh);
  assert.equal(events.filter(cue => cue === "cart-impulse").length, 1);
});
