import assert from "node:assert/strict";
import test from "node:test";
import { Quaternion, Vector3 } from "three";
import { FieldAudio } from "../src/audio.js";
import { englishHud } from "../src/hud-english.js";
import { makeInfected } from "../src/infected.js";
import { soundCaption } from "../src/sound-captions.js";
import { geometryGLTF, infectionRigs } from "../tools/infected-rigs.mjs";
import { drivePartner } from "../tools/crew-partner.mjs";
import { Campaign } from "../tools/campaign.mjs";

test("the bandaged head and extended hand search across a stationary pair of boots",async()=>{
  const dressing = (await geometryGLTF("infected-listener/dressing.glb")).scene;
  const avatar = makeInfected(infectionRigs[0], 1, null, false, dressing);
  const head = avatar.volumes.find(v=>v.part==="head").bone;
  const cloth = avatar.root.getObjectByName("Listener dressing");
  assert.equal(cloth.parent,head);
  assert(cloth.getObjectByName("Gauze wrap"));
  const hands = avatar.volumes.filter(v=>v.part==="arm" && v.end.name.endsWith("Hand"));
  const feet = avatar.volumes.filter(v=>v.part==="leg" && v.end.name.endsWith("Foot"));
  function sample(mode, age) {
    avatar.update(0, {listener:mode,listenerAt:10,poseTime:10+age,speed:0,clipTime:0});
    const p = node=>node.getWorldPosition(new Vector3());
    return {facing:head.getWorldQuaternion(new Quaternion()),feet:feet.map(v=>p(v.end)),
      hands:hands.map(v=>p(v.end))};
  }
  const idle = sample("idle",.3), first = sample("search",.6), second = sample("search",2.05);
  assert(first.facing.angleTo(second.facing) > .6);
  assert(Math.max(...first.hands.map((p,i)=>p.distanceTo(idle.hands[i]))) > .09);
  assert.equal(feet.length,2);
  first.feet.forEach((p,i)=>assert(p.distanceTo(second.feet[i]) < 1e-5));
  const settled = sample("search",4);
  assert(sample("idle",4).facing.angleTo(settled.facing) < 1e-5);
});

test("search follows the recorded inhale and all joints survive a missing room clock",()=>{
  const avatar=makeInfected(infectionRigs[0],1,null,false);
  const collar=avatar.root.getObjectByName("RightShoulder");
  function pose(mode,age){
    avatar.update(0,{listener:mode,listenerAt:5,poseTime:age===undefined?undefined:5+age,
      scriptedBreath:true,speed:0,clipTime:0});
    avatar.root.updateMatrixWorld(true);
    avatar.root.traverse(n=>assert(n.matrixWorld.elements.every(Number.isFinite),n.name));
    return collar.position.clone();
  }
  pose("orient");
  const rest=pose("search",0),peak=pose("search",1.10),settled=pose("search",2.1);
  assert(peak.distanceTo(rest)>1e-4);
  assert(settled.distanceTo(rest)<1e-6);
});

test("the Listener's localized captions and moving audio obey the same wall and distance mix",()=>{
  const audio=new FieldAudio(),takes=[];
  audio.sample=(...args)=>takes.push(args);
  const point={x:30.2,z:-19.4};
  audio.listener(29,-17,0);
  for(const [cue,name] of [["orient","sleeve-brush"],["search","infected-breath.wav"]]){
    const event={kind:"listener",cue};
    audio.listenerCue(event,point);
    assert.equal(takes.at(-1)[0],name);
    const mix=audio.voicePlacement(point,event.kind);
    const text=soundCaption(event,mix);
    assert(text.length && !/\p{Script=Han}/u.test(englishHud(text)));
    audio.listener(3,-5,0);
    assert.equal(soundCaption(event,audio.voicePlacement(point,event.kind)),"");
    assert.equal(takes.at(-1)[7]().volume,0);
    audio.listener(29,-17,0);
  }
});

test("the AI partner lets a distracted Listener pass, retaining its close defense",()=>{
  const game=new Campaign(),human=game.add(),bot=game.add();
  game.enterSafehouse([human,bot]);game.startRelay();
  const worker=game.enemies.find(e=>e.listener);
  for(const e of game.enemies)if(e!==worker)e.hp=0;
  Object.assign(bot,{x:worker.x,z:worker.z+2,crouch:true});
  Object.assign(human,{x:worker.x,z:worker.z+1.00});
  human.input.crouch=true;
  worker.listener="track";worker.alert=true;
  drivePartner(game,bot,human,1/30);
  assert.equal(bot.input.trigger,false);
  assert.equal(bot.fireEvent,0);
  worker.attack=.5;
  game.now+=.25;
  drivePartner(game,bot,human,1/30);
  assert(bot.input.trigger || bot.fireEvent>0);
});
