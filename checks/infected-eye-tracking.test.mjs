import assert from "node:assert/strict";
import test from "node:test";
import {Vector3} from "three/webgpu";
import {makeInfected} from "../src/infected.js";
import {infectedState} from "../src/infected-state.js";
import {infectionRigs} from "../tools/infected-rigs.mjs";

const names=["Base_HumanLEye","Base_HumanHeadREye"];
const make=()=>makeInfected(infectionRigs[1],1);
const pose=(a,extra={})=>a.update(0,{poseTime:4,breathOrigin:0,clipTime:.4,hydrate:true,speed:0,...extra});
const qs=a=>names.map(name=>a.root.getObjectByName(name).quaternion.clone());

test("both sets of original corneal vertices follow a common bearing while unaffected face vertices and goggles stay still",t=>{
  const a=make(),mesh=a.root.getObjectByName("Z_Head"),goggles=a.root.getObjectByName("Grinding_goggles");
  const {skinIndex,skinWeight,position}=mesh.geometry.attributes;
  const eyeJoints=names.map(n=>mesh.skeleton.bones.findIndex(b=>b.name===n));
  const parts=Array.from({length:position.count},(_,i)=>skinWeight.getX(i)>.999?eyeJoints.indexOf(skinIndex.getX(i)):-1);
  for(const side of [0,1])assert.equal(parts.filter(v=>v===side).length,288);
  function capture(bearing){
    pose(a,{gaze:bearing});
    return {points:parts.map((_,i)=>mesh.localToWorld(mesh.getVertexPosition(i,new Vector3()))),
      gear:goggles.matrixWorld.toArray(),q:qs(a)};
  }
  const center=capture(0),positive=capture(.85),negative=capture(-.85);
  const displacements=[new Vector3(),new Vector3()];
  let peak=0;
  for(const [i,side] of parts.entries()){
    const d=positive.points[i].clone().sub(negative.points[i]);
    if(side<0)assert(d.length()<1e-7);
    else{displacements[side].add(d);peak=Math.max(peak,d.length());}
  }
  for(const d of displacements){d.divideScalar(288);assert(d.x>.002);}
  assert(displacements[0].normalize().dot(displacements[1].normalize())>.999);
  assert(peak>.004&&peak<.010);
  for(const i of [0,1])assert(Math.abs(center.q[i].angleTo(positive.q[i])-.289)<1e-6);
  assert.deepEqual(positive.gear,negative.gear);
  const saturated=capture(15);
  for(const i of [0,1])assert(saturated.q[i].angleTo(positive.q[i])<1e-6);
  t.diagnostic("Largest same-vertex left-to-right travel: "+(peak*1000).toFixed(2)+" mm");
});

test("noise fixation uses the room's sound age on fresh rigs, seeks and continuous playback",()=>{
  const a=make(),fresh=make();
  const e={hp:3,speed:0,gaze:0,spawnedAt:0,noiseTurn:{at:6,side:-1}};
  const state=t=>({...infectedState(e,t),clipTime:.4});
  pose(a);const neutral=qs(a);
  for(let i=0;i<=21;i++)a.update(1/60,state(5.75+i/60));
  const fixed=qs(a);
  fresh.update(0,{...state(6.1),hydrate:true});
  for(const i of [0,1]){
    assert(Math.abs(fixed[i].angleTo(neutral[i])-.29)<1e-6);
    assert(fixed[i].angleTo(qs(fresh)[i])<1e-6);
  }
  e.noiseTurn.side=1;
  fresh.update(0,{...state(6.1),hydrate:true});
  for(const i of [0,1])assert(Math.abs(fixed[i].angleTo(qs(fresh)[i])-.58)<1e-6);
  fresh.update(0,{...state(6.35),hydrate:true});
  assert(Math.abs(neutral[0].angleTo(qs(fresh)[0])-.145)<1e-6);
  fresh.update(0,{...state(6.49),hydrate:true});
  assert(qs(fresh)[0].angleTo(neutral[0])<1e-6);
  fresh.update(0,{...state(6.10),hydrate:true});
  assert(Math.abs(qs(fresh)[0].angleTo(fixed[0])-.58)<1e-6);
});

test("death, a sleeping worker, blind listening and rig reuse clear the eye bearing",()=>{
  const a=make();pose(a);const neutral=qs(a);
  for(const muted of [{down:true,fallAge:4},{sleeping:true},{listener:"search"},{calling:0}]){
    pose(a,{gaze:.8});assert(qs(a)[0].angleTo(neutral[0])>.24);
    pose(a,{gaze:.8,noiseSide:-1,noiseAge:.10,...muted});
    for(const i of [0,1])assert(qs(a)[i].angleTo(neutral[i])<1e-6);
  }
  pose(a,{gaze:-.8});a.reset();
  for(const i of [0,1])assert(qs(a)[i].angleTo(neutral[i])<1e-6);
  const worker=makeInfected(infectionRigs[0],0);
  for(const name of names)assert.equal(worker.root.getObjectByName(name),undefined);
  pose(worker,{gaze:.8,noiseSide:1,noiseAge:.10});
});
