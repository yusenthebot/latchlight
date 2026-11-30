import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { soundRoute } from "../src/room-acoustics.js";

function encounter() {
  const room=new Campaign(), player=room.add(), partner=room.add();
  const worker=room.enemies[0];
  room.enemies=[worker];
  Object.assign(worker,{x:3.7,z:4.6,yaw:-Math.PI/2,stun:0});
  Object.assign(player,{x:1.15,z:4.8,yaw:0,pitch:.7});
  Object.assign(partner,{x:-.65,z:-10});
  return {room,player,worker};
}
const ticks=(room,n)=>{for(let i=0;i<n;i++) room.tick(1/30);};
function input(room,p,dz,flags={}) {
  room.command(p,{kind:"input",seq:p.seq+1,life:p.life,dx:0,dz,yaw:0,pitch:.7,...flags});
}

test("masonry hides a crouching survivor; one shot sends the worker to the audible doorway",()=>{
  const {room,player,worker}=encounter();
  input(room,player,-1,{crouch:true});ticks(room,12);input(room,player,0,{crouch:true});ticks(room,20);
  assert.equal(worker.alert,false);
  assert.deepEqual([worker.x,worker.z],[3.7,4.6]);
  const route=soundRoute(worker,player);
  assert(route.shade>.9);
  assert.deepEqual(route.arrival,{x:2.14,z:1.62});
  room.command(player,{kind:"shot",life:player.life,seq:player.seq+1});
  assert.equal(player.fireEvent,1);
  assert.deepEqual(worker.indoor.point,route.arrival);
  assert.deepEqual(room.snapshot().campaign.enemies[0].noiseTurn,worker.noiseTurn);
  const start={x:worker.x,z:worker.z};
  ticks(room,12);
  assert.deepEqual([worker.x,worker.z],[start.x,start.z]);
  input(room,player,1,{crouch:true});ticks(room,20);
  assert.deepEqual(worker.indoor.point,route.arrival);
  ticks(room,10);
  assert(Math.hypot(worker.x-start.x,worker.z-start.z)>.5);
});

test("a sprint carries around a nearby jamb while the same crouched approach stays quiet",()=>{
  function approach(sprint) {
    const {room,player,worker}=encounter();
    Object.assign(worker,{x:3.5,z:3.8,yaw:0});
    Object.assign(player,{x:1.3,z:3.9});
    input(room,player,-1,{sprint,crouch:!sprint});
    ticks(room,10);
    return worker;
  }
  const loud=approach(true);
  assert(loud.noiseTurn && loud.indoor.point);
  assert.equal(approach(false).alert,false);
});

test("a worker remembers the last visible position, then stops searching an empty passage",()=>{
  const {room,player,worker}=encounter();
  Object.assign(worker,{x:3.8,z:1.62,yaw:-Math.PI/2});
  Object.assign(player,{x:1.25,z:1.62});
  ticks(room,1);
  assert.equal(worker.indoor.seenId,player.id);
  const known={...worker.indoor.point};
  Object.assign(player,{x:-.6,z:-12});
  ticks(room,12);
  assert.deepEqual(worker.indoor.point,known);
  assert.equal(worker.alert,true);
  ticks(room,170);
  assert.equal(worker.alert,false);
  assert.equal(worker.indoor.point,null);
});

test("physical contact with an unalerted worker records one position and expires",()=>{
  const {room,player,worker}=encounter();
  Object.assign(worker,{x:3.6,z:3,yaw:Math.PI/2});
  Object.assign(player,{x:3.6,z:3.92,yaw:0});
  room.shove(player);
  assert(worker.hp>0 && worker.hits===1);
  assert.deepEqual(worker.indoor.point,{x:3.6,z:3.92});
  Object.assign(player,{x:-.6,z:-12});
  ticks(room,35);
  assert.deepEqual(worker.indoor.point,{x:3.6,z:3.92});
  ticks(room,150);
  assert.equal(worker.alert,false);
  assert.equal(worker.indoor.point,null);
});

test("one worker losing its target to a down does not interrupt its mate's pursuit",()=>{
  const room=new Campaign(), a=room.add(), b=room.add();
  room.enemies=room.enemies.slice(0,2);
  const [first,second]=room.enemies;
  for (const [e,p,z] of [[first,a,0],[second,b,-10]]) {
    Object.assign(e,{x:0,z,yaw:0,stun:0});
    Object.assign(p,{x:0,z:z+3.2});
  }
  ticks(room,1);assert.equal(first.indoor.seenId,a.id);assert.equal(second.indoor.seenId,b.id);
  a.hp=0;a.respawnAt=Infinity;
  for(let i=0;i<3;i++){const last=second.z;ticks(room,1);assert(second.z>last);}
  assert(first.indoor.seenUntil <= room.now);
});
