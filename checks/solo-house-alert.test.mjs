import assert from "node:assert/strict";
import test from "node:test";
import { Box3, Ray, Vector3 } from "three/webgpu";
import { advanceHouseStage, crowdLoad, houseAmbush, houseHears, rushPose } from "../src/solo-alert.js";
import { RISE, START, SPAWNS, WALLS, houseFloor, houseNext, moveHouse } from "../src/solo-layout.js";

test("the sleeping groups release at the fire door, stair bend, and upstairs hall", () => {
  assert.deepEqual([0,1,2,3].map(stage=>SPAWNS.filter(u=>u.stage===stage).length),[3,3,2,3]);
  assert.equal(advanceHouseStage(0,false,START,RISE),0);
  assert.equal(advanceHouseStage(0,true,START,RISE),1);
  assert.equal(advanceHouseStage(1,true,{x:4,z:0,y:RISE/2},RISE),1);
  assert.equal(advanceHouseStage(1,true,{x:4.2,z:-1.55,y:houseFloor(4.2,-1.55)},RISE),2);
  assert.equal(advanceHouseStage(2,true,{x:1,z:-3,y:RISE},RISE),3);
  assert.equal(advanceHouseStage(3,true,START,RISE),3);
});

const wallBounds = WALLS.map(wall => new Box3().setFromCenterAndSize(
  new Vector3(wall.x,wall.y,wall.z),new Vector3(wall.w,wall.h,wall.d)));

function sees(eye, point, height) {
  const target = new Vector3(point.x, point.y+height, point.z);
  const direction = target.clone().sub(eye);
  const length = direction.length();
  const line = new Ray(eye, direction.normalize());
  const hit = new Vector3();
  return !wallBounds.some(box => line.intersectBox(box, hit) && hit.distanceTo(eye) < length);
}

test("both leads wait behind masonry and have a direct path to emerge", () => {
  const doorEye = new Vector3(1.5,1.6,-1.1);
  const stairEye = new Vector3(4.2,houseFloor(4.2,-1.55)+1.6,-1.55);
  for (const [kind,eye] of [["door", doorEye],["stair", stairEye]]) {
    const sp = SPAWNS.find(actor=>actor.ambush===kind), cue = houseAmbush[kind];
    assert.ok(!sees(eye, sp, 1.08), kind+" wait is hidden");
    assert.ok(sees(eye, cue.corner, 1.36), kind+" lead emerges");
    assert.equal(houseNext(sp,cue.corner,true),cue.corner);
    const pos={...sp};
    moveHouse(pos,cue.corner.x-pos.x,cue.corner.z-pos.z,{doorOpen:true});
    assert.ok(Math.hypot(pos.x-cue.corner.x,pos.z-cue.corner.z)<.02, kind+" has space to step");
  }
});

test("the approach loads, accelerates, and brakes when it sees the player within reach", () => {
  for(const cue of Object.values(houseAmbush)) {
    assert.equal(rushPose(cue,0,4,false).drive,0);
    assert.equal(rushPose(cue,0,4,false).windup,1);
    assert.equal(rushPose(cue,.6,4,false).drive,1);
    assert.ok(rushPose(cue,.6,1.2,true).brake>.8);
    assert.ok(rushPose(cue,.6,1.2,true).drive<.4);
    assert.equal(rushPose(cue,.6,1.2,false).brake,0);
    assert.equal(rushPose(cue,1.8,4,false).drive,0);
  }
});

test("upper residents cannot hear a footstep directly through the slab", () => {
  const resident={x:1,y:0,z:1}, neighbor={x:1,y:0,z:3};
  assert.equal(houseHears(resident, neighbor, 2.85, false),true);
  assert.equal(houseHears(resident, neighbor, 2.85, true),false);
  const upper={...resident,y:RISE};
  assert.equal(houseHears(upper, resident, 8.5,true),false);
  assert.equal(houseHears(upper, resident, 20,true),true);
});

test("residents queue behind shoulders on their own landing", () => {
  const actor = y=>({hp:5,root:{position:{x:0,y,z:0}}});
  const first=actor(0), second=actor(0);
  second.root.position.z=.50;
  assert.ok(crowdLoad(first,[first,second],0,1)>.5);
  second.root.position.y=RISE;
  assert.equal(crowdLoad(first,[first,second],0,1),0);
});
