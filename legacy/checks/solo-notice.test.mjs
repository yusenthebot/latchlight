import test from "node:test";
import assert from "node:assert/strict";
import {withinSightArc} from "../src/infected-swing.js";
import {audibleStepRange} from "../src/listener.js";
import {audibleOpening,soundRoute} from "../src/room-acoustics.js";

test("quiet movement behind a worker stays outside its view until close contact",()=>{
  assert.equal(withinSightArc(Math.PI,0,4,4),false);
  assert.equal(withinSightArc(0,0,4,4),true);
  assert.equal(withinSightArc(Math.PI,0,1.9,1.9),true);
  assert.equal(audibleStepRange(1.02,true),0);
  const worker={x:0,z:-2}, player={x:.2,z:3};
  assert.equal(audibleOpening(worker,player,audibleStepRange(2.28,false)),null);
  assert.equal(audibleOpening(worker,player,audibleStepRange(3.55,false)),player);
});

test("hearing across masonry locates the open passage",()=>{
  const station={x:24,z:-5},source={x:24,z:-11};
  const route=soundRoute(station,source);
  assert(route.shade>0 && route.arrival!==source);
  assert.deepEqual(audibleOpening(station,source,25),route.arrival);
  assert.equal(audibleOpening(station,source,2),null);
});
