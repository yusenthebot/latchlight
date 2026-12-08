import test from "node:test";
import assert from "node:assert/strict";
import { FieldAudio } from "../src/audio.js";

const open = {x:93,z:0}, shed = {x:106.25,z:0};
const crossing = {x:100,z:0}, gravel = {x:101.4,z:1.6};

test("each accepted gunshot starts a single report with a reflection send appropriate to its source and listener",()=>{
  const audio=new FieldAudio(), calls=[];
  audio.sample=(...args)=>calls.push(args);
  function shoot(ear,source,remote){
    audio.listener(ear.x,ear.z,0);
    const before=calls.length;
    if(remote) audio.enemy(source,1); else audio.report(1,source);
    assert.equal(calls.length,before+1);
    const take=calls.at(-1);
    assert.match(take[0],/^rifle-tail-[ab]\.wav$/);
    assert.equal(take[3],0);
    assert.equal(take[6],"shot");
    return take[8];
  }
  assert.equal(shoot(open,open,false),0);
  assert(shoot(shed,shed,false) > .88);
  assert(shoot(open,shed,true) > shoot(shed,open,true));
  assert.equal(shoot({x:0,z:2},{x:0,z:2},false),undefined);
});

test("player, partner and infected soles use the ground under the source",()=>{
  const audio=new FieldAudio(),calls=[];
  audio.sample=(...args)=>calls.push(args);
  audio.listener(shed.x,shed.z,0);
  for(const [point,material] of [[gravel,"ballast"],[crossing,"timber"]]){
    const names=[];
    for(let i=0;i<2;i++) {
      audio.step(.82,"stairs",point);
      const local=calls.at(-1);
      assert.equal(local[6],"foot");names.push(local[0]);
      audio.distantStep(point,i,.82);
      assert.equal(calls.at(-1)[0],local[0]);
      assert(calls.at(-1)[1]<local[1]);
    }
    assert.deepEqual(names,["a","b"].map(v=>"yard-"+material+"-"+v+".wav"));
  }
  audio.step(.82,"stairs",shed);
  assert.match(calls.at(-1)[0],/^Stone/);
});

test("wagon cuts both impact and creature presence at the same distance as an open crossing",()=>{
  const audio=new FieldAudio(), takes=[];
  audio.sample=(...args)=>takes.push(args);
  function hear(z){
    audio.listener(97,z,-Math.PI/2);
    const source={x:103,z};
    audio.enemy(source,1);
    const shot=takes.at(-1);
    audio.surface("metal",source);
    const impact=takes.at(-1);
    return {shot,impact,voice:audio.voicePlacement(source,"infected")};
  }
  const cover=hear(7),clear=hear(0);
  assert(cover.shot[1]<clear.shot[1] && cover.shot[5]<clear.shot[5]);
  assert(cover.impact[1]<clear.impact[1] && cover.impact[5]>0);
  assert(cover.voice.volume<clear.voice.volume && cover.voice.cutoff<clear.voice.cutoff);
});

test("one source feeds the dry report and optional roof send, then releases its temporary nodes",()=>{
  function network(point) {
    const audio=new FieldAudio(), nodes=[];
    function node(name) {
      const result={name,outputs:[],gain:{value:0,targets:[],setTargetAtTime(...args){this.targets.push(args);}},
        connect(next){this.outputs.push(next);return next;},disconnect(){this.outputs=[];}};
      nodes.push(result);
      return result;
    }
    audio.reportEQ=node("factory");
    audio.yardReportEQ=node("yard");
    audio.shedReturn=node("roof");
    const starts=[];
    audio.ctx={currentTime:3,createGain:()=>node("gain"),createBufferSource:()=>
      Object.assign(node("source"),{playbackRate:{},start:time=>starts.push(time)})};
    for(const variant of ["a","b"]) audio.samples.set("rifle-tail-"+variant+".wav",{duration:.73});
    audio.listener(point.x,point.z,0);
    audio.report(1,point);
    assert.deepEqual(starts,[3]);
    const src=nodes.find(n=>n.name==="source"), gain=src.outputs[0];
    const destinations=gain.outputs.map(n=>n.outputs[0]?.name||n.name);
    const envelope=gain.gain.targets.slice();
    src.onended();
    assert(nodes.every(n=>n.outputs.length===0));
    return {destinations,envelope};
  }
  const platform=network(open),covered=network(shed),factory=network({x:0,z:2});
  assert.deepEqual(platform.destinations,["yard"]);
  assert.deepEqual(covered.destinations,["yard","roof"]);
  assert.deepEqual(factory.destinations,["factory"]);
  assert.deepEqual(covered.envelope,platform.envelope);
  assert.equal(covered.envelope[0][1],3.065);
  assert.equal(factory.envelope.length,0);
});

test("a downed listener hears soles and crawling below a wagon while a raised muzzle stays behind steel",()=>{
  const audio = new FieldAudio(), takes=[];
  audio.sample = (...args) => takes.push(args);
  const floor = {x:103, y:0, z:7};
  function measure(earY) {
    audio.listener(97,7,0,earY);
    audio.distantStep(floor,0,.82);
    const teammate = takes.at(-1);
    audio.distantStep({...floor, y:.18},0,.82,.18);
    const ankle = takes.at(-1);
    audio.crawlStroke(floor);
    const sleeve = takes.at(-1);
    audio.surface("metal",{...floor,y:.18});
    const plate = takes.at(-1);
    audio.enemy({...floor,earY:.18},1);
    const lowShot = takes.at(-1);
    audio.enemy({...floor,earY:1.55},1);
    return {teammate,ankle,sleeve,plate,lowShot,highShot:takes.at(-1)};
  }
  const standing = measure(1.6), prone = measure(.42);
  for(const name of ["teammate","ankle","sleeve","plate","lowShot"])
    assert(prone[name][1]>standing[name][1]*1.5,name);
  assert(prone.highShot[1]<prone.lowShot[1]*.6);
  assert(prone.highShot[5]<prone.lowShot[5]*.75);
  // A network snapshot's y is its floor, never its voice or muzzle elevation.
  assert(audio.roomPlacement(floor).cutoff<4000);
  audio.listener(97,7,0);
  assert.equal(audio.earY,undefined);
});
