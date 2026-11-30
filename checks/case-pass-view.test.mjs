import assert from "node:assert/strict";
import test from "node:test";
import {Box3,Group,PerspectiveCamera,Vector3} from "three/webgpu";
import {geometryGLTF} from "../tools/infected-rigs.mjs";
import {createAvatar} from "../src/avatar.js";
import {casePassView,prepareCaseHandle} from "../src/case-pass-view.js";
import {caseHandPose} from "../src/case-roller.js";

globalThis.document??={createElement:()=>({getContext:()=>({createRadialGradient:()=>({addColorStop(){}}),fillRect(){}})})};
const model=(await geometryGLTF("props/metal_toolbox/metal_toolbox.gltf")).scene;
const original=new Box3().setFromObject(model),center=original.getCenter(new Vector3());
const s=.38/(original.max.y-original.min.y);
model.scale.setScalar(s);
model.position.set(-center.x*s,-original.min.y*s,-center.z*s);
const grips=prepareCaseHandle(model), box=new Group();
box.add(model);
const operator=await geometryGLTF("units/operator.glb");
const from={id:0,x:3.2,z:-4.0,yaw:0,hp:100,slot:1,vx:0,vz:0,hitEvent:0,fireEvent:0};
const to={...from,id:1,z:-5.0,yaw:Math.PI};
const state=(offering,accepting,progress,carrier=0)=>({epoch:1,stage:"deliver",cargo:{carrier,pass:{from:0,to:1,offering,accepting,progress}}});
const finish=(carrier=1)=>({epoch:1,stage:"deliver",cargo:{carrier}});
function place(p) {
  box.position.set(p.x,p.y,p.z);
  box.rotation.y=p.yaw;
  box.updateMatrixWorld(true);
}
const v=new Vector3();
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);

test("two palms meet distinct ends of the original toolbox handle",()=>{
  const animator=casePassView(grips);
  const middle=animator.update(state(true,true,.76),from,to,1/60);
  place(middle);
  for(const [seat,name] of [[0,"Case offering grip"],[1,"Case receiving grip"]]){
    const target=animator.hand(seat);
    assert.equal(target.weight,1);
    assert.ok(target.point.distanceTo(model.getObjectByName(name).getWorldPosition(v))<1e-6);
  }
  assert.ok(animator.hand(0).point.distanceTo(animator.hand(1).point)>.095);
});

test("a receiver can reach without moving the box; cancelling settles at the original owner's hip",()=>{
  const animator=casePassView(grips), carry=caseHandPose(from);
  for(let i=0;i<20;i++) {
    assert.ok(dist(carry,animator.update(state(false,true,0),from,to,1/60))<1e-6);
    assert.equal(animator.hand(0),null);
  }
  for(let i=0;i<18;i++) animator.update(state(true,true,i/30),from,to,1/60);
  let p={...animator.update(state(true,true,.6),from,to,1/60)};
  for(let i=0;i<22;i++) {
    const next=animator.update(finish(0),from,to,1/60)??carry;
    assert.ok(dist(p,next)<.085); p={...next};
  }
  assert.ok(dist(p,carry)<1e-6);
  assert.equal(animator.hand(0),null);
});

test("a completed transfer travels to the new hip; late joins and other tasks resume immediately",()=>{
  const animator=casePassView(grips);
  let p={...animator.update(state(true,true,.83),from,to,0)};
  const end=caseHandPose(to);
  for(let i=0;i<23;i++) {
    const next=animator.update(finish(),from,to,1/60)??end;
    assert.ok(dist(p,next)<.085);
    p={...next};
  }
  assert.ok(dist(p,end)<1e-6);
  assert.equal(casePassView(grips).update(finish(),from,to,1/60),null);
  animator.update(state(true,true,.5),from,to,1/60);
  assert.equal(animator.update({...finish(0),stage:"egress"},from,to,1/60),null);
  assert.equal(animator.hand(1),null);
});

test("releasing one key while the other stays held unwinds the partial offer",()=>{
  const animator=casePassView(grips);
  let last={...animator.update(state(true,true,.88),from,to,1/60)};
  for(let i=0;i<36;i++) {
    const next=animator.update(state(false,true,0),from,to,1/60);
    assert.ok(dist(last,next)<.11);
    last={...next};
  }
  assert.ok(dist(last,caseHandPose(from))<.003);
});

test("native standing and crouching palms reach the real bail across the legal range",()=>{
  for (const separation of [.8,1,1.2,1.34]) {
    for (const stances of [[false,false],[true,true],[false,true],[true,false]]) {
      const crew = [from,to].map((person,i)=>({...person,z:from.z-i*separation,
        crouch:stances[i],crouched:stances[i]}));
      const animator=casePassView(grips);
      animator.update(state(true,true,.8),...crew,1/60);
      for(const person of crew) {
        const contact=animator.hand(person.id);
        for(const own of [false,true]) {
          const actor=createAvatar(operator,new Group(),null,{sleeveOnly:own});
          actor.reset(contact.heading);
          for(let i=0;i<12;i++) actor.update(1/60,{...person,heading:contact.heading,casePassGrip:contact});
          const palm=actor.workingPalm(new Vector3());
          const error=palm.distanceTo(contact.point);
          assert.ok(error<.001, JSON.stringify({separation,stances,id:person.id,own,error}));
          if(own) {
            const cam=new PerspectiveCamera(76,16/9,.055,70);
            cam.position.set(person.x,person.crouched ? 1.07 : 1.6,person.z);
            cam.lookAt(contact.point);cam.updateMatrixWorld();
            actor.fitCaseSleeve(cam);
            assert.ok(actor.workingPalm(v).distanceTo(palm)<1e-5);
          }
        }
      }
    }
  }
});
