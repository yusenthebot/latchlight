import assert from "node:assert/strict";
import test from "node:test";
import { Campaign } from "../tools/campaign.mjs";
import { yardFootsteps, yardGunshot, scanYard } from "../tools/yard-watch.mjs";
import { canStep } from "../src/route.js";

const worker = (x,z) => ({id:0,x,z,yaw:Math.PI/2,hp:3});
function walker(x,z,options={}) {
  return {id:0,x,z,hp:100,crouch:false,vx:2.2,vz:0,...options};
}
function walk(e,p) {
  for(let n=1;n<=15;n++)yardFootsteps([e],[p],n/30,1/30);
}

test("audible strides accumulate per player and depend on footing and travel speed",()=>{
  const boards=worker(106.5,0), quiet=worker(106.5,0), steps=walker(100.6,0);
  const second=worker(106.7,.25);
  for(let i=0;i<5;i++)yardFootsteps([boards,second],[steps],i/30,1/30);
  assert.equal(boards.yardHear,undefined);
  for(let i=5;i<15;i++)yardFootsteps([boards,second],[steps],i/30,1/30);
  assert(boards.yardHear && second.yardHear && boards.yardHear.at===second.yardHear.at);
  assert.deepEqual(boards.yardPoint,{x:100.6,z:0});
  walk(quiet,walker(112.4,0));assert.equal(quiet.yardHear,undefined);
  walk(quiet,walker(112.4,0,{vx:3.55}));assert(quiet.yardHear);
  for(const props of [{crouch:true},{vx:0},{hp:0}]){
    const idle=worker(102,0);walk(idle,walker(100,0,props));assert.equal(idle.yardHear,undefined);
  }
});

test("an unseen shot draws attention to a reachable wagon end, never the hidden runner",()=>{
  const e=worker(96,8), p=walker(104,8);
  yardGunshot([e],p,2);
  const waypoint={...e.yardPoint}, stamp={...e.yardHear};
  assert(waypoint.x<100 && waypoint.z>11.5);
  assert(canStep(waypoint,waypoint.x,waypoint.z));
  Object.assign(p,{x:104.5,z:7,crouch:true});
  for(let i=0;i<24;i++)yardFootsteps([e],[p],2+i/30,1/30);
  scanYard([e],[p],2.8);
  assert.deepEqual(e.yardPoint,waypoint);
  assert.deepEqual(e.yardHear,stamp);
  const timber = walker(100.6,1.05), nearby = worker(97.95,5);
  walk(nearby,timber);
  assert(nearby.yardHear && nearby.yardPoint.x<100 && nearby.yardPoint.z<2);
  const visible=walker(95.6,9);
  e.yaw=0;scanYard([e],[visible],3);
  assert.equal(e.yardHear,null);
  yardGunshot([e],p,3.02);
  assert.deepEqual(e.yardPoint,{x:95.6,z:9});
  e.attack=.31;yardGunshot([e],p,4.2);
  assert.equal(e.yardHear,null);
});

test("a heard stride pauses the watcher on the host clock and subsequent crouching preserves its last evidence",()=>{
  const game=new Campaign(), p=game.add(), mate=game.add();
  game.enterSafehouse([p,mate]);game.startRelay();game.startYard(true);
  const [e,...others]=game.enemies;for(const other of others)other.hp=0;
  Object.assign(e,{x:106.5,z:0,yaw:Math.PI/2});
  Object.assign(mate,{x:90,z:-16});Object.assign(p,{x:100.3,z:0,listenerStride:.78});
  game.command(p,{seq:1,life:p.life,kind:"input",yaw:0,pitch:0,dx:1,dz:0});
  game.tick(1/30);
  const snap=()=>game.snapshot().campaign.enemies.find(v=>v.id===e.id);
  const heard=snap();
  assert.deepEqual(heard.yardHear,{at:game.now,side:e.yardHear.side});
  assert.equal(heard.speed,0);assert(Math.abs(heard.gaze)>.4);
  assert(!("yardPoint" in heard));
  game.command(p,{seq:2,life:p.life,kind:"input",yaw:0,pitch:0,dx:0,dz:0,crouch:true});
  const start={x:e.x,z:e.z};
  for(let i=0;i<15;i++)game.tick(1/30);
  assert.equal(e.x,start.x);assert.equal(e.z,start.z);
  for(let i=0;i<15;i++)game.tick(1/30);
  assert(!snap().yardHear);
  assert(Math.hypot(e.x-start.x,e.z-start.z)>.03);
});
