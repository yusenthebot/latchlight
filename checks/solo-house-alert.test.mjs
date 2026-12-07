import assert from "node:assert/strict";
import test from "node:test";
import { Box3, Ray, Vector3 } from "three/webgpu";
import { advanceHouseStage, crowdLoad, fireDoorAmbush, fireDoorArmBarrier, houseAmbush, houseHears, rushPose } from "../src/solo-alert.js";
import { DOOR, RISE, START, SPAWNS, WALLS, houseFloor, houseNext, moveHouse } from "../src/solo-layout.js";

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

test("the concealed porter feels the inside wall, acquires sight before his neck turns, and releases the jamb",()=>{
  const home=SPAWNS.find(u=>u.ambush==="door");
  const inside=fireDoorAmbush(0,0,home);
  assert.ok(inside.grip===1 && inside.crouch===1 && !inside.lock);
  const wall=WALLS.find(w=>w.id==="fire-wall");
  assert.ok(inside.gripX<DOOR.x-DOOR.w/2 && inside.gripZ<wall.z-wall.d/2-.08);
  const edge={x:.83,z:-1.95};
  const hidden=fireDoorAmbush(.8,0,edge);
  const glimpse=fireDoorAmbush(.8,.09,edge);
  assert.ok(hidden.peek>.9 && hidden.lock===0);
  assert.ok(glimpse.lock>0 && glimpse.neck===0);
  assert.equal(fireDoorAmbush(.9,.30,edge).neck,1);
  assert.equal(fireDoorAmbush(.95,.36,edge,{phase:.35}).grip,0);
  assert.equal(fireDoorAmbush(2.1,0,edge),null);
  assert.equal(fireDoorAmbush(1.94,.3,edge,{phase:1}),null);
});

test("the first-floor fire wall cannot bend a wrist in the room above it",()=>{
  const shoulder=new Vector3(.95,4.35,-1.62), elbow=new Vector3(.71,4.10,-1.60);
  const wrist=new Vector3(.58,3.90,-1.64);
  assert.equal(fireDoorArmBarrier(shoulder,elbow,wrist,RISE),null);
  for(const joint of [shoulder,elbow,wrist]) joint.y-=RISE;
  assert.ok(fireDoorArmBarrier(shoulder,elbow,wrist,0));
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
