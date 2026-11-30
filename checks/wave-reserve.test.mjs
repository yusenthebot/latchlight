import test from "node:test";
import assert from "node:assert/strict";
import {Campaign} from "../tools/campaign.mjs";
import {entryClearance, exposedEntry, reserveCapacity, reserveCount} from "../tools/wave-entry.mjs";
import {entrances} from "../src/reinforcements.js";
import {areaName} from "../src/annex.js";
import {canStep} from "../src/route.js";

const dt=1/30;
function encounter() {
  const game=new Campaign(), crew=[game.add(),game.add()];
  for(const [i,p] of crew.entries()) Object.assign(p,{x:22.8+i*0.75,z:-4.4,yaw:0});
  for(const e of game.enemies) e.hp=0;
  game.stage="hold";
  return {game,crew};
}
function until(game, condition) {
  for(let i=0;i<700 && !condition();i++) game.tick(dt);
  assert(condition());
}
function retire(game, wave) {
  for (const e of game.enemies.filter(e=>e.holdWave===wave && e.hp)) {
    e.hp=0;e.downAt=game.now;
  }
}
function atSecondGate() {
  const {game,crew}=encounter();
  until(game,()=>game.nextWave===1);
  retire(game,0);
  until(game,()=>game.nextWave===2);
  return {game,crew};
}
test("a healthy fast-clearing crew faces 2, 4 and 6 in staggered pairs from the announced rooms",()=>{
  const {game,crew}=atSecondGate();
  const births=wave=>game.enemies.filter(e=>e.holdWave===wave);
  assert.equal(births(0).length,2);
  assert.equal(births(1).length,2);
  const second=game.waveCue;
  until(game,()=>game.waveReserve===null);
  assert.equal(births(1).length,4);
  retire(game,1);
  until(game,()=>game.nextWave===3);
  retire(game,2);
  game.tick(dt);
  assert.equal(game.stage,"hold");
  until(game,()=>births(2).length===4);
  const third=game.waveCue;
  assert.equal(game.stage,"hold");
  until(game,()=>game.waveReserve===null);
  assert.equal(births(2).length,6);
  for(const cue of [second,third]) {
    const wave=births(cue.wave), lead=wave[0].spawnedAt;
    for(let i=0;i<wave.length;i+=2) {
      const a=wave[i], b=wave[i+1];
      assert.equal(a.spawnedAt,b.spawnedAt);
      const elapsed=a.spawnedAt-lead;
      assert(elapsed>=Math.floor(i/2)*1.05-1e-8 && elapsed<Math.floor(i/2)*1.09+1e-8);
    }
  }
  for (const e of game.events.filter(e=>e.kind==="wave-follow")) {
    const wave=game.enemies[e.infectedId].holdWave;
    assert.equal(areaName(e.x,e.z),entrances[game.usedGates[wave]].name);
    assert(canStep(e,e.x,e.z));
    for (const p of crew) {
      assert(Math.hypot(p.x-e.x,p.z-e.z)>=entryClearance);
      assert(!exposedEntry(p,[e.x,e.z]));
    }
  }
  assert.equal(game.events.filter(e=>e.kind==="wave-follow").length,3);
  retire(game,2);game.tick(dt);assert.equal(game.stage,"extract");
});
test("recently revived, depleted and patching squads keep the base group",()=>{
  for(const change of [p=>{p.hp=45},(p,game)=>{
    p.hp=75;p.patches=1;
    game.command(p,{kind:"input",seq:p.seq+1,life:p.life,dx:0,dz:0,yaw:0,pitch:0,patch:true});
  },p=>{p.ammo=[0,0];p.reserve=[0,0]}]) {
    const {game,crew}=atSecondGate();
    assert(game.waveReserve);
    crew.forEach(p=>change(p,game));
    game.tick(dt);
    assert.equal(game.waveReserve,null);
    assert.equal(game.enemies.filter(e=>e.holdWave===1).length,2);
  }
});
test("old kills, sleepy encounters and slow clears do not purchase additional spawns",()=>{
  const {crew}=encounter();
  const enemy={hp:0,holdWave:0,spawnedAt:1,downAt:7};
  assert.equal(reserveCount(1,crew,[{...enemy,downAt:7.01}]),0);
  assert.equal(reserveCount(2,crew,[enemy]),0);
  assert.equal(reserveCount(1,crew,[enemy,{...enemy,holdWave:undefined}]),1);
  const pressure=Array.from({length:4},()=>({hp:2}));
  assert.equal(reserveCapacity(1,crew,pressure),0);
  for(const p of crew) {p.ammo=[6,0];p.reserve=[4,0];p.slot=1;}
  assert.equal(reserveCapacity(1,crew,[]),0);
  for(const p of crew) p.slot=0;
  assert.equal(reserveCapacity(1,crew,[...pressure.slice(0,2),{hp:2,sleeping:true}]),2);
});
test("a door delayed by a real casualty cannot also send a reserve",()=>{
  const {game,crew}=encounter();
  until(game,()=>game.nextWave===1);retire(game,0);
  until(game,()=>game.waveCue?.wave===1);
  const p=crew[1];Object.assign(p,{x:0,z:4,hp:1});
  Object.assign(game.enemies[0],{hp:2,x:p.x,z:p.z-0.85,yaw:0,alert:true,stun:0,cool:40,attack:0.30,victimId:p.id});
  game.tick(dt);assert.equal(p.hp,0);assert(game.waveCue.reboundAt);
  p.hp=100;game.enemies[0].hp=0;
  until(game,()=>game.nextWave===2);assert.equal(game.waveReserve,null);
});

test("the final warning waits five full seconds after the second wave's last follower and earlier remaining workers", () => {
  const {game}=encounter();
  const sleeper=game.enemies.find(e=>e.sleeping);
  sleeper.hp=3;
  until(game,()=>game.nextWave===1);
  const [straggler,defeated]=game.enemies.filter(e=>e.holdWave===0);
  straggler.stun=40;
  defeated.hp=0;defeated.downAt=game.now;
  until(game,()=>game.nextWave===2);
  retire(game,1); // The lead pair is down; its reserve has not entered yet.
  game.tick(dt);
  assert(game.waveReserve);
  assert.equal(game.waveRestUntil,null);
  until(game,()=>!game.waveReserve);
  const followers=game.enemies.filter(e=>e.holdWave===1&&e.followingWave&&e.hp);
  assert.equal(followers.length,1);
  assert(straggler.hp>0);
  retire(game,1);
  const observationEnd=game.waveAt+7;
  until(game,()=>game.now>=observationEnd-.35);
  assert.equal(game.waveCue.wave,1);
  assert.equal(game.waveRestUntil,null);
  retire(game,0);
  const lastDown=game.now;
  game.tick(dt);const untilRest=game.waveRestUntil;
  assert(untilRest>=lastDown+5);
  assert(untilRest>observationEnd);
  until(game,()=>game.waveCue.wave===2);
  assert(game.waveCue.at>=untilRest&&game.waveCue.at<untilRest+dt+1e-7);
  assert.equal(sleeper.hp,3);
  until(game,()=>game.nextWave===3);
  assert.equal(game.usedGates.length,3);
});

test("a dragging worker cannot stall the last gate or move a committed warning", () => {
  const {game}=atSecondGate();
  until(game,()=>!game.waveReserve);
  for(const e of game.enemies.filter(e=>e.hp))e.stun=60;
  const deadline=game.waveAt+7;
  until(game,()=>game.waveCue.wave===2);
  const cue={...game.waveCue};
  assert(cue.at>=deadline&&cue.at<deadline+dt+1e-7);
  retire(game,1);game.tick(dt);
  assert.deepEqual(game.waveCue,cue);
  until(game,()=>game.nextWave===3);
});

test("a clean room never shortens existing medical relief or cancels a healthy final gate", () => {
  const {game,crew}=atSecondGate();
  crew[1].hp=25; // Cancels an optional tail before its advertised entry.
  game.tick(dt);assert.equal(game.waveReserve,null);
  retire(game,1);game.tick(dt);
  const medicalEnd=game.waveAt+7;
  assert(game.waveRestUntil<medicalEnd);
  until(game,()=>game.waveCue.wave===2);
  assert(game.waveCue.at>=medicalEnd&&game.waveCue.at<medicalEnd+dt+1e-7);
  const cue={...game.waveCue};crew[1].hp=100;game.tick(dt);
  assert.deepEqual(game.waveCue,cue);
});

test("a paused room does not spend the respite and a two-seat retry clears its deadline", t => {
  const {game,crew}=atSecondGate();
  until(game,()=>!game.waveReserve);retire(game,1);game.tick(dt);
  const clock=game.now,rest=game.waveRestUntil,epoch=game.epoch;
  assert(rest>clock);
  // LAN holds the room by stopping simulation ticks while a seat is reserved.
  const wall=Date.now();
  t.mock.method(Date,"now",()=>wall+45000);
  for(let i=0;i<5;i++)assert.equal(game.snapshot().campaign.waveCue.wave,1);
  assert.equal(game.now,clock);assert.equal(game.waveRestUntil,rest);
  game.tick(dt);assert.equal(game.waveCue.wave,1);assert.equal(game.waveRestUntil,rest);
  for(const p of crew){p.hp=0;p.respawnAt=Infinity;}
  game.tick(dt);assert.equal(game.stage,"lost");
  for(const p of crew)game.command(p,{kind:"retry",epoch,life:p.life,seq:p.seq+1});
  assert.equal(game.stage,"search");assert.notEqual(game.epoch,epoch);
  assert.equal(game.waveRestUntil,null);
  assert.equal(game.snapshot().campaign.waveCue,null);
});
