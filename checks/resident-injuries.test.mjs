import assert from "node:assert/strict";
import test from "node:test";
import { Ray, Vector3 } from "three/webgpu";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { makeInfected } from "../src/infected.js";
import { houseActorGround } from "../src/solo-actor-ground.js";
import { createResidentInjuries, woundResident } from "../src/resident-injuries.js";
import { createResidentRegionLookup, createResidentTrace } from "../src/resident-shot-surface.js";
import { createLungeShove } from "../src/resident-lunge.js";
import { DOOR, moveHouse } from "../src/solo-layout.js";

test("a landed lunge pushes the player away and a shut door stops that shove",()=>{
  function displacement(hz,open) {
    const p={x:DOOR.x,y:0,z:DOOR.z+.35}, shove=createLungeShove();
    shove.hit(0,2.12);
    for(let i=0;i<hz;i++)shove.advance(1/hz,(x,z)=>moveHouse(p,x,z,{doorOpen:open}));
    return p.z;
  }
  const open=displacement(60,true);
  assert.ok(open<DOOR.z+.13);
  assert.ok(displacement(60,false)>=DOOR.z+.27);
  assert.ok(Math.abs(displacement(24,true)-open)<.002);
});

test("repeated body hits rupture only the struck region and cannot eliminate an infected",()=>{
  const a=createResidentInjuries(), other=createResidentInjuries();
  const leg={part:"leg",side:"left"};
  const hits=Array.from({length:60},()=>woundResident(a,leg));
  assert.deepEqual(hits.slice(0,4).map(h=>h.stage),[1,2,3,3]);
  assert.equal(hits.filter(h=>h.ruptured).length,1);
  assert.ok(hits.every(h=>!h.dead));
  assert.equal(a.zones.rightLeg,0);
  assert.equal(other.zones.leftLeg,0);
  const oneLeg=a.limp;
  for(const [part,side] of [["leg","right"],["arm","left"],["arm","right"],["torso",null]]) {
    for(let n=0;n<12;n++)assert.equal(woundResident(a,{part,side}).dead,false);
  }
  assert.ok(a.limp>oneLeg);assert.equal(a.load,1);assert.equal(a.arm,1);assert.equal(a.dead,false);
  for(const who of [a,other]){
    assert.deepEqual(woundResident(who,{part:"head"}),{part:"head",side:null,region:"head",stage:3,previousStage:0,ruptured:true,dead:true});
    assert.equal(woundResident(who,leg),null);
    assert.equal(woundResident(who,{part:"head"}),null);
  }
});

for(const [index,rig] of infectionRigs.entries())test("visible triangles resolve distinct head, torso and limbs on resident rig "+index,()=>{
  const actor=makeInfected(rig,index,null,false,null,false,houseActorGround,true);
  actor.update(.015,{speed:0,down:false,poseTime:0,clipTime:.4});
  const skin=[];actor.root.traverse(o=>{if(o.isSkinnedMesh)skin.push(o);});
  const trace=createResidentTrace(), locate=createResidentRegionLookup(actor);
  const origin=new Vector3(0,1.53,2.55);
  for(const part of ["head","torso","arm","leg"]) {
    const volume=actor.volumes.find(v=>v.part===part);
    const ray=new Ray(origin,volume.pos.clone().sub(origin).normalize());
    const hit=trace(skin,ray,4);
    assert.ok(hit?.face);
    assert.equal(locate(hit).part,part);assert.equal(locate(hit).side,volume.side);
    assert.equal(trace(skin,ray,hit.distance-.005),undefined,"a preceding wall clips the contact");
  }
  const clear=new Ray(origin,new Vector3(.6,.28,-1).normalize());
  assert.equal(trace(skin,clear,4),undefined);
});
