import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { drivePartner } from "../tools/crew-partner.mjs";

const dt=1/30;
function setup() {
  const game=new Campaign(), human=game.add(), bot=game.add(), worker=game.enemies[0];
  game.enemies=[worker];
  Object.assign(human,{x:-.7,z:3.8});
  Object.assign(bot,{x:.6,z:3.3});
  Object.assign(worker,{x:.6,z:.1,yaw:Math.PI,stun:0});
  return {game,human,bot,worker};
}
function input(g,p,opts) {
  g.command(p,{kind:"input",seq:p.seq+1,life:p.life,dx:0,dz:0,yaw:0,pitch:0,...opts});
}
function tick(g,b,h,n) {
  for(let i=0;i<n;i++){drivePartner(g,b,h,dt);g.tick(dt);}
}

test("crouching alongside the leader holds fire on an unaware or searching worker",()=>{
  const {game,human,bot,worker}=setup();
  input(game,human,{crouch:true});
  tick(game,bot,human,4);
  assert(bot.crouch && !worker.alert);
  assert.equal(bot.fireEvent,0);
  worker.alert=true;worker.indoor.point={x:.6,z:-4};worker.indoor.until=game.now+3.6;
  worker.noiseTurn={at:game.now,side:-1};
  input(game,human,{crouch:true});
  tick(game,bot,human,10);
  assert.equal(bot.fireEvent,0);
  assert.equal(worker.hits,0);
  worker.yaw=0;
  for(let i=0;i<15;i++){input(game,human,{crouch:true});tick(game,bot,human,1);}
  assert(bot.fireEvent>0);
});

test("lowering into cover cancels a cached target before the next trigger",()=>{
  const {game,human,bot}=setup();
  bot.reloadAt=game.now+2;
  drivePartner(game,bot,human,dt);
  bot.reloadAt=0;
  input(game,human,{crouch:true});
  drivePartner(game,bot,human,dt);
  assert.equal(bot.fireEvent,0);
  assert.equal(bot.input.trigger,false);
});

test("a posted companion stays crouched while the standing leader moves, then closes the gap",()=>{
  const {game,human,bot}=setup();
  game.enemies=[];
  bot.partnerHold={x:bot.x,z:bot.z,epoch:game.epoch,at:game.now};
  Object.assign(human,{x:-.6,z:-3});
  tick(game,bot,human,20);
  assert(bot.crouch && !bot.input.sprint);
  assert(Math.hypot(bot.x-bot.partnerHold.x,bot.z-bot.partnerHold.z)<.02);
  const initialGap=Math.hypot(bot.x-human.x,bot.z-human.z);
  bot.partnerHold=null;
  tick(game,bot,human,25);
  assert(Math.hypot(bot.x-human.x,bot.z-human.z)<initialGap-1);
});

test("immediate contact and a fallen leader take priority over a quiet guard order",()=>{
  const {game,human,bot,worker}=setup();
  bot.partnerHold={x:bot.x,z:bot.z,epoch:game.epoch,at:game.now};
  Object.assign(worker,{x:bot.x,z:bot.z-.85});
  drivePartner(game,bot,human,dt);
  assert(bot.fireEvent || worker.hits);
  game.enemies=[];
  Object.assign(human,{hp:0,respawnAt:Infinity,x:-.75,z:1});
  Object.assign(bot,{hp:55,patches:1});
  const initialGap=Math.hypot(bot.x-human.x,bot.z-human.z);
  tick(game,bot,human,20);
  assert(Math.hypot(bot.x-human.x,bot.z-human.z)<initialGap-.5);
  tick(game,bot,human,150);
  assert(human.hp>0);
});
