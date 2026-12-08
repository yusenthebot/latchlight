import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three/webgpu";
import { geometryGLTF } from "../tools/infected-rigs.mjs";
import { rifleSockets } from "../src/rifle-sockets.js";

test("the animated rifle emits from its forward rim throughout the authored shot and walk clips",async()=>{
  const rig=await geometryGLTF("longarm/field.glb"), root=rig.scene;
  root.updateMatrixWorld(true);root.matrixAutoUpdate=false;
  root.matrix.copy(rig.cameras[0].matrixWorld).invert();
  const mixer=new T.AnimationMixer(root);
  const idle=mixer.clipAction(rig.animations.find(c=>c.name==="Idle")).play();
  mixer.update(0);root.updateMatrixWorld(true);
  const mesh=root.getObjectByName("Ak"),v=new T.Vector3(),muzzle=new T.Vector3(),port=new T.Vector3(),dir=new T.Vector3();
  const positions=mesh.geometry.attributes.position.clone();
  mesh.skeleton.update();
  for(let i=0;i<positions.count;i++){
    mesh.getVertexPosition(i,v).applyMatrix4(mesh.matrixWorld);
    positions.setXYZ(i,v.x,v.y,v.z);
  }
  const bounds=new T.Box3().setFromBufferAttribute(positions), rim=[];
  for(let i=0;i<positions.count;i++)if(positions.getZ(i)<bounds.min.z+.004)rim.push(i);
  const measure=rifleSockets(root.getObjectByName("PBody"),root.getObjectByName("Rif"),positions,bounds);
  idle.stop();
  for(const name of ["Shot","Walk"]){
    const action=mixer.clipAction(rig.animations.find(c=>c.name===name)).reset().play();
    for(const step of [.016,.035,.054,.034]){
      mixer.update(step);root.updateMatrixWorld(true);mesh.skeleton.update();
      measure(muzzle,port,dir);
      const ring=new T.Box3();
      for(const i of rim)ring.expandByPoint(mesh.getVertexPosition(i,v).applyMatrix4(mesh.matrixWorld));
      assert.ok(ring.getCenter(v).distanceTo(muzzle)<.01,name+" grips retain the muzzle position");
      assert.ok(muzzle.z<port.z-.4 && dir.z<-.89,name+" points into the scene");
    }
    action.stop();
  }
});

test("static bind nodes inherit changes before the renderer visits the carrier",()=>{
  const carrier = new T.Group(), bind = new T.Group(), receiver = new T.Group(), bolt = new T.Group();
  carrier.add(bind); bind.add(receiver,bolt);
  bind.matrixAutoUpdate = false;
  bind.matrix.makeTranslation(0,-.2,-.25);
  carrier.updateMatrixWorld(true);
  const vertices = new T.Float32BufferAttribute([0,-.2,-1,.02,-.22,-1,0,-.2,0],3);
  const bounds = new T.Box3().setFromBufferAttribute(vertices);
  const measure = rifleSockets(receiver,bolt,vertices,bounds);
  const a = Array.from({length:5},()=>new T.Vector3());
  const b = a.map(v=>v.clone());
  measure(...a);
  carrier.position.set(.25,.1,.05);
  carrier.rotation.y=.34;
  measure(...b);
  for(const i of [0,1,3,4]) assert.ok(a[i].applyMatrix4(carrier.matrixWorld).distanceTo(b[i])<1e-9);
  assert.ok(a[2].transformDirection(carrier.matrixWorld).distanceTo(b[2])<1e-9);
});
