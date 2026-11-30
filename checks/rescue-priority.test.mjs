import test from "node:test";
import assert from "node:assert/strict";
import { probeRescuePriority } from "./rescue-priority-probe.mjs";
import { Campaign } from "../tools/campaign.mjs";
import { withinRescueReach } from "../src/route.js";
import { newRoverGuide } from "../src/rover-guide.js";
import { rallyGuide } from "../src/rally-guide.js";
import { englishHud } from "../src/hud-english.js";

test("both seats can keep E held while stepping up to a casualty at the receiving bell or shift log", async () => {
  await probeRescuePriority();
});

test("a robot crossing the reach line drops the grip, and both radio views follow the host's current access", () => {
  const game = new Campaign(), medic=game.add(), casualty=game.add();
  game.enemies=[];
  Object.assign(medic,{x:-.71,z:2});
  Object.assign(casualty,{x:.71,z:2,hp:0,respawnAt:Infinity});
  const advance = () => {
    game.command(medic,{kind:"input",life:medic.life,seq:medic.seq+1,dx:0,dz:0,yaw:0,pitch:0,use:true});
    game.tick(1/30);
    return game.snapshot().campaign.rescueAccess;
  };
  let access=advance();
  assert.equal(access,"clear");
  assert(casualty.aid>0);
  game.guide={...newRoverGuide(),x:0,z:2};
  access=advance();
  assert.equal(access,"blocked");
  assert.equal(casualty.aid,0);
  const rally=rallyGuide(()=>access);
  const call={type:"rescue",ack:true,id:42,epoch:game.epoch,x:casualty.x,z:casualty.z};
  assert.equal(rally(medic,0,call).text,"搭档在遮挡另一侧");
  assert.equal(rally(casualty,0,call,medic).text,"搭档在遮挡另一侧");
  assert.match(englishHud("绕过遮挡，靠近搭档后按住 E"),/around the obstruction.*hold E/);
  game.guide.z+=1.6;
  access=advance();
  assert.equal(access,"clear");
  assert.equal(casualty.aid,1/30);
  assert.equal(rally(casualty,0,call,medic),null);
  assert.equal(rally(medic,0,call).text,"已到搭档身边");
});

test("a casualty behind the receiving wall cannot claim E and a used station still needs a fresh press", () => {
  const game = new Campaign(), medic = game.add(), casualty = game.add();
  game.enemies = [];
  Object.assign(medic,{x:12.9,z:-7.35});
  Object.assign(casualty,{x:12.9,z:-8.45,hp:0,downAt:game.now,respawnAt:Infinity});
  const hold = use => {
    game.command(medic,{kind:"input",life:medic.life,seq:medic.seq+1,dx:0,dz:0,yaw:0,pitch:0,use});
    game.tick(1/30);
  };
  assert(!withinRescueReach(medic,casualty));
  hold(true);
  assert.equal(game.bellAt,game.now);
  assert.equal(casualty.aid,0);
  Object.assign(casualty,{x:12.45,z:-7.33});
  assert(withinRescueReach(medic,casualty));
  hold(true);
  assert.equal(casualty.aid,0);
  hold(false);
  hold(true);
  assert.equal(casualty.aid,1/30);
});
