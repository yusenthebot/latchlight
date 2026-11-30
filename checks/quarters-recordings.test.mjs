import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {HouseAudio} from "../src/solo-field.js";
import {DOOR,RISE} from "../src/solo-layout.js";
import {readPCM} from "../src/pcm-audio.js";

const recordings={rifle:8,sidearm:4,body:3,weave:3,split:3,brass:3};
const fakeDecoder={createBuffer(channels,length,sampleRate) {
  const data=Array.from({length:channels},()=>new Float32Array(length));
  return {length,sampleRate,data,getChannelData:c=>data[c]};
}};

function prepared() {
  const audio=new HouseAudio(), events=[];
  for (const [kind,count] of Object.entries(recordings)) {
    for (let i=1;i<=count;i++) audio.samples.set(`house-${kind}-${i}`,{});
  }
  audio.sample=(...args)=>events.push(args);
  return {audio,events};
}

test("both magazines play every separate recording before reuse, without repeating across a refill",()=>{
  const {audio,events}=prepared();
  audio.listener(0,0,0,1.52);
  for (const [slot,count] of [[1,8],[0,4]]) {
    events.length=0;
    for (let i=0;i<count*4;i++) audio.report(slot);
    assert.equal(events.length,count*4);
    const names=events.map(e=>e[0]);
    for (let i=0;i<names.length;i+=count) assert.equal(new Set(names.slice(i,i+count)).size,count);
    assert.ok(names.every((name,i)=>!i || name!==names[i-1]));
    assert.ok(events.every(e=>e[6]==="shot" && e[3]===0));
  }
});

test("the released shots start with one attack and each brass cue ends before another bounce",()=>{
  for (const [kind,count] of Object.entries(recordings)) for(let i=1;i<=count;i++) {
    const name=`house-${kind}-${i}`, wav=readFileSync(new URL("../assets/audio/"+name+".wav",import.meta.url));
    const pcm=readPCM(fakeDecoder,Uint8Array.from(wav).buffer);
    assert.equal(pcm.sampleRate,48000);
    const mono=pcm.data[0].map((_,n)=>Math.max(...pcm.data.map(c=>Math.abs(c[n]))));
    const peak=Math.max(...mono),onset=mono.findIndex(v=>v>peak*.16)/pcm.sampleRate;
    assert.ok(peak>.65 && peak<.90,name);
    if(kind==="brass") assert.ok(mono.length/pcm.sampleRate<.09,name);
    if(kind!=="rifle" && kind!=="sidearm")continue;
    assert.ok(onset>=0 && onset<.004,name);
    const tail=mono.subarray(Math.floor(.08*pcm.sampleRate));
    assert.ok(Math.max(...tail)<peak*.42,name);
  }
});

test("infected contacts follow the struck region, cloth progression and first physical arrival",()=>{
  const {audio,events}=prepared(), p={x:-2,y:1.52,z:0};
  audio.listener(0,0,0,1.52);
  audio.houseImpact(p,"torso",false,false,{stage:1});
  assert.equal(events.length,1);
  assert.match(events[0][0],/^house-body-/);
  assert.equal(events[0][3],2/343);
  assert.ok(events[0][4]<-.8);
  const first=events[0][0];
  events.length=0;
  audio.houseImpact(p,"torso",false,false,{stage:2});
  assert.notEqual(events[0][0],first);
  assert.match(events[1][0],/^house-weave-/);
  assert.ok(events[1][3]>events[0][3]);
  events.length=0;
  audio.houseImpact(p,"head",true,false,{stage:3,ruptured:true});
  assert.match(events[1][0],/^house-split-/);
  events.length=0;
  audio.houseImpact(p,"head",true,true);
  assert.equal(events.length,0);
  audio.swipeContact(p,1);
  assert.deepEqual(events.map(e=>e[0].split("-")[1]),["body","weave"]);
  assert.ok(events.every(e=>e[4]>0));
});

test("an open doorway carries the sound around the fire wall; a closed door and a solid floor muffle it",()=>{
  const {audio,events}=prepared();
  for (const m of ["001","002"]) audio.samples.set("impact_mining_"+m+".ogg",{});
  const source={x:-.8,y:1.4,z:-2.8};
  audio.listener(-.7,-.5,0,1.5);
  const shut=audio.roomPlacement(source,source.y);
  audio.doorOpen=true;
  const open=audio.roomPlacement(source,source.y);
  assert.equal(open.arrival.x,DOOR.x);
  assert.ok(open.pan>.55 && Math.abs(shut.pan)<.15);
  assert.ok(open.range>shut.range && open.cutoff>shut.cutoff*1.6);
  audio.surface("concrete",source);
  assert.match(events[0][0],/^impact_mining_/);
  assert.equal(events[0][3],open.range/343);
  assert.equal(events[0][4],open.pan);
  assert.equal(events[0][5],open.cutoff);
  audio.listener(-.7,-.5,Math.PI,1.5);
  assert.ok(audio.roomPlacement(source,source.y).pan<-.55);
  assert.ok(audio.roomPlacement(source,source.y+RISE).cutoff<shut.cutoff);
});

test("a casing first strikes louder than its rebound and upper timber softens the ring",()=>{
  const {audio,events}=prepared(), tile={x:0,y:0,z:1};
  audio.listener(-1,1,0,1.54);
  audio.casing(tile,1);
  audio.casing(tile,2);
  assert.equal(events.length,2);
  assert.notEqual(events[0][0],events[1][0]);
  assert.ok(events[0][1]>events[1][1]*2 && events[0][3]>0 && events[0][4]>0);
  audio.listener(-1,1,0,1.54+RISE);
  audio.casing({...tile,y:RISE},1);
  assert.ok(events[2][5]<events[0][5]/2 && events[2][1]<events[0][1]);
  audio.floor=RISE;
  audio.casing({x:tile.x,z:tile.z},1);
  assert.equal(events[3][3],events[2][3]);
});
