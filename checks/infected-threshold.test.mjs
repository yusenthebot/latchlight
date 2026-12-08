import assert from "node:assert/strict";
import test from "node:test";
import { fixationTwitch } from "../src/infected-eyes.js";
import { advanceThresholdPeek } from "../src/infected-state.js";
import { inSwipeLane } from "../src/infected-swing.js";
import { advanceResidentLunge, lungePose, resolveResidentLunge, startResidentLunge } from "../src/resident-lunge.js";
import { advanceStrideLoad, moveResidentBody } from "../src/resident-motion.js";

test("the infected takes one doorway listening beat, then commits on sight", () => {
  const peek = {age:0,used:false,holding:false};
  assert.equal(advanceThresholdPeek(peek,.21,true,false),true);
  assert.equal(advanceThresholdPeek(peek,.25,true,false),true);
  assert.equal(advanceThresholdPeek(peek,.016,true,true),false);
  assert.equal(advanceThresholdPeek(peek,.016,true,false),false);
  assert.equal(advanceThresholdPeek(peek,.016,false,false),false);
  assert.equal(advanceThresholdPeek(peek,.016,true,false),true);
});

test("startup loads the stance foot before chase displacement", () => {
  const body = {x:0,z:0}, point = {x:0,z:0};
  const move = (p,x,z) => { p.x+=x; p.z+=z; };
  assert.ok(advanceStrideLoad(body,1/60,true,0) > 0);
  assert.equal(moveResidentBody(body,point,0,3*body.gatherPace,1/60,"chase",move),0);
  for (let i=0;i<22;i++) {
    advanceStrideLoad(body,1/60,true,0);
    moveResidentBody(body,point,0,3*body.gatherPace,1/60,"chase",move);
  }
  assert.ok(point.z > .4 && body.z > 2.5);
});

test("sidestepping the committed lane spends the swipe and adds a forward catch step", () => {
  const actor = {x:0,z:0};
  const held = startResidentLunge(0,null,true);
  const missed = startResidentLunge(0,null,true);
  const across = {x:.72,z:1.25};
  assert.equal(inSwipeLane(actor,0,across),false);
  assert.equal(inSwipeLane(actor,0,{x:0,z:1.25}),true);
  let hitDistance = 0, missDistance = 0;
  while (missed.phase < 1) {
    hitDistance += advanceResidentLunge(held,1/120);
    missDistance += advanceResidentLunge(missed,1/120);
    assert.equal(held.phase,missed.phase);
    resolveResidentLunge(held,true);
    resolveResidentLunge(missed,false);
  }
  assert.equal(missed.resolve,"miss");
  assert.equal(held.resolve,"hit");
  assert.ok(missDistance-hitDistance > .32);
  assert.ok(lungePose(.75,true).catchStep > lungePose(.75,false).catchStep);
  assert.equal(lungePose(.53,true,0).reach,0);
  assert.equal(resolveResidentLunge(missed,true),null);
});

test("eye micro-saccades move by less than two degrees and settle between glances", () => {
  const samples = Array.from({length:250},(_,i)=>fixationTwitch(i/240,4));
  assert.ok(samples.some(n=>n>0) && samples.some(n=>n<0));
  assert.ok(samples.every(n=>Math.abs(n)<.035));
  assert.ok(samples.filter(n=>n===0).length > 100);
});
