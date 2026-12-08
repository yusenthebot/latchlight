import test from "node:test";
import assert from "node:assert/strict";
import {Quaternion,Vector3} from "three/webgpu";
import {infectionRigs} from "../tools/infected-rigs.mjs";
import {makeInfected} from "../src/infected.js";

const names=["Index","Middle","Ring","Pinky"];
function observe(actor,kind,side) {
  const prefix=side===1 ? "Left" : "Right", short=side===1 ? "L" : "R";
  const name=(name,digit,n)=>kind===0 ? prefix+"Hand"+name+n : "Base_Human"+short+"ArmDigit"+(digit+2)+n;
  const palm=actor.root.getObjectByName(kind===0 ? prefix+"Hand" : "Base_Human"+short+"ArmPalm");
  const tips=names.map((namePart,digit)=>{
    const tip=actor.root.getObjectByName(name(namePart,digit,3));
    const dir=tip.getWorldPosition(new Vector3()).sub(tip.parent.getWorldPosition(new Vector3())).normalize();
    let best,furthest=-Infinity;
    actor.root.traverse(mesh=>{
      if(!mesh.isSkinnedMesh) return;
      const joint=mesh.skeleton.bones.indexOf(tip);
      if(joint<0)return;
      const {skinWeight,skinIndex}=mesh.geometry.attributes;
      const v=new Vector3();
      for(let i=0;i<skinWeight.count;i++) {
        let distal=false;
        for(let k=0;k<4;k++)if(skinIndex.getComponent(i,k)===joint && skinWeight.getComponent(i,k)>.28) distal=true;
        if(!distal)continue;
        mesh.getVertexPosition(i,v).applyMatrix4(mesh.matrixWorld);
        const score=dir.dot(v);
        if(score>furthest){furthest=score;best={mesh,i};}
      }
    });
    assert.ok(best,"weighted fingertip "+tip.name);
    return best;
  });
  const wrist=new Vector3(),q=new Quaternion();
  return ()=>{
    palm.getWorldPosition(wrist);
    palm.getWorldQuaternion(q).invert();
    return tips.map(({mesh,i})=>mesh.getVertexPosition(i,new Vector3()).applyMatrix4(mesh.matrixWorld).sub(wrist).applyQuaternion(q));
  };
}
for(const kind of [0,1]) {
  test("a running and attacking "+["factory worker","mill worker"][kind]+" articulates the actual weighted fingertips",()=>{
    const active=makeInfected(infectionRigs[kind],kind),old=makeInfected(infectionRigs[kind],kind);
    const lead=kind===0 ? 1 : -1;
    const read=observe(active,kind,lead),before=observe(old,kind,lead);
    const sample=(clip,phase,extra={})=>{
      const length=infectionRigs[kind].clips.find(c=>c.name===clip).duration;
      const state={speed:clip==="run"?2.35:0,attacking:clip==="attack",attackLength:.64,
        attackRemaining:.64*(1-phase),poseTime:phase*length,clipTime:phase*length,hydrate:true,...extra};
      active.update(0,state);
      old.update(0,{...state,fingerMotion:false});
      const current=read(),previous=before();
      const distances=current.map((p,i)=>p.distanceTo(previous[i]));
      // Hit capsules terminate at the wrist; fingers must leave the original hit pose intact.
      for(let i=0;i<active.volumes.length;i++) {
        const a=active.volumes[i].bone.getWorldPosition(new Vector3());
        const b=old.volumes[i].bone.getWorldPosition(new Vector3());
        assert.ok(a.distanceTo(b)<1e-7);
      }
      return {current,previous,distances};
    };
    const open=sample("attack",.45),closed=sample("attack",.735),run=sample("run",.52);
    const motions=closed.current.map((p,i)=>p.distanceTo(open.current[i]));
    const span=sample=>sample.current[0].distanceTo(sample.current[3]);
    assert.ok(span(open)-span(closed)>.055);
    assert.ok(closed.current.every(v=>v.length()>.095));
    assert.ok(motions.every(n=>n>.025));
    assert.ok(closed.distances.every(n=>n>.02));
    assert.ok(run.distances.some(n=>n>.004));
    assert.ok(sample("attack",1).distances.every(n=>n<1e-6));
    assert.ok(sample("attack",.7,{dazzled:true}).distances.every(n=>n<1e-6));
    const final=sample("attack",.735).current;
    const length=infectionRigs[kind].clips.find(c=>c.name==="attack").duration;
    const at=.735*length;
    const blend={at,duration:.13,to:"death",from:[{key:"attack",time:at,rate:length/.64,weight:1}]};
    for (const age of [0,.065,.13]) {
      const fall={speed:0,down:true,fallAge:age,poseTime:at+age,hydrate:true,clipBlend:blend};
      active.update(0,fall);old.update(0,{...fall,fingerMotion:false});
      const current=read(),rest=before();
      if(age===0) assert.ok(current.every((v,i)=>v.distanceTo(final[i])<.001),"The grip jumped on the lethal frame");
      if(age===.065) assert.ok(current.some((v,i)=>v.distanceTo(rest[i])>.001),"Outgoing grip was dropped before the fall blended");
      if(age===.13) assert.ok(current.every((v,i)=>v.distanceTo(rest[i])<1e-6));
    }
    active.reset();old.reset();
    const hydrated=sample("attack",.735).current;
    assert.ok(hydrated.every((p,i)=>p.distanceTo(final[i])<1e-6));
    assert.ok(sample("run",.3,{sleeping:true}).distances.every(n=>n<1e-6));
    assert.ok(sample("run",.3,{entrySide:1,entryAge:.4}).distances.every(n=>n<1e-6));
    assert.ok(sample("run",.3,{entrySide:1,entryAge:3}).distances.some(n=>n>.004));
    active.reset();old.reset();
    assert.ok(sample("idle",.25).distances.every(n=>n<1e-6));
  });
}
