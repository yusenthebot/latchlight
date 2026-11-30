import test from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { makeInfected } from "../src/infected.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

for (const [kind, rig] of infectionRigs.entries()) {
  test("the swipe loads its rear leg, lands before contact and recovers on rig "+kind, () => {
    const actor = makeInfected(rig,kind);
    const lead = kind === 0 ? "left" : "right";
    const across = kind === 0 ? 1 : -1;
    const end = (part,side) => actor.volumes.findLast(v=>v.part===part && v.side===side).end;
    const pelvis = actor.volumes.find(v=>v.part==="torso" && /Hips$|Pelvis$/.test(v.bone.name)).bone;
    const markers = {pelvis,lead:end("leg",lead),rear:end("leg",kind === 0 ? "right" : "left"),
      wrist:end("arm",lead)};
    const clip = rig.clips.find(c=>c.name==="attack");
    assert(Math.abs(clip.duration-.64)<1e-6);
    const pose = t => {
      actor.update(0,{speed:0,attacking:true,attackLength:.64,attackRemaining:.64-t,
        hydrate:true,clipTime:t/.64*clip.duration});
      return Object.fromEntries(Object.entries(markers).map(([key,bone])=>[key,bone.getWorldPosition(new Vector3())]));
    };
    const initial=pose(0), lift=pose(.20), land=pose(.315), contact=pose(.36), hold=pose(.42), back=pose(.54);
    assert(initial.pelvis.y-lift.pelvis.y>.060);
    assert((initial.pelvis.x-lift.pelvis.x)*across>.020);
    assert(lift.lead.y-initial.lead.y>.048);
    assert(land.lead.distanceTo(contact.lead)<.006);
    assert(contact.lead.z-initial.lead.z>.12 && contact.lead.z-initial.lead.z<.19);
    assert(contact.lead.distanceTo(hold.lead)<.005);
    assert(contact.pelvis.z-lift.pelvis.z>.115);
    assert((contact.pelvis.x-lift.pelvis.x)*across>.060);
    assert(contact.wrist.z>.81 && contact.wrist.z<=.93);
    assert(contact.wrist.z-land.wrist.z>.1);
    assert(hold.pelvis.z-initial.pelvis.z>.085);
    assert(back.lead.y-initial.lead.y>.029);
    for(let frame=0;frame<=64;frame++){
      const sample=pose(frame/100);
      assert(sample.rear.distanceTo(initial.rear)<.0045,"support shoe slid");
      assert(sample.lead.y>=initial.lead.y-.0045,"lead shoe penetrated its original floor");
    }
    const recovered=pose(.64);
    for(const key of Object.keys(markers))assert(recovered[key].distanceTo(initial[key])<1e-5);
  });
}

for (const [kind,rig] of infectionRigs.entries()) {
  test("the weight lands once on the real lead shoe at campaign and solo speeds on rig "+kind,()=>{
    for(const length of [.64,.94,1.12]){
      const actor=makeInfected(rig,kind), sounds=[];
      const lead=kind===0 ? "left" : "right";
      const shoe=actor.volumes.findLast(v=>v.part==="leg" && v.side===lead).end;
      const initialDelay=.315/.64*length;
      let t=0;
      const audible=(point,take,weight)=>{
        sounds.push(t);
        assert.equal(take%2,kind);assert(weight<.45 && weight>.2);
        assert(point.distanceTo(shoe.getWorldPosition(new Vector3()))<1e-7);
      };
      actor.update(0,{speed:0,hydrate:true});
      for(let i=0;t<=length;i++){
        t=i/60;
        actor.update(1/60,{speed:0,attacking:true,attackLength:length,
          attackRemaining:length-t,clipTime:t/length*.64,poseAge:0},audible);
      }
      assert.equal(sounds.length,1);assert(sounds[0]>=initialDelay && sounds[0]<initialDelay+.018);
    }
  });
}

test("a late join, rewind, paused sound, sleeping worker, cancelled attack or reset never replays a shoe",()=>{
  const actor=makeInfected(infectionRigs[0],0);
  let landings=0;
  const cue=()=>landings++;
  function sample(phase,extra={},onStep=cue){
    actor.update(1/60,{speed:0,attacking:true,attackLength:.64,attackRemaining:(1-phase)*.64,
      clipTime:phase*.64,poseAge:0,...extra},onStep);
  }
  sample(.58,{hydrate:true});sample(.47);sample(.51);assert.equal(landings,0);
  sample(.25,{attacking:false});sample(.05);sample(.73);assert.equal(landings,0);
  sample(.0,{attacking:false});sample(.43);sample(.47);sample(.505,{},null);sample(.527);
  assert.equal(landings,0);
  sample(.0,{attacking:false});sample(.42);sample(.47,{sleeping:true});sample(.505);
  assert.equal(landings,0);
  sample(.0,{attacking:false});sample(.43);sample(.47);sample(.51,{attacking:false});
  sample(.55,{down:true,attacking:false});actor.reset();sample(.60,{hydrate:true});assert.equal(landings,0);
  sample(.0,{attacking:false});sample(.43);sample(.48);sample(.507);sample(.47);sample(.51);sample(.475,{hydrate:true});sample(.505);
  assert.equal(landings,1);
});
