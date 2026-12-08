import assert from "node:assert/strict";
import test from "node:test";
import { Campaign } from "../tools/campaign.mjs";
import { drivePartner } from "../tools/crew-partner.mjs";
import { canStep } from "../src/route.js";
import { YARD_MUSTER, YARD_PHONES, yardPhoneAt } from "../src/yard.js";
import { operateYardPhone } from "./yard-line-fixture.mjs";

const dt=1/30;
function room(){
  const c=new Campaign(),a=c.add(),b=c.add();c.enterSafehouse([a,b]);c.startRelay();c.startYard(true);
  c.enemies=[];
  return {c,a,b};
}
function hold(c,p,q,ticks){
  for(let t=0;t<ticks;t++){
    if(p)operateYardPhone(c,p);if(q)operateYardPhone(c,q);
    c.tick(dt);
  }
}
function atGate(p,side){Object.assign(p,{x:YARD_MUSTER.x+side*.46,z:YARD_MUSTER.z});}
function cmd(c,p,kind){c.command(p,{kind,seq:p.seq+1,epoch:c.epoch,life:p.life});}

test("a held phone stays with its first operator until release, including a frozen disconnect",()=>{
  for (const side of ["crank","line"]) {
    const {c,a,b}=room(), access=YARD_PHONES[side].access;
    Object.assign(a,{x:access.x-.23,z:access.z});
    hold(c,a,null,1);
    Object.assign(b,{x:access.x+.23,z:access.z});
    hold(c,a,b,8);
    assert.equal(c.snapshot().campaign.yardLine[side],a.id);
    operateYardPhone(c,a,false);
    hold(c,null,b,1);
    assert.equal(c.snapshot().campaign.yardLine[side],b.id);
    hold(c,a,b,8);
    assert.equal(c.snapshot().campaign.yardLine[side],b.id);

    for (const p of [a,b]) p.input={dx:0,dz:0};
    assert.equal(c.snapshot().campaign.yardLine[side],null);
    hold(c,a,b,1);
    assert.equal(c.snapshot().campaign.yardLine[side],a.id);
    assert.equal(c.yardLine.progress,0);
  }
});

test("two different living operators on the yard side are required before both survivors can leave",()=>{
  const {c,a,b}=room();
  atGate(a,-1);atGate(b,1);hold(c,a,b,85);
  assert.equal(c.stage,"yard");assert.deepEqual(c.snapshot().campaign.yardArrived,[0,1]);
  for(const [side,phone] of [["crank",YARD_PHONES.crank],["line",YARD_PHONES.line]]){
    assert(canStep(phone.access,phone.access.x,phone.access.z));assert.equal(yardPhoneAt(phone.access),side);
    assert.equal(yardPhoneAt({x:phone.x,z:-16.7}),null);
    assert.equal(yardPhoneAt({x:phone.x+1.2,z:phone.access.z}),null);
  }
  Object.assign(a,YARD_PHONES.crank.access);Object.assign(b,{x:a.x+.58,z:a.z});
  hold(c,a,b,25);assert.equal(c.yardLine.progress,0);
  Object.assign(a,YARD_PHONES.line.access);Object.assign(b,YARD_PHONES.crank.access);
  hold(c,null,b,25); // the first seat's controls expire, then the crank alone can do no work
  const partial=c.yardLine.progress;hold(c,null,b,10);assert.equal(c.yardLine.progress,partial);
  assert.deepEqual(c.snapshot().campaign.yardLine,{progress:partial,line:null,crank:1,clearedAt:null});
  hold(c,a,b,24);
  const paused=c.yardLine.progress;assert(paused>partial && paused<1);
  operateYardPhone(c,a,false);hold(c,null,b,15);assert.equal(c.yardLine.progress,paused);

  // A reserved disconnect clears both input packets while the host clock is frozen.
  a.input=b.input={dx:0,dz:0};const frozen=c.snapshot().campaign.yardLine;
  assert.deepEqual(frozen,{progress:paused,line:null,crank:null,clearedAt:null});
  assert.deepEqual(c.snapshot().campaign.yardLine,frozen);
  hold(c,a,b,80);const stamp=c.yardLine.clearedAt;
  assert(stamp>0);assert.deepEqual(c.yardLine,{progress:1,line:a.id,crank:b.id,clearedAt:stamp});
  const events=c.snapshot().events.filter(e=>e.kind==="yard-line-confirm");
  assert.deepEqual(events.map(({eid,...e})=>e),[{kind:"yard-line-confirm",cue:"clear",at:stamp,
    line:a.id,crank:b.id,x:104,z:-16.2}]);
  operateYardPhone(c,a,false);operateYardPhone(c,b,false);c.tick(dt);
  assert.deepEqual(c.snapshot().campaign.yardLine,c.yardLine);
  assert.equal(c.snapshot().events.length,0);
  atGate(a,-1);c.tick(dt);assert.equal(c.stage,"yard");
  atGate(b,1);c.tick(dt);assert.equal(c.stage,"won");
  assert.deepEqual(c.history[2].events.filter(e=>e.kind==="line"),
    [{kind:"line",actor:b.id,target:a.id,area:"北侧集合门",seconds:Math.floor(stamp-c.startedAt)}]);
});

test("loss during a call and retry restore both operators, progress and confirmation to chapter entry",()=>{
  const {c,a,b}=room();
  Object.assign(a,YARD_PHONES.crank.access);Object.assign(b,YARD_PHONES.line.access);
  hold(c,a,b,40);assert(c.yardLine.progress>.4);
  b.hp=0;b.respawnAt=Infinity;
  const paused=c.yardLine.progress;hold(c,a,null,15);
  assert.equal(c.yardLine.progress,paused);assert.equal(c.snapshot().campaign.yardLine.line,null);
  a.hp=0;a.respawnAt=Infinity;c.tick(dt);assert.equal(c.stage,"lost");
  assert.equal(c.snapshot().campaign.yardLine.crank,null);
  cmd(c,a,"retry");cmd(c,b,"retry");
  assert.deepEqual(c.snapshot().campaign.yardLine,{progress:0,crank:null,line:null,clearedAt:null});
  assert.equal(c.chapterEvents.length,0);
});

for(const chosen of ["crank","line"]){
  test("the AI takes the other handset, can leave it for rescue, then holds through confirmation: "+chosen,()=>{
    const {c,a,b}=room(), other=chosen==="crank"?"line":"crank";
    Object.assign(a,YARD_PHONES[chosen].access);Object.assign(b,{x:104,z:-13.4});
    for(let t=0;t<180 && !(c.yardLine.progress>.12);t++){
      operateYardPhone(c,a);drivePartner(c,b,a,dt);c.tick(dt);
    }
    assert.equal(c.yardLine[other],b.id);const started=c.yardLine.progress;assert(started>0);
    a.hp=0;a.downAt=c.now;a.respawnAt=Infinity;
    for(let t=0;t<350 && !a.hp;t++){drivePartner(c,b,a,dt);c.tick(dt);}
    assert.equal(a.hp,45);assert.equal(b.rescues,1);assert.equal(c.yardLine.progress,started);
    for(let t=0;t<270 && c.yardLine.clearedAt===null;t++){
      operateYardPhone(c,a);drivePartner(c,b,a,dt);c.tick(dt);
    }
    assert.notEqual(c.yardLine.clearedAt,null);assert.equal(c.yardLine[chosen],a.id);
    assert.equal(c.yardLine[other],b.id);
  });
}

test("a standing player steps into hand reach, while a crouching player can stay in cover",()=>{
  for (const side of ["crank","line"]) {
    const {c,a}=room(), target=YARD_PHONES[side].access;
    Object.assign(a,{x:target.x,z:target.z+.64});
    for(let n=0;n<15;n++){
      c.command(a,{kind:"input",life:a.life,seq:a.seq+1,dx:0,dz:0,crouch:true,use:true,yaw:0,pitch:0});
      c.tick(dt);
    }
    assert.equal(c.yardLine[side],null);
    assert.equal(a.z,target.z+.64);
    hold(c,a,null,1);
    assert(a.z<target.z+.64 && a.z>target.z+.58);
    assert(a.vz < -1, "the partner sees a step toward the control");
    assert.equal(c.yardLine[side],null);
    hold(c,a,null,24);
    assert.equal(c.yardLine[side],a.id);
    assert(Math.abs(a.z-target.z)<=.10);
    assert.equal(a.vz,0);
  }
});
