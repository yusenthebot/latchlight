import test from "node:test";
import assert from "node:assert/strict";
import { Quaternion, Vector3 } from "three";
import { makeInfected } from "../src/infected.js";
import { infectedState } from "../src/infected-state.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { soundCaption } from "../src/sound-captions.js";
import { englishHud } from "../src/hud-english.js";
import { interruptYardAnswer } from "../src/campaign-view.js";
import { FieldAudio } from "../src/audio.js";

for (const id of [3,4,5]) {
  test("reserve "+id+" raises its head before unfolding, keeping both boots planted",()=>{
    const rig=infectionRigs[id===4 ? 1 : 0], worker=makeInfected(rig,id);
    const skull=worker.volumes.find(v=>v.part==="head").bone;
    const shoes=worker.volumes.filter(v=>v.part==="leg" && v.end.name.endsWith("Foot"));
    function sample(at) {
      const state=infectedState({id,hp:4,speed:0,sleeping:true,yardLurker:true,yardStirAt:5},5+at);
      worker.update(0,{...state,hydrate:true,clipTime:.4});
      return {head:skull.getWorldPosition(new Vector3()),orientation:skull.getWorldQuaternion(new Quaternion()),
        shoes:shoes.map(v=>v.end.getWorldPosition(new Vector3()))};
    }
    const rest=sample(-.1), attend=sample(.22), ready=sample(1.72);
    assert(attend.orientation.angleTo(rest.orientation)>.05);
    assert(ready.head.y-rest.head.y>.25);
    assert.equal(shoes.length,2);
    ready.shoes.forEach((p,i)=>assert(p.distanceTo(rest.shoes[i])<.004));
    const late=sample(.8); const clone=sample(.8);
    assert(late.head.distanceTo(clone.head)<1e-6);
  });
}
test("the chain and answering worker have separate sources and bilingual captions",()=>{
  const audio=new FieldAudio(); audio.listener(106.5,5,0,1.6);
  const takes=[];audio.sample=(...args)=>takes.push(args);
  const chain={x:106.5,z:4},worker={x:99,z:-1.8};
  audio.yardChain(chain);audio.yardAnswer(worker);
  assert.deepEqual(takes.map(t=>t[0]),["yard-chain.wav","infected-startle.wav"]);
  assert(takes[0][1]>takes[1][1]);
  for(const [kind,cue,english] of [["yard-chain","rattle","Chains rattle under the shed"],["yard-answer","answer","A hoarse voice answers"]]){
    assert.equal(englishHud(soundCaption({kind,cue},{volume:1,pan:0})),english);
    assert.equal(soundCaption({kind,cue},{volume:0,pan:0}),"");
  }
});

test("a reserve worker's reply and its caption stop once on injury, death, attack, or room reset",()=>{
  for (const next of [{hp:2,hits:1},{hp:0,hits:0},{hp:3,hits:0,attack:.4},undefined]) {
    let stops=0, captionEnds=0;
    const actor={sample:{hp:3,hits:0},stopYardAnswer(){stops++;captionEnds++;}};
    interruptYardAnswer(actor,{hp:3,hits:0,attack:0});
    assert.deepEqual([stops,captionEnds],[0,0]);
    interruptYardAnswer(actor,next);
    interruptYardAnswer(actor,next);
    assert.deepEqual([stops,captionEnds],[1,1]);
  }
});

test("a live yard sound changes at stationary listener and source height changes",()=>{
  const audio=new FieldAudio(), source={x:103,z:7,earY:.16};
  let follow, initial;
  audio.sample=(_name,level,_rate,_delay,_pan,cutoff,_channel,update)=>{
    initial={volume:level,cutoff};
    follow=update;
  };
  audio.listener(97,7,0,1.6);
  audio.yardAnswer(source);
  assert.equal(follow(),null);
  audio.listener(97,7,0,.40);
  const low=follow();
  assert(low.volume>initial.volume*1.5 && low.cutoff>initial.cutoff);
  assert.equal(follow(),null);
  source.earY=1.55;
  const raised=follow();
  assert(raised.volume<low.volume && raised.cutoff<low.cutoff);
});
