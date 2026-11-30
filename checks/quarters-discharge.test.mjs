import assert from "node:assert/strict";
import test from "node:test";
import {BoxGeometry, Matrix4, Mesh, MeshBasicMaterial, Scene, Texture, Vector3} from "three/webgpu";
import {createDischarge} from "../src/quarters-discharge.js";

const eye = new Vector3(0,1.6,.7), muzzle = new Vector3(.1,1.5,0), bore = new Vector3(0,0,-1);
function setup(walls=[]) {
  const scene = new Scene();
  const fx = createDischarge(scene,{colliders:walls},new Texture(),()=>.25);
  return {fx, cloud:scene.getObjectByName("Quarters · suspended discharge")};
}
function centers(cloud) {
  return Array.from({length:cloud.count},(_,i)=>{
    const matrix = new Matrix4();
    cloud.getMatrixAt(i,matrix);
    return new Vector3().setFromMatrixPosition(matrix);
  });
}
test("a shot presents two different density sequences in the room, including a lingering plume",()=>{
  const {fx,cloud} = setup();
  fx.fire(muzzle,bore);
  fx.update(.045,eye);
  assert.equal(cloud.count,2);
  const phase = cloud.geometry.getAttribute("smokePhase");
  assert.deepEqual([phase.getX(0)<32,phase.getX(1)<32].sort(),[false,true]);
  const firstCenters = centers(cloud);
  fx.update(0,new Vector3(1,1.5,.6));
  for (const pos of centers(cloud)) assert.ok(firstCenters.some(prior=>prior.distanceTo(pos)<.00001));
  fx.update(.30,eye);
  assert.equal(cloud.count,1);
  assert.ok(phase.getX(0)>=32 && phase.getZ(0)>0);
  assert.ok(cloud.receiveShadow && cloud.material.lights && cloud.material.depthTest);
  fx.update(1.4,eye);
  assert.equal(cloud.visible,false);
});
test("a close partition turns the fast lobe upward and clips the occupied side of the wall",()=>{
  const wall = new Mesh(new BoxGeometry(1,2,.06),new MeshBasicMaterial());
  wall.position.set(0,1.45,-.25);
  wall.updateMatrixWorld();
  const blocked = setup([wall]), clear = setup();
  for (const {fx} of [blocked,clear]) {
    fx.fire(muzzle,bore);
    for(let i=0;i<10;i++) fx.update(.016,eye);
  }
  assert.ok(centers(clear.cloud).some(p=>p.z<-.34));
  const close = centers(blocked.cloud);
  assert.ok(close.every(p=>p.z>-.22));
  assert.ok(close.some(p=>p.y>1.52));
  const clipping = blocked.cloud.geometry.getAttribute("smokeWall");
  assert.equal(clipping.getZ(0),1);
  assert.ok(Math.abs(clipping.getW(0)-.22)<.001);
});
test("sustained fire reuses the same draw, and a fresh run starts in clear air",()=>{
  const {fx,cloud} = setup();
  for(let i=0;i<24;i++) { fx.fire(muzzle,bore); fx.update(.016,eye); }
  assert.ok(cloud.count>=7 && cloud.count<=24);
  fx.reset();
  fx.update(.016,eye);
  assert.equal(cloud.visible,false);
  assert.equal(cloud.count,0);
});
