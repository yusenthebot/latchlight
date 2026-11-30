import assert from "node:assert/strict";
import test from "node:test";
import { interruptResidentBody, moveResidentBody, reachPace } from "../src/resident-motion.js";
import { DOOR, houseFloor, moveHouse } from "../src/solo-layout.js";

const free = (p,x,z) => {p.x+=x;p.z+=z;};
const door = (p,x,z) => moveHouse(p,x,z,{doorOpen:false});
const update = (motion,position,dt,mode="hit",step=free) =>
  moveResidentBody(motion,position,0,0,dt,mode,step);

test("a running resident carries into a torso hit and drifts along a glancing impact", () => {
  const motion = {x:0,z:3.1};
  const point = {x:0,z:0};
  interruptResidentBody(motion,{x:.8,z:-.6},"torso",false);
  assert.ok(motion.z>1.8 && motion.x>.6);
  const first=update(motion,point,1/60);
  for(let i=0;i<10;i++) update(motion,point,1/60);
  assert.ok(first>1.7 && point.z>.18 && point.x>.055);
  assert.ok(motion.z>.25 && motion.z<1);
});

test("the last step of a fall hangs onto incoming momentum but the settled body stops", () => {
  const running={x:0,z:3.2}, standing={x:0,z:0};
  const kick = {x:.2,z:-.95};
  const moving=interruptResidentBody(running,kick,"head",true);
  const upright=interruptResidentBody(standing,kick,"head",true);
  assert.ok(moving.buckle>.20 && moving.buckle<=.24);
  assert.equal(upright.buckle,0);
  const point={x:0,z:0};
  for(let i=0;i<120;i++) update(running,point,1/120,i/120<moving.buckle?"hit":"fall");
  assert.ok(point.z>.15 && point.z<.24);
  assert.deepEqual(running,{x:0,z:0});
});

test("recovering actors stop at a closed door and remain on the current stair support", () => {
  const fromPantry={x:DOOR.x,y:0,z:-1.98};
  const hit={x:0,z:3};
  for(let i=0;i<30;i++) update(hit,fromPantry,1/60,"hit",door);
  assert.ok(fromPantry.z < -1.875);
  assert.equal(hit.z,0);

  const point={x:4.87,z:-1.4};
  point.y=houseFloor(point.x,point.z);
  const motion={x:3.1,z:-1.1};
  for(let i=0;i<60;i++) {
    update(motion,point,1/120,"fall",door);
    assert.equal(point.y,houseFloor(point.x,point.z));
    assert.ok(point.x<5.5-.22);
  }
});

test("close stops and reversing corners reduce approach pace", () => {
  assert.equal(reachPace({x:0,z:3},0,1,4,3),3);
  assert.ok(reachPace({x:0,z:3},1,0,2,3)<2);
  assert.ok(reachPace({x:0,z:3},0,1,.09,3)<.8);
});
