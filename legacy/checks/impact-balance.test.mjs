import test from "node:test";
import assert from "node:assert/strict";
import { Vector3, Quaternion } from "three";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { makeInfected } from "../src/infected.js";
import { impactBalanceSeconds, infectedState } from "../src/infected-state.js";

const delta = 1/60;
const point = bone => bone.getWorldPosition(new Vector3());
const worldRotation = bone => bone.getWorldQuaternion(new Quaternion()).normalize();
function landmarks(actor) {
  const end = (part, side) => actor.volumes.findLast(v => v.part===part && v.side===side).end;
  return {
    head:actor.volumes.find(v => v.part==="head").bone,
    hips:actor.volumes.find(v => /Hips$|Pelvis$/.test(v.bone.name)).bone,
    leftHand:end("arm","left"), rightHand:end("arm","right"),
    leftFoot:end("leg","left"),rightFoot:end("leg","right"),
  };
}
const base = {speed:0,clipTime:.42};
for (const [i,asset] of infectionRigs.entries()) {
  test("both hands recover after the trunk; the outboard wrist carries most of the load on rig "+i, () => {
    for(const side of [-1,1]) {
      const actor=makeInfected(asset,i),raw=makeInfected(asset,i);
      const a=landmarks(actor),b=landmarks(raw);
      for(const unit of [actor,raw]) {
        unit.update(0,{...base,hydrate:true});
        unit.hit(new Vector3(-side*.4,0,-1),"torso");
      }
      const first = side===1?"leftHand":"rightHand", other=side===1?"rightHand":"leftHand";
      for(let k=0;k<=34;k++){
        const t=k*delta;
        actor.update(delta,base);
        // Explicitly clearing the host's record removes the recovery layer while
        // preserving the existing hit impulse and playing precisely the same clip.
        raw.update(delta,{...base,balance:null});
        const drift=key=>point(a[key]).distanceTo(point(b[key]));
        for(const key of ["hips","leftFoot","rightFoot"]) assert(drift(key)<1e-7);
        if(k===8) assert(drift("head")>.035);
        if(k===13) assert(worldRotation(a.head).angleTo(worldRotation(b.head))>.13);
        if(k===21) {
          const lateral=(point(a[first]).x-point(b[first]).x)*side;
          assert(lateral>.085,"the supporting hand must reach out, away from the chest");
          assert(drift(first)>.18 && drift(first)>drift(other)*2.5);
          assert(drift("head")<.002);
        }
        if(t>=impactBalanceSeconds) {
          for(const key of Object.keys(a)) assert(drift(key)<1e-7);
          assert(worldRotation(a.head).angleTo(worldRotation(b.head))<1e-6);
        }
      }
    }
  });

  test("a recovering host and a freshly hydrated guest share the same upper-body pose on rig "+i,() => {
    const side=1, record={at:16,side,part:"head"};
    const host=makeInfected(asset,i),guest=makeInfected(asset,i);
    const e={hp:2,speed:0,attack:0,balance:record};
    const a=landmarks(host),b=landmarks(guest);
    const frame=age=>({...infectedState(e,record.at+age),...base,poseTime:record.at+age});
    host.update(0,{...frame(0),hydrate:true});
    host.hit(new Vector3(-.4,0,-1),"head");
    // Use the identical source pose on both copies. The headless hit volumes are updated by makeInfected.
    for(const age of [.13,.27,.39]){
      host.update(0,frame(age));
      guest.reset();guest.update(0,{...frame(age),hydrate:true});
      for(const key of Object.keys(a)) assert(point(a[key]).distanceTo(point(b[key]))<1e-6,key);
      assert(worldRotation(a.head).angleTo(worldRotation(b.head))<1e-6);
      assert(host.volumes[0].pos.distanceTo(guest.volumes[0].pos)<1e-6);
    }
    guest.reset();
    guest.update(0,{...base,hydrate:true});
    const unhurt=makeInfected(asset,i);
    unhurt.update(0,{...base,hydrate:true});
    for(const [key,bone] of Object.entries(landmarks(unhurt))) assert(point(bone).distanceTo(point(b[key]))<1e-6);
  });

  test("death and committed attacks release the recovery layer on rig "+i,()=>{
    // At .39 the initial shock has ended, while a living wrist would still be returning.
    for (const action of [{down:true,fallAge:.25},{attacking:true,attackLength:.64,attackRemaining:.34}]){
      const upset=makeInfected(asset,i),control=makeInfected(asset,i);
      for(const rig of [upset,control])rig.update(0,{...base,hydrate:true});
      for(const [j,rig] of [upset,control].entries())rig.update(0,{...base,...action,hydrate:true,poseTime:.39,
        balance:j===0?{at:0,side:1,part:"torso"}:null});
      const a=landmarks(upset),b=landmarks(control);
      for(const key of Object.keys(a)) assert(point(a[key]).distanceTo(point(b[key]))<1e-6,key);
    }
  });
}
