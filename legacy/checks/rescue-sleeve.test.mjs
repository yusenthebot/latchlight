import assert from "node:assert/strict";
import test from "node:test";
import {Group,PerspectiveCamera,Quaternion,Raycaster,Vector2,Vector3} from "three/webgpu";
import {geometryGLTF} from "../tools/infected-rigs.mjs";
import {createAvatar} from "../src/avatar.js";

globalThis.document??={createElement:()=>({getContext:()=>({
  createRadialGradient:()=>({addColorStop(){}}),fillRect(){},
})})};
const operator=await geometryGLTF("units/operator.glb");
const helperState={x:3.05,z:-4.784,heading:Math.atan2(.07,-.836),vx:0,vz:0,slot:1,
  helping:true,assistSeconds:.66,hitEvent:0,fireEvent:0};
const make=sleeveOnly=>createAvatar(operator,new Group(),null,{sleeveOnly});
const settle=(a,s)=>{
  a.reset(s.heading);
  for(let i=0;i<40;i++)a.update(1/60,s);
};
const bone=(a,n)=>a.root.getObjectByName(n);
function blockedSamples(a,camera,point){
  const meshes=[];a.root.traverseVisible(m=>{if(m.isSkinnedMesh){m.computeBoundingSphere();meshes.push(m);}});
  const ray=new Raycaster(),center=point.clone().project(camera),uv=new Vector2();
  let hits=0;
  for(let iy=-2;iy<=2;iy++)for(let ix=-2;ix<=2;ix++){
    // A small patch centred on the actual projected guide, in NDC.
    uv.set(center.x+ix*.02,center.y+iy*.035);
    ray.setFromCamera(uv,camera);ray.far=camera.position.distanceTo(point);
    if(ray.intersectObjects(meshes,false).length)hits++;
  }
  return hits;
}
test("only the first-person recovery sleeve reaches the near shoulder and clears the survivor's helmet",()=>{
  const old=make(true),local=make(true),patient=make(false);
  const patientState={x:3.12,z:-5.62,heading:0,vx:0,vz:0,slot:1,down:true,prone:true,
    aid:.66,fireEvent:0,hitEvent:0};
  settle(patient,patientState);
  const cap=()=>bone(patient,"Head").localToWorld(new Vector3(0,.218,0));
  // Relative angle measured in the cooperative stockroom clip. Match the
  // actual settled patient rotation, rather than centring his helmet by fiat.
  const target=new Vector3(2.6005,.52164,-5.6543);
  let rel=cap();
  patientState.heading=Math.atan2(target.x-patientState.x,target.z-patientState.z)-
    Math.atan2(rel.x-patientState.x,rel.z-patientState.z);
  settle(patient,patientState);rel=cap();
  assert(rel.distanceTo(target)<.012);
  const eye=new Vector3(helperState.x,1.07,helperState.z);
  const gaze=target.clone().sub(new Vector3(eye.x,1.6,eye.z));
  const contact=patient.rescueGripPoint(new Vector3(),eye);
  assert.equal(patient.fitRescueSleeve,undefined);
  for(const pitch of [-.45,-.67,-.834,-1.04]){
    const camera=new PerspectiveCamera(76,16/9,.055,70);
    camera.position.copy(eye);camera.rotation.set(pitch,Math.atan2(-gaze.x,-gaze.z),0,"YXZ");camera.updateMatrixWorld();
    settle(old,helperState);settle(local,helperState);
    const hand=bone(local,"LeftHand"),orientation=hand.getWorldQuaternion(new Quaternion()).normalize();
    const originalSize=hand.getWorldScale(new Vector3());
    const before=blockedSamples(local,camera,rel);
    local.fitRescueSleeve(camera,contact);
    assert(before>=8,`reference upper arm covers the helmet at pitch ${pitch}`);
    assert.equal(blockedSamples(local,camera,rel),0,`clear helmet at pitch ${pitch}`);
    assert(hand.getWorldPosition(new Vector3()).distanceTo(contact)<1e-6);
    assert(hand.getWorldQuaternion(new Quaternion()).normalize().angleTo(orientation)<1e-5);
    assert(hand.getWorldScale(new Vector3()).distanceTo(originalSize)<1e-6);
    const shoulder=bone(local,"LeftArm").getWorldPosition(new Vector3()).project(camera);
    assert(shoulder.y< -1);
    // Releasing E restores every joint before normal animation/next task.
    const standing={...helperState,helping:false,assistSeconds:0};
    old.update(1/60,standing);local.update(1/60,standing);
    for(const joint of ["LeftArm","LeftForeArm","LeftHand"]){
      const x=bone(old,joint).getWorldPosition(new Vector3()),y=bone(local,joint).getWorldPosition(new Vector3());
      assert(x.distanceTo(y)<1e-6);
    }
  }
});

test("the glove follows the patient throughout the full lift, including the slow beginning",()=>{
  const medic=make(true),patient=make(false),dt=1/60;
  const m={...helperState,z:-4.708,heading:Math.atan2(.07,-.912)};
  const p={x:3.12,z:-5.62,heading:-.077,vx:0,vz:0,slot:1,down:true,prone:true,
    fireEvent:0,hitEvent:0,aid:0};
  const camera=new PerspectiveCamera(76,16/9,.055,70);
  camera.position.set(m.x,1.07,m.z);camera.rotation.set(-.8,.445,0,"YXZ");camera.updateMatrixWorld();
  settle(patient,p);medic.reset(m.heading);
  let grip,palm;
  for(let i=1;i<=118;i++){
    const aid=i*dt;
    patient.update(dt,{...p,aid});medic.update(dt,{...m,assistSeconds:aid});
    const target=patient.rescueGripPoint(new Vector3(),camera.position);
    medic.fitRescueSleeve(camera,target);
    const hand=medic.workingPalm(new Vector3());
    assert(bone(medic,"LeftHand").getWorldPosition(new Vector3()).distanceTo(target)<1e-5);
    if(i===28){grip=target;palm=hand;}
    if(i===70){assert(target.distanceTo(grip)<.005 && hand.distanceTo(palm)<.006);}
    if(i===106){assert(target.y-grip.y>.03 && hand.y-palm.y>.03);}
    if(i===118){assert(target.y-grip.y>.037 && hand.y-palm.y>.044);}
  }
});
