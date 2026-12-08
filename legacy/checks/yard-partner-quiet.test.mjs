import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { drivePartner } from "../tools/crew-partner.mjs";

test("the trailing AI ducks under the curtain after a standing leader has cleared it",()=>{
  const g=new Campaign(), human=g.add(), bot=g.add();
  g.enterSafehouse([human,bot]);g.startRelay();g.startYard(true);
  for(const enemy of g.enemies)enemy.hp=0;
  Object.assign(human,{x:106.5,z:1});
  Object.assign(bot,{x:106.5,z:5.35});
  let crossed=false, standingAgain=false;
  for(let i=0;i<180;i++){
    const last=bot.z;
    drivePartner(g,bot,human,1/30);
    g.tick(1/30);
    if(last>4 && bot.z<=4){crossed=true;assert(bot.crouch);}
    if(crossed && bot.z<3 && !bot.crouch) standingAgain=true;
  }
  assert.equal(human.input.crouch,false);
  assert(crossed && standingAgain);
  assert.equal(g.yardAlarm,null);
});
