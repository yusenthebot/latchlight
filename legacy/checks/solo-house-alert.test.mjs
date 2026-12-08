import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three/webgpu";
import { crowdLoad, fireDoorAmbush, fireDoorArmBarrier, houseAmbush, houseHears, rushPose } from "../src/solo-alert.js";
import { DOOR, RISE, SPAWNS, WALLS, houseFloor } from "../src/solo-layout.js";

test("the two authored positions belong to different floors and roles", () => {
  assert.deepEqual(SPAWNS.map(({role}) => role), ["hero_downstairs", "hero_upstairs"]);
  assert.equal(SPAWNS[0].y, 0);
  assert.ok(SPAWNS[0].z < DOOR.z && SPAWNS[0].x < DOOR.x - DOOR.w / 2);
  assert.equal(SPAWNS[1].y, RISE);
  assert.equal(houseFloor(SPAWNS[1].x, SPAWNS[1].z, RISE), RISE);
});

test("the concealed porter feels the inside wall, acquires sight before his neck turns, and releases the jamb",()=>{
  const home=SPAWNS[0];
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
