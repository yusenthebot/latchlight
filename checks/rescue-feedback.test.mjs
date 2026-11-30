import assert from "node:assert/strict";
import test from "node:test";
import { rescueContact, rescueLamp, rescuePercent, rescuePrompt } from "../src/rescue.js";

const down = aid => ({ id: 1, life: 7, hp: 0, aid });

test("a rescue has one grip and lift per attempt, and an interrupted hold can start again", () => {
  const samples = [0, 0.05, 0, 0.19, 0.36, 0, 0.22, 0.94, 1, 1.8].map(down);
  const last = { ...down(0), hp: 45, life: 8 };
  samples.push(last, last);
  assert.deepEqual(samples.map((row, i) => rescueContact(samples[i-1], row)).filter(Boolean),
    ["grip", "release", "grip", "lift", "up"]);
});

test("initial, duplicate and replaced casualty snapshots cannot replay a contact", () => {
  assert.equal(rescueContact(null, down(1.2)), null);
  assert.equal(rescueContact(down(1.2), down(1.2)), null);
  assert.equal(rescueContact(down(0.6), { ...down(1.3), id: 0 }), null);
  assert.equal(rescueContact(down(0.6), { ...down(1.3), life: 9 }), null);
  assert.equal(rescuePrompt(1.999, false), "正在拉起搭档　99%");
  assert.equal(rescuePrompt(0.5, true), "搭档正在扶住你　25%");
});

test("helmet double pulse follows down time, holds from grip, and clears across life changes", () => {
  for (const offset of [0, 1.8, 7.2]) {
    assert.deepEqual([0.05, 0.3, 0.52, 0.9].map(t => rescueLamp(offset + t, 0)),
      [1, 0.12, 1, 0.12]);
  }
  assert.equal(rescueLamp(0.9, 0.17), 0.12);
  assert.equal(rescueLamp(0.9, 0.18), 2);
  assert.equal(rescueLamp(0.9, 0), 0.12);
  for (const age of [undefined, NaN, -0.01]) assert.equal(rescueLamp(age, 1), 0);
});


test("both HUD roles share the same determinate progress until the host confirms recovery", () => {
  for (const [seconds,percent] of [[undefined,0],[NaN,0],[-1,0],[0,0],[0.01,1],[0.5,25],[1,50],[1.999,99],[2,99]]) {
    assert.equal(rescuePercent(seconds),percent);
    if (percent) for (const injured of [true,false]) assert(rescuePrompt(seconds,injured).endsWith(percent+"%"));
  }
});
