import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three/webgpu";
import { createSoloWoundFx, woundScale } from "../src/solo-wound-fx.js";
import { createBloodMarks } from "../src/solo-blood-marks.js";
import { bloodAtlas } from "../src/solo-blood-art.js";

const point = new T.Vector3(0,1,0);
const incoming = new T.Vector3(0,0,-1);
const eye = new T.Vector3(0,1,1);
const exitPoint = new T.Vector3(0,1,-.25);
const find = (scene, name) => scene.children.filter(node => node.name.endsWith(" · "+name));

function wall(z, surface="metal", width=3) {
  const host=new T.Mesh(new T.BoxGeometry(width,3,.10));
  host.userData.surface=surface;
  host.position.set(0,1,z);
  host.updateMatrixWorld(true);
  return host;
}

test("the initial scene already owns the opacity and decal pools, and mist dissipates in under 180 ms",()=>{
  const scene=new T.Scene(), fx=createSoloWoundFx(scene,{colliders:[]},()=>.5);
  const preallocated=scene.children.slice();
  const [mist]=find(scene,"arterial mist");
  const pose=new T.Matrix4(), position=new T.Vector3();
  fx.emit(point,incoming,null,"head",false);
  fx.update(0,eye);
  assert.equal(mist.count,5);
  assert.ok(mist.material.transparent && mist.material.depthTest && !mist.material.depthWrite);
  mist.getMatrixAt(0,pose);
  assert.ok(position.setFromMatrixPosition(pose).z>0);
  fx.update(.08,eye);
  mist.getMatrixAt(0,pose);
  assert.ok(position.setFromMatrixPosition(pose).z>.07);
  fx.update(.108,eye);fx.update(0,eye);
  assert.equal(mist.count,0);
  assert.deepEqual(scene.children,preallocated);
  assert.ok(scene.children.every(m=>m.geometry.type==="PlaneGeometry"));
  assert.ok(woundScale("torso",true)>woundScale("arm",true));
});

test("exit-only spatter attaches to the first validated surface and follows a moving door",()=>{
  const scene=new T.Scene(), near=wall(-.85), far=wall(-1.5);
  const fx=createSoloWoundFx(scene,{colliders:[near,far]},()=>.5);
  fx.emit(point,incoming,null,"torso",true);
  fx.update(.016,eye);
  const stamp=find(scene,"stain").find(m=>m.userData.wall);
  assert.equal(stamp.visible,false);
  fx.emit(point,incoming,null,"torso",true,null,{exitPoint});
  fx.update(.016,eye);
  assert.ok(stamp.visible);
  const mat=new T.Matrix4(), p=new T.Vector3();
  stamp.getMatrixAt(0,mat);
  const original=p.setFromMatrixPosition(mat).clone();
  assert.ok(Math.abs(original.z+.798)<.003);
  near.position.x+=.6;
  near.updateMatrixWorld();
  fx.update(.5,eye);
  stamp.getMatrixAt(0,mat);
  assert.ok(Math.abs(p.setFromMatrixPosition(mat).x-original.x-.6)<.001);
  assert.ok(Math.abs(stamp.geometry.getAttribute("bloodFinish").getX(0)-.12)<1e-6);
  fx.reset();
  assert.equal(stamp.count,0);
});

test("nearest obstruction blocks deposits behind it, even when its surface cannot receive a decal",()=>{
  const scene=new T.Scene(), fx=createSoloWoundFx(scene,{colliders:[wall(-.8,"glass"),wall(-1.5)]});
  fx.emit(point,incoming,null,"torso",true,null,{exitPoint});
  fx.update(.08,eye);
  assert.ok(find(scene,"stain").every(mesh=>mesh.count===0));
});

test("decals stay inside the receiver and major patterns survive repeated minor deposits",()=>{
  const scene=new T.Scene(), marks=createBloodMarks(scene), host=wall(-1,"wood",2);
  const ray=new T.Raycaster(point,incoming);
  const hit=ray.intersectObject(host)[0];
  assert.ok(marks.add(hit,.55,0,.1,"spray",new T.Vector3(-1,.1,-1).normalize()));
  const stamp=find(scene,"stain").find(m=>m.userData.wall), original=new T.Matrix4(), current=new T.Matrix4();
  stamp.getMatrixAt(0,original);
  for(let i=0;i<80;i++) marks.add(hit,.065,0,.1,"bead",incoming);
  stamp.getMatrixAt(0,current);
  assert.ok(current.equals(original));
  assert.equal(stamp.count,36);
  assert.ok(stamp.geometry.getAttribute("bloodBrush").getZ(0)<-.9);
  assert.ok(Math.abs(stamp.geometry.getAttribute("bloodFinish").getX(0)-.42)<1e-6);
  ray.ray.origin.x=.998;
  assert.ok(marks.add(ray.intersectObject(host)[0],.55));
  const bounds=stamp.geometry.getAttribute("bloodClip");
  assert.ok(bounds.getZ(1)>.5 && bounds.getZ(1)<.51);
  const atlas=bloodAtlas();
  assert.equal(atlas.image.width,2048);
  assert.equal(atlas.image.height,2048);
});

test("an explicitly supported floor catches a settling stain, with no detached mesh",()=>{
  const scene=new T.Scene(), floor=new T.Mesh(new T.BoxGeometry(2,.2,2));
  floor.position.y=-.1;
  floor.userData.surface="tile";
  floor.updateMatrixWorld(true);
  const fx=createSoloWoundFx(scene,{colliders:[floor]});
  fx.settle(new T.Vector3(3,1,0),new T.Vector3(.31,0,-.4));
  fx.update(.45,eye);
  const stamp=find(scene,"stain").find(m=>!m.userData.wall);
  assert.equal(stamp.count,1);
  const matrix=new T.Matrix4(), position=new T.Vector3();
  stamp.getMatrixAt(0,matrix);
  assert.ok(position.setFromMatrixPosition(matrix).distanceTo(new T.Vector3(.31,.002,-.4))<.001);
});
