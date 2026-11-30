import assert from "node:assert/strict";
import test from "node:test";
import {Vector3} from "three";
import {Campaign} from "../tools/campaign.mjs";
import {advanceInfectedPose} from "../tools/infected-contact.mjs";
import {infectionRigs} from "../tools/infected-rigs.mjs";
import {makeInfected} from "../src/infected.js";
import {infectedState} from "../src/infected-state.js";

const dt=1/30;
function locations(rig){
  const head=rig.volumes.find(v=>v.part==="head").bone;
  const wrists=["left","right"].map(side=>rig.volumes.findLast(v=>v.part==="arm"&&v.side===side).end);
  return [head,...wrists].map(b=>b.getWorldPosition(new Vector3()));
}
function offset(reference,other){
  return Math.max(...locations(reference).map((p,i)=>p.distanceTo(locations(other)[i])));
}
for(const kind of [0,1])test("mid-fade snapshot reproduces real head and wrist pose on infected rig "+kind,t=>{
  const room=new Campaign();room.add();room.add();const enemy=room.enemies[kind];
  const make=()=>makeInfected(infectionRigs[kind],enemy.id);
  const continuous=make();room.enemies=[enemy];
  // Use exactly the production spawn pose and update clock, without a moving
  // root: this isolates clip mixing from turning and world-space foot planting.
  enemy.x=0;enemy.z=0;enemy.yaw=0;enemy.alert=true;
  continuous.update(0,{...infectedState(enemy,0),poseTime:0});
  let sampled=0,peakSnapError=0,peakRestoreError=0,interruptions=0;
  const speeds=[...Array(15).fill(0),...Array(2).fill(1.2),...Array(2).fill(2.15),...Array(2).fill(1.2),
    ...Array(8).fill(0),...Array(8).fill(2.15),...Array(8).fill(1.15),...Array(8).fill(0)];
  const keys=new Set();
  for(const [i,speed] of speeds.entries()){
    const now=(i+1)*dt;room.now=now;enemy.speed=speed;
    advanceInfectedPose(enemy,dt,now);
    const packet=room.snapshot().campaign.enemies[0];
    const driving=infectedState({...enemy,clipBlend:undefined},now);
    delete driving.clipBlend;
    continuous.update(dt,{...driving,poseTime:now});
    const cue=packet.clipBlend;
    if(!cue || now-cue.at<.025 || now-cue.at>cue.duration-.018)continue;
    assert.equal(cue.to,continuous.action);
    keys.add(cue.to);
    if(cue.from.length>1)interruptions++;
    const current={...infectedState(packet,now),poseTime:now,clipTime:packet.clipTime,poseAge:0,hydrate:true};
    const late=make(),snapOnly=make();let steps=0;
    late.update(0,{...current,clipBlend:cue},()=>steps++);
    snapOnly.update(0,{...current,clipBlend:null});
    const restored=offset(continuous,late), snapped=offset(continuous,snapOnly);
    peakRestoreError=Math.max(restored,peakRestoreError);peakSnapError=Math.max(snapped,peakSnapError);
    assert.equal(steps,0,"Hydrating movement should not create a phantom step");
    assert(restored<.012,`rig ${kind} ${cue.to} at ${now}: ${(restored*1000).toFixed(1)} mm`);
    sampled++;
  }
  assert.deepEqual(keys,new Set(["walk","run","idle"]));
  assert(sampled>=8&&interruptions>=1,"No interrupted multi-layer transition was checked");
  assert(peakSnapError>.025&&peakRestoreError<peakSnapError*.28,"Test should separate a reconstructed blend from a full-weight target pose");
  assert.equal(room.snapshot().campaign.enemies[0].clipBlend,undefined);
  t.diagnostic(JSON.stringify({sampled,interruptions,peakRestoreMm:peakRestoreError*1000,peakSnapOnlyMm:peakSnapError*1000}));
});
