import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createBodyStains } from "../src/solo-body-stain.js";

function rig(scene, x = 0) {
  const layer = () => new T.PlaneGeometry(.6,.6,4,4);
  const geometry = mergeGeometries([layer(),layer().translate(.01,0,-.013)]);
  const position = geometry.getAttribute("position");
  const indices = new Uint16Array(position.count*4), weights = new Float32Array(indices.length);
  for (let i=0; i<position.count; i++) {
    const top = position.getY(i)>.001;
    indices[i*4] = top ? 1 : 0;
    weights[i*4] = 1;
  }
  geometry.setAttribute("skinIndex",new T.BufferAttribute(indices,4));
  geometry.setAttribute("skinWeight",new T.BufferAttribute(weights,4));
  const carrier = new T.Group(), root = new T.Bone(), collar = new T.Bone();
  root.add(collar);
  const mesh = new T.SkinnedMesh(geometry,new T.MeshStandardMaterial());
  mesh.add(root);
  carrier.add(mesh);
  scene.add(carrier);
  carrier.updateMatrixWorld(true);
  mesh.bind(new T.Skeleton([root,collar]));
  carrier.position.x=x;
  carrier.updateMatrixWorld(true);
  return {mesh,collar,carrier};
}

function contact(actor,x,y) {
  const ray = new T.Raycaster(new T.Vector3(actor.carrier.position.x+x,y,1),new T.Vector3(0,0,-1));
  return ray.intersectObject(actor.mesh)[0];
}
const named = scene => scene.children.filter(n=>n.name==="Infected impacts · clothing");
const patchPoints = patch => {
  const p = patch.geometry.getAttribute("position"), {count} = patch.geometry.drawRange;
  return Array.from({length:count},(_,i) => new T.Vector3().fromBufferAttribute(p,i));
};

test("the stain wraps only the connected front layer and follows a bent skinned surface", () => {
  const scene = new T.Scene(), stains = createBodyStains(scene);
  const actor = rig(scene);
  const hit = contact(actor,.033,.014);
  assert.ok(hit?.barycoord);
  stains.add(hit,"torso");
  const [patch] = named(scene);
  assert.ok(patch?.visible && patch.receiveShadow);
  const rest = patchPoints(patch);
  assert.ok(rest.length>3);
  assert.ok(rest.every(p=>Math.abs(p.z)<.001));
  actor.collar.rotation.x = .91;
  actor.carrier.position.x = 1.2;
  actor.carrier.updateMatrixWorld(true);
  stains.update();
  const bent = patchPoints(patch);
  assert.equal(bent.length,rest.length);
  assert.ok(bent.some((p,i)=>p.z-rest[i].z>.08));
  assert.ok(bent.every((p,i)=>Math.abs(p.x-rest[i].x-1.2)<.001));
  assert.ok(bent.some(p=>p.z<.001));
});

test("body patches stay private, cap at three hits per actor, and clear on retry", () => {
  const scene = new T.Scene(), stains = createBodyStains(scene);
  const actor = rig(scene), neighbor = rig(scene,1.0);
  assert.equal(contact(neighbor,.02,.02).object,neighbor.mesh);
  stains.add(contact(actor,-.24,-.23),"head");
  stains.add(contact(actor,-.24,-.23),"head");
  assert.equal(named(scene).length,1);
  for (const [x,y] of [[.24,-.23],[-.24,.23],[.24,.23]]) stains.add(contact(actor,x,y),"torso");
  assert.equal(named(scene).length,3);
  stains.add(contact(neighbor,0,0),"head");
  assert.equal(named(scene).length,4);
  const [_,__,___,other] = named(scene);
  assert.ok(patchPoints(other).every(p=>p.x>.68));
  actor.carrier.visible = false;
  stains.update();
  assert.equal(named(scene).filter(p=>p.visible).length,1);
  stains.reset();
  assert.ok(named(scene).every(p=>!p.visible && p.geometry.drawRange.count===0));
  stains.add(contact(neighbor,.02,.02),"head");
  assert.equal(named(scene).filter(p=>p.visible).length,1);
  assert.equal(named(scene).length,4);
});

test("background and unskinned faces cannot acquire a body patch", () => {
  const scene = new T.Scene(), stains = createBodyStains(scene);
  const metal = new T.Mesh(new T.PlaneGeometry(.1,.1),new T.MeshBasicMaterial());
  const ray = new T.Raycaster(new T.Vector3(0,0,1),new T.Vector3(0,0,-1));
  stains.add(ray.intersectObject(metal)[0],"head");
  stains.add(undefined,"torso");
  assert.equal(named(scene).length,0);
});

test("delayed drops leave the moving skinned contact and finish after the limited dose",()=>{
  const scene=new T.Scene(),stains=createBodyStains(scene),actor=rig(scene);
  const hit=contact(actor,.11,.12),start=hit.point.clone(),emitted=[];
  const drip=(at,carry,stage)=>emitted.push({at:at.clone(),carry:carry.clone(),stage});
  stains.add(hit,"torso",2);
  stains.update(.08,drip);assert.equal(emitted.length,0);
  actor.carrier.position.x+=.36;actor.carrier.updateMatrixWorld(true);
  stains.update(.4,drip);
  assert.equal(emitted.length,1);assert.equal(emitted[0].stage,2);
  assert.ok(emitted[0].at.distanceTo(start.add(new T.Vector3(.36,0,0)))<.002);
  assert.ok(emitted[0].carry.x>.8);
  for(let i=0;i<35;i++)stains.update(.2,drip);
  assert.equal(emitted.length,3);
  actor.carrier.position.x+=.5;actor.carrier.updateMatrixWorld(true);
  for(let i=0;i<12;i++)stains.update(1,drip);
  const lining=new T.Group();lining.isSkinnedMesh=true;
  lining.userData.residentWoundLining=true;actor.carrier.add(lining);
  const hitAgain=contact(actor,.11,.12);
  stains.add({...hitAgain,object:lining},"torso",3);
  stains.update(.15,drip);
  assert.equal(emitted.length,4);assert.equal(emitted[3].stage,3);
  const [mesh]=named(scene);
  assert.ok(mesh.userData.stainAge>16 && mesh.userData.stainWetAge<.2);
  assert.ok(emitted[3].at.distanceTo(hitAgain.point)<.002);
  stains.reset();stains.update(1,drip);assert.equal(emitted.length,4);
});
