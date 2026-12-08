import assert from "node:assert/strict";
import test from "node:test";
import { Ray, Vector3 } from "three";
import { Campaign } from "../tools/campaign.mjs";
import { sceneOccludes } from "../tools/arena.mjs";
import { drivePartner } from "../tools/crew-partner.mjs";
import { crossYardChain, YARD_ALARM } from "../src/yard-alarm.js";
import { yardReservePosts } from "../tools/yard-watch.mjs";

const dt=1/30;
function yard(store) {
  const game = new Campaign(store), a = game.add(), b = game.add();
  game.enterSafehouse([a,b]); game.startRelay(); game.startYard(true);
  return {game,a,b,reserves:game.enemies.filter(e=>e.sleeping)};
}
function control(game,p,command={}) {
  game.command(p,{kind:"input",life:p.life,seq:p.seq+1,yaw:0,pitch:0,dx:0,dz:0,...command});
}
function stepAcross(game,p,x,zDirection,crouch=false) {
  Object.assign(p,{x,z:YARD_ALARM.z - zDirection*.012});
  control(game,p,{dz:zDirection,crouch});game.tick(dt);
  control(game,p,{crouch});
}
const distance = (p,q) => Math.hypot(p.x-q.x,p.z-q.z);

test("only a living standing body crossing the hanging links makes contact",()=>{
  const p={id:1,x:106,z:3,hp:100};
  assert.deepEqual(crossYardChain(108,5,p),{x:107,side:-1,by:1});
  assert.deepEqual(crossYardChain(106,3,{...p,z:5}),{x:106,side:1,by:1});
  for(const [x,z,q] of [[106,3,p],[106,4,p],[91,5,{...p,x:91}],
      [106,5,{...p,crouch:true}],[106,5,{...p,hp:0}]])
    assert.equal(crossYardChain(x,z,q),null);
});

test("standing up beneath the links rings them at the current position",()=>{
  const {game,a}=yard();
  Object.assign(a,{x:106.34,z:4.01});
  control(game,a,{crouch:true});game.tick(dt);
  assert.equal(game.yardAlarm,null);
  control(game,a,{crouch:false});game.tick(dt);
  assert.equal(game.yardAlarm.by,a.id);
  assert.equal(game.yardAlarm.x,a.x);
  assert.equal(game.snapshot().events.filter(e=>e.kind==="yard-chain").length,1);
});

test("the chapter starts with three physical ambushers out of sight from both lift exits",()=>{
  const {a,b,game,reserves}=yard();
  assert.equal(game.snapshot().campaign.yardAlarm,null);
  assert.deepEqual(reserves.map(e=>e.id),[3,4,5]);
  for(const [i,e] of reserves.entries()){
    assert.equal(distance(e,yardReservePosts[i]),0);
    assert(game.snapshot().campaign.enemies.find(n=>n.id===e.id).sleeping);
    for(const p of [a,b]){
      const origin=new Vector3(p.x,1.60,p.z), direction=new Vector3(e.x,1.44,e.z).sub(origin);
      const length=direction.length();
      assert(sceneOccludes(origin,direction.normalize(),length-.05));
    }
  }
});

test("one real movement produces one rattle; until the warning ends the whole reserve stays put",()=>{
  const {a,b,game,reserves}=yard();
  stepAcross(game,a,106.25,-1,true);
  stepAcross(game,b,91.65,-1);
  assert.equal(game.snapshot().campaign.yardAlarm,null);
  stepAcross(game,b,107.25,1);
  const stamp={x:107.25,side:1,by:b.id,at:game.now};
  assert.deepEqual(game.yardAlarm,stamp);
  const rattles=game.snapshot().events.filter(e=>e.kind==="yard-chain");
  assert.equal(rattles.length,1);
  const [rattle]=rattles;
  assert.deepEqual(rattle,{eid:rattle.eid,kind:"yard-chain",cue:"rattle",x:107.25,z:4,at:stamp.at,by:b.id});
  stepAcross(game,a,106.75,1);
  stepAcross(game,b,107.25,-1);
  // Stay out of sight while tracing investigation of the fixed sound source.
  Object.assign(a,{x:99.35,z:16.15});Object.assign(b,{x:100.65,z:16.15});
  const originPositions=reserves.map(e=>({x:e.x,z:e.z}));
  while(game.now+dt-stamp.at<YARD_ALARM.delay){
    game.tick(dt);
    for(const [i,e] of reserves.entries()){
      assert(e.sleeping && e.listening);assert.equal(distance(e,originPositions[i]),0);
    }
  }
  game.tick(dt);
  const afterWake=game.snapshot().events;
  assert(!afterWake.some(e=>e.kind==="yard-chain"));
  const responses=afterWake.filter(e=>e.kind==="yard-answer");
  assert.equal(responses.length,1);
  const source={x:stamp.x,z:4};
  const closest=reserves.toSorted((u,v)=>distance(u.yardPost,source)-distance(v.yardPost,source))[0];
  assert.deepEqual(responses[0],{eid:responses[0].eid,kind:"yard-answer",cue:"answer",
    infectedId:closest.id,x:closest.yardPost.x,z:closest.yardPost.z,at:game.now});
  for(const e of reserves){
    assert.equal(e.sleeping,false);
    assert.deepEqual(e.yardPoint,{x:107.25,z:4});
    assert(distance(e,e.yardPost)<.09);
  }
  for(let i=0;i<100;i++)game.tick(dt);
  assert(reserves.every((e,i)=>distance(e,originPositions[i])>1));
  assert.equal(game.enemies.length,6);
  assert.deepEqual(game.snapshot().campaign.yardAlarm,stamp);
  assert(!game.snapshot().events.some(e=>["yard-chain","yard-answer"].includes(e.kind)));
  assert.deepEqual(reserves.map(e=>e.yardStirAt),reserves.map(()=>stamp.at));
});

test("a sleeper already shot does not respawn or lose its early fight when someone trips the curtain",()=>{
  const {game,a,b,reserves}=yard(), e=reserves[0];
  Object.assign(a,{x:e.x,z:e.z+1});
  // Aim down from the survivor's eye. The real mesh leans away from the post
  // while sleeping and presents a different outline once the first shot lands.
  const origin=new Vector3(a.x,1.6,a.z);
  function shootAtBody(){
    for(const height of [.9,1.15,.68,1.4])
      for(const offset of [0,-.15,.15,-.3,.3]){
        const direction=new Vector3(e.x+offset,height,e.z).sub(origin).normalize();
        const hit=game.hitActor(a,new Ray(origin,direction),2);
        if(hit) return hit;
      }
    assert.fail("no bullet contact on the worker's current pose");
  }
  const first=shootAtBody();
  assert.equal(first.infectedId,e.id);assert(e.hp>0);assert(!e.sleeping);
  assert.deepEqual(e.yardPoint,{x:a.x,z:a.z});
  const early=e.yardStirAt;
  const second=shootAtBody();assert(second.down);
  stepAcross(game,b,106,-1);
  for(let i=0;i<65;i++)game.tick(dt);
  assert.equal(game.enemies[e.id],e);assert.equal(e.hp,0);
  assert.equal(e.yardStirAt,early);assert(e.yardStirAt<game.yardAlarm.at);
  const answering=game.snapshot().events.filter(e=>e.kind==="yard-answer");
  assert.equal(answering.length,1);assert.notEqual(answering[0].infectedId,e.id);
  assert(reserves.slice(1).every(r=>r.hp && !r.sleeping));
});

test("checkpoint retry resets the curtain and both players can sneak through with an AI partner",()=>{
  let saved;
  const store={write:r=>{saved=structuredClone(r);},read:()=>({record:saved})};
  const {game,a,b}=yard(store);
  stepAcross(game,b,106,-1);
  assert(game.yardAlarm);
  game.startYard(false);
  assert.equal(game.yardAlarm,null);
  assert.equal(game.enemies.filter(e=>e.sleeping).length,3);
  assert.equal(game.snapshot().events.some(e=>e.kind==="yard-chain"),false);
  assert(!("yardAlarm" in saved));
  Object.assign(a,{x:106.25,z:4.12});Object.assign(b,{x:106.25,z:5.5});
  for(let i=0;i<200 && b.z>=3.95;i++){
    control(game,a,{dz:-1,crouch:true});drivePartner(game,b,a,dt);game.tick(dt);
  }
  assert(a.z<4 && b.z<4);assert.equal(game.yardAlarm,null);
});


test("there is no answer from a reserve which was already woken or killed",()=>{
  const {game,a,reserves}=yard();
  for(const e of reserves) game.wakeSleeper(e,a);
  stepAcross(game,a,106,-1);
  for(let i=0;i<65;i++)game.tick(dt);
  const frame=game.snapshot();
  assert(frame.events.some(e=>e.kind==="yard-chain"));
  assert(!frame.events.some(e=>e.kind==="yard-answer"));
  for(const e of frame.campaign.enemies.filter(e=>e.yardLurker)){
    assert.equal(e.yardStirAt,0);assert(!e.sleeping);
  }
});
