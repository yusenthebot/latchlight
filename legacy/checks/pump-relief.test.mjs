import test from "node:test";
import assert from "node:assert/strict";
import { Arena } from "../tools/arena.mjs";
import { eyeHeight } from "../src/stance.js";
import { Campaign } from "../tools/campaign.mjs";
import { GENERATOR, RENDEZVOUS } from "../src/chapter.js";
import { PUMP_VALVE, PUMP_CABINET, inPumpSpray, atPumpCabinet, blocksPumpFixture } from "../src/pump-relief.js";
import { canStep } from "../src/route.js";

const dt = 1 / 30;
const handle = {x:PUMP_VALVE.x,z:PUMP_VALVE.z - 0.62};
const cabinet = {x:PUMP_CABINET.x - .32,z:PUMP_CABINET.z - .56};

function hold(room, ticks, seats = []) {
  for (let i=0; i<ticks; i++) {
    for (const p of room.players.values()) {
      room.command(p,{kind:"input",life:p.life,seq:p.seq+1,dx:0,dz:0,yaw:0,pitch:0,use:seats.includes(p.id)});
    }
    room.tick(dt);
  }
}

function poweredRoom() {
  const room=new Campaign();
  const a=room.add(), b=room.add();
  room.enemies.length=0;
  assert.equal(room.snapshot().campaign.pump,null);
  Object.assign(a,GENERATOR);
  hold(room,46,[a.id]);
  assert.equal(room.stage,"hold");
  hold(room,1);
  // Keep this fixture focused on the interaction after power was restored.
  room.stage="extract";
  return {room,a,b};
}

test("the operator can secure a spraying cabinet while the partner takes exactly one kit",()=>{
  const {room,a,b}=poweredRoom();
  Object.assign(a,handle);
  room.pump.time=4.95;
  Object.assign(b,cabinet);
  hold(room,20,[a.id,b.id]);
  const first=room.snapshot().campaign.pump;
  assert.equal(first.phase,"held");
  assert.equal(first.holder,a.id);
  assert.equal(first.taker,b.id);
  assert(first.progress>0.5);
  hold(room,20,[a.id,b.id]);
  assert.equal(room.pump.claimedBy,b.id);
  assert.equal(b.patches,1);
  hold(room,1);
  assert.equal(room.pump.phase,"warning");
  assert(room.pump.time<3.55);
  hold(room,65,[a.id,b.id]);
  assert.deepEqual([a.patches,b.patches],[0,1]);
  assert.equal(first.claimedBy,null,"an older snapshot must not change in place");
});

test("spray interrupts collection and pushes toward a dry aisle without removing armor",()=>{
  const {room,b}=poweredRoom();
  Object.assign(b,cabinet);
  room.pump.time=4.4;
  hold(room,6,[b.id]);
  assert.equal(room.pump.taker,b.id);
  const armor=b.hp;
  let previous={x:b.x,z:b.z};
  for(let i=0;i<22;i++){
    hold(room,1,[b.id]);
    assert(canStep(previous,b.x,b.z));
    assert(Math.hypot(b.x-previous.x,b.z-previous.z)<=4.8*dt+1e-7);
    previous={x:b.x,z:b.z};
  }
  assert.equal(room.pump.phase,"spray");
  assert(room.pump.hitMask & (1<<b.id));
  assert(!inPumpSpray(b));
  assert.equal(b.hp,armor);
  assert.equal(b.patches,0);
  assert.equal(room.pump.taker,null);
  hold(room,45);
  assert.equal(room.pump.phase,"quiet");
  Object.assign(b,cabinet);
  hold(room,34,[b.id]);
  assert.equal(room.pump.claimedBy,b.id);
  assert.equal(b.patches,1);
});

test("two simultaneous takers get one reward and keep it in the existing safe room inventory",()=>{
  const {room,a,b}=poweredRoom();
  Object.assign(a,cabinet);
  Object.assign(b,{x:27.35,z:12.42});
  assert(!blocksPumpFixture(a.x,a.z) && !blocksPumpFixture(b.x,b.z));
  assert(atPumpCabinet(a) && atPumpCabinet(b));
  hold(room,70,[a.id,b.id]);
  assert.equal(a.patches+b.patches,1);
  const owner=room.pump.claimedBy;
  const checkpointPlayers=[a,b];
  room.enterSafehouse(checkpointPlayers);
  assert.equal(room.checkpoint.get(owner).patches,1);
  assert.equal(room.snapshot().campaign.pump,null);
  room.startRelay();
  assert.equal(room.stage,"recover");
  assert.equal(room.pump,null);
  assert.equal(room.players.get(owner).patches,1);
});

test("players who bypass the pump can still enter the safe room; restarting resets the shared kit",()=>{
  const {room,a,b}=poweredRoom();
  Object.assign(a,{x:RENDEZVOUS.x-.38,z:RENDEZVOUS.z});
  Object.assign(b,{x:RENDEZVOUS.x+.38,z:RENDEZVOUS.z});
  hold(room,1);
  assert.equal(room.stage,"safehouse");
  assert.equal(a.patches+b.patches,0);
  room.begin();
  assert.equal(room.stage,"search");
  assert.equal(room.snapshot().campaign.pump,null);
});

test("a walking player stops against the actual door leaf, can round its tip and reach the cabinet",()=>{
  const {room,a,b}=poweredRoom();
  Object.assign(b,handle);
  Object.assign(a,{x:26.812,z:11.60});
  function walk(game,p,dx,dz,frames){
    for(let i=0;i<frames;i++){
      game.command(p,{kind:"input",life:p.life,seq:p.seq+1,dx,dz,yaw:0,pitch:0});
      game.tick(dt);
    }
  }
  walk(room,a,0,1,28);
  const stop=a.z;
  assert(stop>=11.89 && stop<12.01, String(stop));
  walk(room,a,0,1,6);
  assert.equal(a.z,stop);
  walk(room,a,0,-1,3);
  walk(room,a,-1,0,5);
  walk(room,a,0,1,10);
  assert(atPumpCabinet(a));
  assert(!blocksPumpFixture(a.x,a.z));
  hold(room,34,[a.id,b.id]);
  assert.equal(a.patches,1);

  // The shared map in versus does not contain this chapter prop.
  const versus=new Arena(), other=versus.add();
  versus.add();
  Object.assign(other,{x:26.812,z:11.60});
  walk(versus,other,0,1,28);
  assert(other.z>12.65);
});

test("cooperative authoritative rays hit the fixed GLB triangles, including the open leaf and nozzle",()=>{
  for(const [x,z,y,aimZ,expectedZ] of [
    [26.81,11.5,1.16,12.202,12.1883],  // Free edge of the thin door.
    [26.43,11.5,1.16,12.75,12.6995],   // Side of the cabinet body.
    [25.06,8.0,1.15,9.08,9.0750],      // Control spindle.
    [26.75,11.78,2.38,12.52,12.5272],  // Fixed nozzle, above player height.
  ]){
    const hits=[Campaign,Arena].map(Mode=>{
      const game=new Mode(), actor=game.add();
      game.add();
      Object.assign(actor,{x,z,yaw:Math.PI,pitch:Math.atan2(y-eyeHeight(false),aimZ-z)});
      game.shoot(actor);
      return game.events.at(-1);
    });
    assert.equal(hits[0].surface,"metal");
    assert(Math.abs(hits[0].point[2]-expectedZ)<.002);
    assert(hits[1].point[2]>expectedZ+.28);
  }
  // A ray at standing eye level passes over the cabinet and hits the real wall.
  const game=new Campaign(), p=game.add();
  game.add();
  Object.assign(p,{x:26.45,z:11.5,yaw:Math.PI,pitch:0});
  game.shoot(p);
  assert.equal(game.events.at(-1).surface,"stone");
  assert(Math.abs(game.events.at(-1).point[2]-12.99)<.002);
});
