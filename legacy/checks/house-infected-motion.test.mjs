import assert from "node:assert/strict";
import test from "node:test";
import { Quaternion, Vector3 } from "three/webgpu";
import { makeInfected } from "../src/infected.js";
import { houseActorGround } from "../src/solo-actor-ground.js";
import { WALLS } from "../src/solo-layout.js";
import { houseRestPose } from "../src/solo-alert.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

// Fixtures for the legacy procedural rest poses, independent of the solo director.
const restPositions = {
  1: { x: -2.82, y: 0, z: -.7, yaw: Math.atan2(3.8, 5.45) },
  2: { x: 1.39, y: 0, z: 1.72, yaw: Math.atan2(-.41, 3.03) },
};
const dt = 1/120;
const idle = {speed:0, clipTime:.36, down:false};
const make = (asset,id,solo = true) => makeInfected(asset,id,null,false,null,false,houseActorGround,solo);
const bone = (actor, part, side) => actor.volumes.find(v=>v.part===part && (!side || v.side===side)).bone;
const angle = (a,b) => a.getWorldQuaternion(new Quaternion()).angleTo(b.getWorldQuaternion(new Quaternion()));
const displacement = (a,b) => a.getWorldPosition(new Vector3()).distanceTo(b.getWorldPosition(new Vector3()));

for (const [id,asset] of infectionRigs.entries()) {
  test("residency rigs take weight after heel strike and keep the run clip · "+id,()=>{
    const actor = make(asset,id), legacy = make(asset,id,false);
    const frame = {speed:2.78, gaitClip:"run", clipTime:.24};
    for (let i=0;i<30;i++) {
      actor.update(dt,frame);
      legacy.update(dt,frame);
    }
    assert.equal(actor.action,"run");
    assert.ok(angle(bone(actor,"torso"),bone(legacy,"torso"))>.10);
    assert.ok(angle(bone(actor,"head"),bone(legacy,"head"))>.07);
    const wrist = (subject,side)=>subject.volumes.filter(v=>v.part==="arm" && v.side===side).at(-1).end;
    let movement = 0;
    for (const clipTime of [.04,.12,.2,.28,.36]) {
      actor.update(dt,{...frame,clipTime});
      legacy.update(dt,{...frame,clipTime});
      for(const side of ["left","right"]) {
        movement = Math.max(movement,displacement(wrist(actor,side),wrist(legacy,side)));
      }
    }
    assert.ok(movement>.05);
  });

  test("head, shoulder and knee take distinct impulses, then return to the source pose · "+id,()=>{
    for (const part of ["head","arm","leg"]) {
      const hurt = make(asset,id), neutral = make(asset,id);
      const target = bone(hurt,part,part==="head"?undefined:"left");
      const position = new Vector3(-1.2,0,-2.3);
      for (const actor of [hurt,neutral]) {
        actor.root.position.copy(position);
        actor.update(0,idle);
      }
      hurt.hit(new Vector3(.31,0,-.95),part,target,part==="head"?undefined:"left");
      let response = 0, dip = 0, freeFoot = 0;
      const foot = actor=>actor.volumes.filter(v=>v.part==="leg" && v.side==="right").at(-1).end;
      for (let i=0;i<80;i++) {
        hurt.update(dt,idle);
        neutral.update(dt,idle);
        response = Math.max(response,angle(target,bone(neutral,part,part==="head"?undefined:"left")));
        dip = Math.max(dip,neutral.root.children[0].position.y-hurt.root.children[0].position.y);
        if(part==="leg")freeFoot=Math.max(freeFoot, displacement(foot(hurt),foot(neutral)));
      }
      assert.ok(response>.25,part+" should be clearly visible");
      if(part==="leg") {
        assert.ok(dip>.15,"hip should drop into the supportive knee");
        assert.ok(freeFoot<.025,"the uninjured shoe should hold its ground");
      } else assert.ok(dip<.06);
      assert.ok(angle(target,bone(neutral,part,part==="head"?undefined:"left"))<.002);
      assert.ok(displacement(foot(hurt),foot(neutral))<.002);
    }
  });
}

test("the heater worker braces against the thigh and rises from the same planted stance",()=>{
  const {actor,pose,head,shoe,hand}=dormantResident(1);
  pose(true,0);
  const rest = location(head), planted = location(shoe);
  const leg = actor.volumes.find(v=>v.part==="leg"&&v.side==="right");
  const thigh = location(leg.end).lerp(location(leg.bone),.76);
  assert.ok(location(hand).distanceTo(thigh)<.15);
  pose(false,0);
  assert.ok(location(head).distanceTo(rest)<.002);
  let prior=rest, maxFrame=0;
  for(let frame=1;frame<=44;frame++){
    const age=frame/60;
    pose(false,age);
    const next=location(head);
    maxFrame=Math.max(maxFrame,next.distanceTo(prior));
    prior=next;
    assert.ok(planted.distanceTo(location(shoe))<.013);
  }
  assert.ok(prior.y-rest.y>.45);
  assert.ok(maxFrame<.038);
});

test("the other sleeper withdraws a hand from the jamb before joining the chase",()=>{
  const {pose,head,shoe,hand}=dormantResident(2,"left");
  pose(true,0);
  const hold=location(hand), planted=location(shoe), rest=location(head);
  const wall = WALLS.find(wall => wall.id === "return-wall");
  assert.ok(hold.distanceTo(new Vector3(wall.x - wall.w/2 - .024,1.14,restPositions[2].z + .11))<.017);
  pose(false,.22);
  assert.ok(location(hand).distanceTo(hold)<.115);
  pose(false,.58);
  assert.ok(location(hand).distanceTo(hold)>.15);
  assert.ok(location(head).y-rest.y>.13);
  assert.ok(planted.distanceTo(location(shoe))<.013);
});

function location(node) {
  return node.getWorldPosition(new Vector3());
}

function dormantResident(id, side="right") {
  const actor=make(infectionRigs[id%2],id);
  actor.root.position.copy(restPositions[id]);
  actor.root.rotation.y=restPositions[id].yaw;
  const pose=(sleeping,age)=>actor.update(1/60,{
    speed:0,sleeping,poseTime:age,clipTime:.36,yardLurker:true,stirAge:age,
    roomRest:houseRestPose(id,sleeping,age),
  });
  const tip = (part,side)=>actor.volumes.findLast(v=>v.part===part&&v.side===side).end;
  return {actor,pose,head:bone(actor,"head"),shoe:tip("leg",side),hand:tip("arm",side)};
}
