import test from "node:test";
import assert from "node:assert/strict";
import {advanceCrowdGait, infectedState, measuredGait} from "../src/infected-state.js";

function sample(actor, speed, dt) {
  actor.speed = speed;
  actor.gaitClip = advanceCrowdGait(actor, speed, dt);
  const pose = infectedState(actor, 12);
  return pose.gaitClip ?? measuredGait(pose.speed);
}

test("a blocked runner keeps one stride through alternating shoulder contact", () => {
  for (const hz of [30,60,120]) {
    const actor={hp:4};
    for(let i=0;i<hz;i++) sample(actor,2.03,1/hz);
    for(let i=0;i<12;i++)
      assert.equal(sample(actor,i%2 ? 2.03 : 0.21,1/hz),"run");
    const braking=Array.from({length:hz/3},()=>sample(actor,.2,1/hz));
    assert.equal(braking.at(-1),"walk");
    assert.equal(braking.filter((s,i)=>i>0 && s!==braking[i-1]).length,1);
    assert.equal(sample(actor,0,1/hz),"idle");
  }
});

test("a one-frame surge after stopping cannot restart the running cycle", () => {
  const actor={hp:4};
  sample(actor,0,1/60);
  assert.equal(sample(actor,2,1/60),"walk");
  assert.equal(sample(actor,0,1/60),"idle");
  for(let n=0;n<5;n++)assert.equal(sample(actor,2,1/60),"walk");
  assert.equal(sample(actor,2,1/60),"run");
  assert.equal(actor.gaitClip,undefined);
});
