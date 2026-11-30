import assert from "node:assert/strict";
import test from "node:test";
import { quartersResolution } from "../src/quarters-resolution.js";

test("environment detail releases GPU load gradually and ignores one long frame",()=>{
  const scales=[], budget=quartersResolution(n=>scales.push(n));
  const frames=(n,dt)=>{for(let i=0;i<n;i++)budget.sample(dt);};
  frames(110,1/60);budget.sample(.38);frames(110,1/60);
  assert.deepEqual(scales,[]);
  frames(260,1/30);
  assert.deepEqual(scales,[.9,.8,.72]);
  frames(240,1/60);assert.equal(scales.at(-1),.72);
  frames(240,1/60);assert.equal(scales.at(-1),.8);
  budget.reset();assert.equal(scales.at(-1),1);
});

test("sustained frames slower than eight FPS can still reduce world resolution",()=>{
  const scales=[],budget=quartersResolution(s=>scales.push(s));
  for(let i=0;i<25;i++)budget.sample(.19);
  assert.deepEqual(scales,[.9,.8]);
});

test("a full reflector that fails its first retry stays off during a short firefight",()=>{
  let scale=1, elapsed=0;
  const changes=[],budget=quartersResolution(s=>{scale=s;changes.push(s);});
  while(elapsed<30){
    const dt=scale===1 ? 1/32 : 1/60;
    budget.sample(dt);elapsed+=dt;
  }
  assert.deepEqual(changes,[.9,1,.9]);
  budget.reset();
  assert.equal(scale,1);
});
