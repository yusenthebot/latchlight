import assert from "node:assert/strict";
import test from "node:test";
import {Group,Vector3,Quaternion} from "three";
import {createAvatar} from "../src/avatar.js";
import {geometryGLTF} from "../tools/infected-rigs.mjs";

// The real operator rig needs only a gradient canvas for its ground shadow.
globalThis.document??={createElement:()=>({getContext:()=>({createRadialGradient:()=>({addColorStop(){}}),fillRect(){}})})};
const asset=await geometryGLTF("units/operator.glb");
const dt=1/60;
const state={x:2,y:.2,z:-3,heading:.72,vx:0,vz:0,crouched:true,pitch:.08,fireEvent:0,hitEvent:0};
const create=()=>createAvatar(asset,new Group(),new Group());
const point=(a,n)=>a.root.getObjectByName(n).getWorldPosition(new Vector3());
const angle=(a,n)=>a.root.getObjectByName(n).getWorldQuaternion(new Quaternion()).normalize();
function compareArms(a,b){
  for(const n of ["LeftHand","LeftArm","LeftForeArm","RightHand","Spine2"]) {
    assert(point(a,n).distanceTo(point(b,n))<1e-6,n+" position");
    assert(angle(a,n).angleTo(angle(b,n))<1e-6,n+" rotation");
  }
}
for(const slot of [0,1]) {
  test("the raised support glove clears the shoulder while the weapon and primary hand keep their pose, slot "+slot,()=>{
    for(const crouched of [false,true]){
      const base=create(),gesture=create(),s={...state,slot,crouched};
      for(let frame=0;frame<36;frame++)for(const a of [base,gesture])a.update(dt,s);
      let last=null;
      for(let frame=0;frame<55;frame++){
        const age=frame*dt;
        base.update(dt,s);gesture.update(dt,{...s,holdAckAge:age});
        const hand=point(gesture,"LeftHand"),shoulder=point(gesture,"LeftArm"),palm=gesture.workingPalm(new Vector3());
        assert(gesture.muzzle(new Vector3()).distanceTo(base.muzzle(new Vector3()))<1e-6);
        assert(point(gesture,"RightHand").distanceTo(point(base,"RightHand"))<1e-6);
        if(age>=.27 && age<.45){
          const span=gesture.root.worldToLocal(hand.clone()).sub(gesture.root.worldToLocal(shoulder.clone()));
          assert(span.x>.15 && span.y>.025 && span.z>.15,"the wrist clears the shoulder");
          assert(palm.y>shoulder.y+.075&&palm.y>hand.y+.035,"the glove points upwards");
          assert(point(gesture,"LeftForeArm").y<hand.y-.1,"the elbow stays below its hand");
        }
        if(last) assert(hand.distanceTo(last)<.085,"continuous shoulder lift");
        if(age>=.82)compareArms(base,gesture);
        last=hand;
      }
    }
  });
  test("higher priority actions cancel the acknowledgement without restarting the same order, slot "+slot,()=>{
    for(const interruption of [{reload:1},{reloadProgress:.35},{fireEvent:1},{hitEvent:1},{helping:true},
      {takingPack:true,handlePoint:new Vector3(2,1,-2.6)},{down:true,fallSide:1}]){
      const base=create(),gesture=create(),s={...state,slot};
      for(let frame=0;frame<26;frame++){
        const age=frame*dt, action=frame===16?interruption:{};
        const persistent={fireEvent:interruption.fireEvent&&frame>=16?1:0,hitEvent:interruption.hitEvent&&frame>=16?1:0};
        base.update(dt,{...s,...persistent,...action});gesture.update(dt,{...s,...persistent,...action,holdAckAge:age});
        if(frame>=16)compareArms(base,gesture);
      }
    }
    const owner=create(),newOwner=create();
    for(let frame=0;frame<24;frame++){
      const s={...state,slot};owner.update(dt,{...s,holdAckAge:frame<19?frame*dt:undefined});newOwner.update(dt,s);
      if(frame>=19)compareArms(owner,newOwner);
    }
  });
}
