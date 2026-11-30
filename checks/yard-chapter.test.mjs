import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkpointStore } from "../tools/checkpoint-store.mjs";
import { clearYardLine, operateYardPhone } from "./yard-line-fixture.mjs";
import { Campaign } from "../tools/campaign.mjs";
import { drivePartner } from "../tools/crew-partner.mjs";
import { scanYard, yardGoal, yardGunshot } from "../tools/yard-watch.mjs";
import { YARD_ENTRY, YARD_MUSTER, YARD_OFFSET, yardLayout, YARD_PHONES, yardPhoneAt } from "../src/yard.js";
import { floorAt } from "../src/route.js";

function act(game,player,kind,extra={}) {
  game.command(player,{kind,life:player.life,seq:player.seq+1,epoch:game.epoch,...extra});
}
function afterLift(store){
  const game=new Campaign(store),a=game.add(),b=game.add();
  Object.assign(a,{x:.55,z:-15.2}); Object.assign(b,{x:1.25,z:-15.2});
  game.enterSafehouse([a,b]); game.startRelay();
  game.stage="lift";game.progress=.99;game.tick(.035);
  assert.equal(game.stage,"won");
  return {game,a,b};
}
function enter(room){
  const {a,b,game}=room;
  act(game,a,"yard-vote");act(game,b,"yard-vote");
  assert.equal(game.stage,"yard");assert.equal(game.chapter,3);
}

test("the crew can change its decision at the lift and must place two valid votes",()=>{
  const {a,b,game}=afterLift();
  const epoch=game.epoch;
  act(game,a,"yard-vote",{epoch:epoch-1});assert.equal(game.yardVotes.size,0);
  act(game,a,"yard-vote");act(game,a,"cancel-ready");assert.equal(game.yardVotes.size,0);
  act(game,a,"retry");act(game,b,"yard-vote");
  assert.equal(game.stage,"won");assert.deepEqual(game.snapshot().campaign.yardVotes,[1]);
  act(game,a,"yard-vote");assert.equal(game.epoch,epoch+1);assert.equal(game.chapter,3);
  assert.equal(game.snapshot().campaign.cargo,null);assert.deepEqual(game.snapshot().campaign.yardArrived,[]);
  assert.equal(game.enemies.filter(e=>!e.sleeping).length,3);
  assert.equal(game.enemies.filter(e=>e.sleeping).length,3);assert(a.x>99 && b.x>100 && b.z===YARD_ENTRY.z);
  const hp=a.hp,peerHp=b.hp;
  for(let i=0;i<80;i++)game.tick(1/30);
  assert.equal(a.hp,hp);assert.equal(b.hp,peerHp);
});

test("night-yard checkpoint keeps carried equipment through team defeat and slot exchange after reopening",()=>{
  let saved;
  const store={read:()=>({record:saved}),write:r=>(saved=structuredClone(r))};
  const room=afterLift(store),{a,b,game}=room;
  Object.assign(a,{hp:63,slot:0,ammo:[2,5],reserve:[3,17],patches:1,lamp:true});
  Object.assign(b,{hp:81,slot:1,ammo:[1,2],reserve:[6,4]});
  enter(room);
  assert.equal(saved.version,2);assert.equal(saved.map,"night-yard");assert.deepEqual(saved.damage,[]);
  assert.equal(a.hp,63); assert.deepEqual(a.reserve,[3,17]);
  a.ammo[0]=0;a.hp=b.hp=0;a.respawnAt=b.respawnAt=Infinity;game.tick(.03);assert.equal(game.stage,"lost");
  act(game,a,"retry");act(game,b,"retry");
  assert.equal(game.stage,"yard");assert.equal(a.hp,63);assert.deepEqual(a.ammo,[2,5]);assert.equal(a.lamp,true);
  const next=new Campaign(store),first=next.add(),second=next.add();
  assert.equal(next.snapshot().campaign.departure.chapter,3);
  act(next,first,"choose-start",{pick:1});act(next,second,"choose-start",{pick:0});
  assert.equal(next.stage,"yard");assert.equal(first.hp,81);assert.equal(second.hp,63);
  assert.notEqual(first.x,second.x);
});

test("one survivor reaching muster is not a win, and the AI can finish beside a human",()=>{
  const {game,a,b}=afterLift();
  act(game,a,"yard-vote");drivePartner(game,b,a,.03);
  assert.equal(game.stage,"yard");
  Object.assign(a,YARD_PHONES.crank.access);
  Object.assign(b,{x:104.1,z:-13.7});
  for(let i=0;i<180 && game.yardLine.clearedAt===null;i++){
    operateYardPhone(game,a);drivePartner(game,b,a,1/30);game.tick(1/30);
  }
  assert.equal(game.yardLine.line,b.id);assert.notEqual(game.yardLine.clearedAt,null);
  Object.assign(a,{x:YARD_MUSTER.x-.50,z:YARD_MUSTER.z});
  Object.assign(b,{x:104.1,z:-13.7});
  for(let i=0;i<100;i++){
    if(game.stage==="won")break;
    drivePartner(game,b,a,1/30);game.tick(1/30);
    if(i===0)assert.deepEqual(game.snapshot().campaign.yardArrived,[0]);
  }
  assert.equal(game.stage,"won");
  const state=game.snapshot().campaign;
  assert.deepEqual(state.yardArrived,[0,1]);assert(state.report.crew.every(p=>p.assembled));
  act(game,a,"yard-vote");assert.equal(game.stage,"won");assert.equal(game.yardVotes.size,0);
  act(game,a,"retry");drivePartner(game,b,a,1/30);assert.equal(game.chapter,1);
});

test("a wagon blocks tracking; one visible runner makes the other worker head for the opening",()=>{
  const {game,a,b}=afterLift();enter({game,a,b});
  const [watch,cut,third]=game.enemies;third.hp=0;
  Object.assign(watch,{x:103.5,z:6,yaw:-Math.PI/2});Object.assign(cut,{x:96,z:-6,yaw:0});
  Object.assign(a,{x:97,z:6});Object.assign(b,{x:91.6,z:-10.3});
  scanYard(game.enemies,[a,b],1);assert.equal(watch.yardPoint,undefined);
  Object.assign(a,{x:103.5,z:8.5});watch.yaw=0;
  scanYard(game.enemies,[a,b],2);
  assert.deepEqual(watch.yardPoint,{x:103.5,z:8.5});
  assert.deepEqual(cut.yardPoint,{x:103,z:0});
  assert.equal(floorAt(cut.yardPoint.x,cut.yardPoint.z),0);
  Object.assign(a,{x:97,z:7});scanYard(game.enemies,[a,b],2.4);
  assert.deepEqual(watch.yardPoint,{x:103.5,z:8.5});
  yardGoal(watch,9);assert.equal(watch.alert,false);
  yardGunshot(game.enemies,a,9);a.z++;
  assert(watch.yardPoint.x>100 && watch.yardPoint.z<2,"the unseen shot leads to the audible end on the worker’s side");
});

for (const lane of ["high", "low"]) {
  test("a human using the " + lane + " route and a fighting AI partner get out together", () => {
    const room = afterLift(), { game, a, b } = room;
    enter(room);
    const phone = lane === "high" ? "crank" : "line";
    const {x:phoneX,z:phoneZ}=YARD_PHONES[phone].access;
    const route=yardLayout.routes[lane];
    const points = [...route.slice(0,-1),[phoneX-YARD_OFFSET,0,phoneZ],route.at(-2),route.at(-1)];
    let next = 0, alertFrames = 0;
    for (let tick = 0; tick < 1800 && game.stage === "yard"; tick++) {
      while (next < points.length && Math.hypot(
        points[next][0] + YARD_OFFSET - a.x, points[next][2] - a.z,
      ) < .24 && !(next === route.length-1 && game.yardLine.clearedAt === null)) next++;
      const [x,,z] = points[next] ?? points.at(-1);
      const yaw = Math.atan2(a.x - (YARD_OFFSET + x), a.z - z);
      const using=next===route.length-1 && yardPhoneAt(a)===phone && game.yardLine.clearedAt===null;
      if(using) operateYardPhone(game,a);
      else act(game, a, "input", { yaw, pitch:0, dx:0, dz:next === points.length ? 0 : -1, sprint:true });
      if(next===route.length-1 && game.yardLine.clearedAt!==null)next++;
      if (!using && tick % 28 === 0 && a.hp && game.enemies.some(e => e.hp && Math.hypot(e.x-a.x, e.z-a.z)<1.25))
        act(game, a, "shove");
      drivePartner(game, b, a, 1/30);
      game.tick(1/30);
      if (game.enemies.some(e => e.alert)) alertFrames++;
    }
    assert.equal(game.stage, "won");
    assert(alertFrames > 30);
    assert(game.enemies.some(e => e.hits > 0));
    assert(game.report.crew.every(p => p.assembled));
  });
}

test("the AI leaves the high platform and crosses between the wagons to revive a fallen runner", () => {
  const room = afterLift(), { game, a, b } = room;
  enter(room);
  const cross = yardLayout.routes.cross;
  Object.assign(a, {x:cross.at(-1)[0] + YARD_OFFSET, z:0, hp:0, downAt:game.now, respawnAt:Infinity});
  Object.assign(b, {x:cross[0][0] + YARD_OFFSET, z:0});
  let usedCrossing = false;
  for (let tick = 0; tick < 900 && !a.hp && game.stage === "yard"; tick++) {
    drivePartner(game, b, a, 1/30);
    game.tick(1/30);
    if (Math.abs(b.x-YARD_OFFSET)<.8 && Math.abs(b.z)<2) usedCrossing = true;
  }
  assert(usedCrossing);
  assert.equal(a.hp,45);
  assert.equal(b.rescues,1);
});

for (const phase of ["yard", "won", "lost"]) {
  test("retrying a failed lift save during " + phase + " keeps the original time and loadout on disk", t => {
    const dir = mkdtempSync(join(tmpdir(), "yard-save-"));
    t.after(() => rmSync(dir, {recursive:true, force:true}));
    const disk = checkpointStore(dir), attempts = [];
    const store = {
      read: () => disk.read(),
      write(record) {
        if (record.map === "night-yard") {
          attempts.push(structuredClone(record));
          if (attempts.length < 3) throw Error("temporary write failure");
        }
        return disk.write(record);
      },
    };
    const room = afterLift(store), {game, a, b} = room;
    a.hp = 69; a.ammo[0] = 3; a.patches = 2;
    enter(room);
    assert.equal(game.saveResult, "failed");
    a.ammo[0] = 0; a.patches = 0;
    if (phase === "won") {
      clearYardLine(game,a,b);
      Object.assign(a, {x:103.5,z:-16.8}); Object.assign(b, {x:104.5,z:-16.8});
    } else if (phase === "lost") {
      a.hp=b.hp=0; a.respawnAt=b.respawnAt=Infinity;
    }
    game.tick(1/30);
    assert.equal(game.stage,phase);
    act(game, a, "save-again", {epoch:game.epoch-1}); assert.equal(attempts.length,1);
    act(game, a, "save-again"); assert.equal(attempts.length,2);
    act(game, b, "save-again"); assert.equal(attempts.length,2);
    for (let i=0;i<31;i++)game.tick(1/30);
    act(game, b, "save-again");
    assert.equal(game.saveResult,"saved");assert.equal(attempts.length,3);
    assert.deepEqual(attempts[2],attempts[0]);
    assert.deepEqual(disk.read().record,attempts[0]);
    const restored=new Campaign(checkpointStore(dir)),first=restored.add(),second=restored.add();
    act(restored,first,"choose-start",{pick:0});act(restored,second,"choose-start",{pick:1});
    assert.equal(restored.stage,"yard");
    assert.equal(first.hp,69);assert.equal(first.ammo[0],3);assert.equal(first.patches,2);
  });
}
