import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three/webgpu";
import { createBodyStains } from "../src/solo-body-stain.js";
import { applyActorBloodSoak } from "../src/solo-blood-v2.js";

test("the hero receives a local position and normal through the material hook",()=>{
  const scene = new T.Scene(), rig=new T.SkinnedMesh(new T.PlaneGeometry());
  rig.position.set(2,1,-3);
  rig.rotation.y=.4;
  scene.add(rig);
  scene.updateMatrixWorld(true);
  const local = new T.Vector3(.13,.17,0), normal=new T.Vector3(0,0,1);
  const wetness=[];
  rig.userData.applyBloodSoak=function(point,n) {
    assert.equal(this,rig);
    wetness.push([point.clone(),n.clone()]);
  };
  const stains=createBodyStains(scene);
  assert.ok(stains.add({object:rig,point:rig.localToWorld(local.clone()),face:{normal}}));
  assert.ok(wetness[0][0].distanceTo(local)<1e-12);
  assert.ok(wetness[0][1].distanceTo(normal)<1e-12);
  stains.update(.1);
  stains.reset();
  assert.deepEqual(scene.children,[rig]);
  assert.equal(wetness.length,1);
});

test("the hero hook is optional and does not take ownership of render geometry",()=>{
  const position=new T.Vector3(), normal=new T.Vector3(0,1,0);
  let called=0;
  const actor={applyBloodSoak(point,n){ assert.equal(point,position); assert.equal(n,normal); called++; }};
  assert.equal(applyActorBloodSoak(null,position,normal),false);
  assert.equal(applyActorBloodSoak(actor,position,null),false);
  assert.equal(applyActorBloodSoak(actor,position,normal),true);
  assert.equal(called,1);
});
