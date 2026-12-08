import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { atShiftLog, supplyRoute } from "../src/shift-log.js";
import { mapGuide, taskMarker } from "../src/wayfinding.js";
import { packStations } from "../src/chapter.js";

function setup() {
  const game = new Campaign(), a = game.add(), b = game.add();
  for (const enemy of game.enemies) enemy.hp = 0;
  return {game,a,b};
}
function use(game,p,yaw=-Math.PI/2) {
  game.command(p,{kind:"input", dx:0, dz:0, yaw, pitch:0, use:true, life:p.life, seq:p.seq+1});
}
test("either reader shares the route once without giving out either personal pack", () => {
  for (const id of [0,1]) {
    const {game,a,b}=setup(), team=[a,b];
    assert.equal(supplyRoute(game.snapshot().campaign,a),null);
    const reader=team[id];
    Object.assign(reader,{x:4.91,z:-5.97});
    use(game,reader,Math.PI/2);
    game.tick(1/30);
    assert.equal(game.logReader,null);
    use(game,reader);
    game.tick(1/30);
    const frame=game.snapshot();
    assert.equal(frame.campaign.logReader,id);
    assert.equal(frame.events.filter(e=>e.kind==="shift-log").length,1);
    const guide=mapGuide(b,a,taskMarker(game,b),"supplies",null,supplyRoute(game,b));
    assert.equal(guide.targetArea,"收货库");
    assert(team.every(p=>!p.collected && p.patches===0 && supplyRoute(game,p)));
    for(let i=0;i<4;i++){use(game,reader);game.tick(1/30);}
    assert.equal(game.events.filter(e=>e.kind==="shift-log").length,0);
    a.collected=true;
    assert(!supplyRoute(game,a) && supplyRoute(game,b));
    game.begin();
    assert.equal(game.logReader,null);
    assert.equal(supplyRoute(game,b),null);
  }
});
test("the sheet cannot be read through the wall or while rescuing a partner", () => {
  const {game,a,b}=setup();
  assert(!atShiftLog({x:6.4,z:-5.97,yaw:Math.PI/2}));
  Object.assign(a,{x:4.89,z:-5.97});
  Object.assign(b,{x:4.84,z:-6.47,hp:0,respawnAt:Infinity});
  use(game,a);
  game.tick(1/30);
  assert(b.aid>0 && game.logReader===null);
});
test("walking straight to the cart discovers it for the squad even without the sheet", () => {
  const {game,a,b}=setup();
  Object.assign(b,packStations[1]);
  game.tick(1/30);
  assert.equal(game.logReader,null);
  assert(game.cartSighted && supplyRoute(game.snapshot().campaign,a));
  for(let i=0;i<50;i++){use(game,b);game.tick(1/30);}
  assert.equal(b.patches,1);
  assert(!supplyRoute(game,b) && supplyRoute(game,a));
});
