import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { strikeBearing } from "../src/infected-swing.js";
import { feelSwipe } from "../src/kick.js";
import { FieldAudio } from "../src/audio.js";

test("damage falls on the corresponding screen edge as the survivor turns", () => {
  const victim = { x: 3, z: 5 };
  const bearing = strikeBearing({x:4,z:5}, victim, 0);
  const props = {}, layer = {dataset:{},style:{setProperty:(key,val)=>props[key]=val}};
  const spring = {impulse(){}};
  for (const [yaw, x, y] of [[0,99,50],[-Math.PI/2,50,1],[Math.PI,1,50],[Math.PI/2,50,99]]) {
    feelSwipe(layer, spring, spring, bearing, yaw);
    assert.equal(parseFloat(props["--contact-x"]),x);
    assert.equal(parseFloat(props["--contact-y"]),y);
  }
  assert.equal(strikeBearing(victim,victim,0),Math.PI);
});

test("two simultaneous contacts retain individual strike origins, including the downing blow", () => {
  const room = new Campaign(), victim=room.add(), partner=room.add();
  Object.assign(victim,{x:0,z:0.86,hp:17});
  Object.assign(partner,{x:-0.85,z:3});
  room.enemies=room.enemies.slice(0,2);
  for(const [i,e] of room.enemies.entries()) {
    Object.assign(e,{x:(i?1:-1)*0.45,z:0,attack:0.3,yaw:Math.atan2((i?-1:1)*0.45,0.86),victimId:victim.id,stun:0,sleeping:false});
  }
  room.tick(1/30);
  const seen=room.snapshot().events.filter(e=>e.kind==="swipe-hit");
  assert.equal(victim.hp,0);
  assert.deepEqual(seen.map(e=>e.hit),[1,2]);
  assert(seen[0].fromYaw<0 && seen[1].fromYaw>0);
  for(const e of seen) assert.deepEqual([e.target,e.life,e.x,e.z],[victim.id,victim.life,victim.x,victim.z]);
  assert(!room.snapshot().events.some(e=>e.kind==="swipe-hit"));
});

test("a partner hears the contact at the survivor and walls damp the two layers", () => {
  const audio=new FieldAudio(), out=[];
  audio.sample=(...args)=>out.push(args);
  const hit={x:3.1,z:-3.8};
  for(const [x,z] of [[1.5,-3.8],[1.5,-9.2],[1.5,-20]]) {
    audio.x=x;audio.z=z;audio.yaw=0;
    audio.swipeContact(hit);
  }
  assert.equal(out.length,4);
  assert(out[0][1]>out[2][1] && out[0][5]>out[2][5]);
  assert.deepEqual(out.map(s=>s[0]),["impact_soft_heavy_000.ogg","sleeve-brush","impact_soft_heavy_000.ogg","sleeve-brush"]);
});
