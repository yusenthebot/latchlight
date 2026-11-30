import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three/webgpu";
import { makeInfected } from "../src/infected.js";
import { lungePose } from "../src/resident-lunge.js";
import { houseActorGround } from "../src/solo-actor-ground.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

const dt=1/60;
const make=(id=1,solo=true)=>makeInfected(infectionRigs[id%2],id,null,false,null,false,houseActorGround,solo);
const angular=(bone,start)=>bone.quaternion.angleTo(start);
const position=bone=>bone.getWorldPosition(new Vector3());

test("the grinder's eye joints acquire a new bearing before his neck and ribs",()=>{
  const actor=make();
  const eyes=actor.root.getObjectByName("Base_HumanLEye");
  const skull=actor.volumes[0].bone;
  const ribs=actor.volumes.find(v=>v.part==="torso").bone;
  const state={speed:0,clipTime:.36,gaze:0};
  actor.update(dt,state);
  const base=[eyes,skull,ribs].map(b=>b.quaternion.clone());
  actor.update(dt,{...state,gaze:.84});
  const first=[eyes,skull,ribs].map((b,n)=>angular(b,base[n]));
  assert.ok(first[0]>.05 && first[0]>first[1]*2.4 && first[1]>first[2]*4);
  for(let i=0;i<17;i++)actor.update(dt,{...state,gaze:.84});
  assert.ok(angular(skull,base[1])>.26 && angular(ribs,base[2])>.055);
  actor.reset();
  actor.update(dt,state);
  assert.ok(angular(eyes,base[0])<.005);
});

test("an old leg hit still tilts the carrier toward the uninjured shoe",()=>{
  for(const id of [0,1]){
    const left=make(id), right=make(id), healthy=make(id);
    for(const [side,a] of [["left",left],["right",right]]){
      const leg=a.volumes.find(v=>v.part==="leg" && v.side===side);
      a.hit(new Vector3(.27,0,1),"leg",leg.bone,side);
      a.hit(new Vector3(.27,0,1),"leg",leg.bone,side);
    }
    for(let i=0;i<75;i++){
      for(const a of [left,right,healthy])
        a.update(dt,{speed:.96,gaitClip:"walk",clipTime:.19,wounded:true,poseTime:i*dt});
    }
    const neutral=position(healthy.volumes[0].bone).x;
    assert.ok(position(left.volumes[0].bone).x<neutral-.025);
    assert.ok(position(right.volumes[0].bone).x>neutral+.025);
  }
});

test("a damaged forearm stays low on one side of the pounce",()=>{
  const fresh=make(), hurt=make();
  const upper=hurt.volumes.find(v=>v.part==="arm"&&v.side==="right");
  for(let i=0;i<2;i++)hurt.hit(new Vector3(.21,0,1),"arm",upper.bone,"right");
  for(let i=0;i<65;i++)
    for(const actor of [fresh,hurt])actor.update(dt,{speed:0,clipTime:.3,wounded:true,poseTime:i*dt});
  const phase=.23, reach=lungePose(phase);
  const take=actor=>{
    actor.update(dt,{speed:0,poseTime:1.13,attacking:true,attackLength:1.1,
      attackRemaining:1.1*(1-phase),clipTime:.64*phase,poseAge:0,hydrate:true,
      residentLunge:{...reach,arm:0,forward:1},wounded:true});
    return ["left","right"].map(side=>position(actor.volumes.findLast(v=>v.part==="arm"&&v.side===side).end));
  };
  const before=take(fresh), after=take(hurt);
  assert.ok(before[1].distanceTo(after[1])>.045);
  assert.ok(before[1].distanceTo(after[1])>1.6*before[0].distanceTo(after[0]));
});

test("residence reuses one nonmetallic skin material without replacing work clothes or UVs",()=>{
  const original=make(1,false), night=make(1), peer=make(3);
  const get=(a,n)=>a.root.getObjectByName(n);
  const source=get(original,"Z_Head"), exposed=get(night,"Z_Head");
  assert.notEqual(exposed.material,source.material);
  assert.equal(exposed.material,get(peer,"Z_R_ArmPalm").material);
  assert.equal(exposed.material.metalness,0);
  assert.ok(exposed.material.roughness<source.material.roughness);
  assert.equal(exposed.material.map,source.material.map);
  assert.equal(exposed.geometry,source.geometry);
  assert.equal(get(night,"Z_BodyTop").material,get(original,"Z_BodyTop").material);
});
