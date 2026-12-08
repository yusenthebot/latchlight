import assert from "node:assert/strict";
import test from "node:test";
import {Ray,Vector3} from "three";
import {Campaign} from "../tools/campaign.mjs";
import {advanceInfectedPose,intersectInfected} from "../tools/infected-contact.mjs";
import {infectionRigs} from "../tools/infected-rigs.mjs";
import {makeInfected} from "../src/infected.js";
import {infectedState} from "../src/infected-state.js";

const dt=1/30;
function landmarks(rig) {
  const head=rig.volumes.find(v=>v.part==="head").bone;
  const wrists=["left","right"].map(side=>rig.volumes.findLast(v=>v.part==="arm" && v.side===side).end);
  return [head,...wrists].map(bone=>bone.getWorldPosition(new Vector3()));
}
function delta(a,b) {
  return Math.max(...a.map((point,i)=>point.distanceTo(b[i])));
}
function chest(room,shooter,enemy) {
  for (const y of [1.22,1.30,1.38,1.14]) {
    const ray=new Ray(new Vector3(enemy.x,y,enemy.z+2),new Vector3(0,0,-1));
    if (intersectInfected(enemy,ray,4)?.region?.part==="torso") return room.hitActor(shooter,ray,4);
  }
  assert.fail("The ray must actually contact the moving chest mesh");
}
for (const kind of [0,1]) test("a wounded runner blends from its actual pose into a replicated fall, rig "+kind,t=>{
  const room=new Campaign(),shooter=room.add();room.add();
  const enemy=room.enemies.find(e=>e.kind===kind);
  room.enemies=[enemy];
  Object.assign(enemy,{x:0,z:0,yaw:0,speed:2,alert:true});
  const make=()=>makeInfected(infectionRigs[kind],enemy.id);
  const live=make(), rejoin=make(), noBlend=make();
  const packet=()=>room.snapshot().campaign.enemies[0];
  function view(rig,e,now,hydrate=false,elapsed=0) {
    rig.update(elapsed,{...infectedState(e,now),clipTime:e.clipTime,clipBlend:e.clipBlend??null,
      fallAge:Number.isFinite(e.downAt)?now-e.downAt:undefined,hydrate,stridePlant:false});
    return landmarks(rig);
  }
  for (let tick=1;tick<=19;tick++) {
    room.now=tick*dt;
    advanceInfectedPose(enemy,dt,room.now);
    if (tick===15) assert.equal(chest(room,shooter,enemy).down,false);
    view(live,packet(),room.now,false,dt);
  }
  const prior=landmarks(live), firstAt=enemy.balance.at;
  const direction=new Vector3(0,0,-1);
  const fatal=chest(room,shooter,enemy);
  assert(fatal.down && fatal.region.part==="torso");
  live.hit(direction,"torso");
  const knockdown=packet();
  assert.equal(knockdown.clipBlend?.to,"death");
  assert(knockdown.clipBlend.from.some(layer=>layer.key==="run" && layer.weight>.95));
  assert.equal(knockdown.balance.at,firstAt);
  assert.equal(knockdown.downAt,room.now);
  const rendered=view(live,knockdown,room.now);
  const snapped=view(noBlend,{...knockdown,clipBlend:null,balance:null},room.now,true);
  const smooth=delta(prior,rendered), snap=delta(prior,snapped);
  assert(smooth<snap*.5 && snap>.10,`first-frame displacement: blended ${smooth} m, cut ${snap} m`);
  let maxResume=0;
  for (const age of [0,.035,.085,.126,.16,.5]) {
    room.now=knockdown.downAt+age;
    const e=packet();
    rejoin.reset();
    const observed=view(live,e,room.now), hydrated=view(rejoin,e,room.now,true);
    maxResume=Math.max(maxResume,delta(observed,hydrated));
    if (age>=.16) assert(!e.balance && !e.clipBlend);
  }
  assert(maxResume<.001,`fresh guest landmark offset ${maxResume} m`);
  t.diagnostic(JSON.stringify({smooth,snap,maxResume}));
});

test("a fatal shove clears the previous live hit on every viewer", () => {
  const balance = {at:1, side:1, part:"torso"};
  const fallen = {hp:0, downAt:1.08};
  assert.equal(infectedState(fallen,1.085,{hp:1,balance}).balance,null);
  assert.equal(infectedState(fallen,1.19,{...fallen,balance}).balance,balance);
  assert.equal(infectedState(fallen,1.23,{...fallen,balance}).balance,null);
});
