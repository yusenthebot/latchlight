import assert from "node:assert/strict";
import test from "node:test";
import {Campaign} from "../tools/campaign.mjs";
import {drivePartner} from "../tools/crew-partner.mjs";
import {casePassRequest,clearCasePass} from "../src/case-pass.js";
import {RECORDER,DOCK,SWITCH,packStations,atPack,relayNear} from "../src/chapter.js";
import {ROLLER} from "../src/transfer-gallery.js";

const dt=1/30;
function command(g,p,kind,extra={}) {
  g.command(p,{kind,life:p.life,seq:p.seq+1,...extra});
}
function controls(g,p,use,extra={}) {
  command(g,p,"input",{dx:0,dz:0,yaw:p.yaw,pitch:0,use,...extra});
}
function room(owner=0) {
  const g=new Campaign(), a=g.add(), b=g.add(), team=[a,b];
  g.enterSafehouse(team);
  g.startRelay();
  g.enemies=[];
  Object.assign(team[owner],RECORDER);
  controls(g,team[owner],true);
  g.tick(dt);
  assert.equal(g.cargo.carrier,owner);
  Object.assign(a,{x:-.55,z:0,yaw:-Math.PI/2});
  Object.assign(b,{x:.55,z:0,yaw:Math.PI/2});
  const hold=(n,first=true,second=true)=>{
    for(let i=0;i<n;i++){controls(g,a,first);controls(g,b,second);g.tick(dt);}
  };
  hold(1,false,false);
  return {g,a,b,hold};
}

for (const owner of [0,1]) test("either seat transfers the carried recorder once, after a fresh uninterrupted half second: "+owner,()=>{
  const {g,a,b,hold}=room(owner);
  const receiver=1-owner;
  const dispatch=g.cargo.dispatch;
  assert.deepEqual(g.cargo.pass,{from:owner,to:receiver,offering:false,accepting:false,progress:0});
  assert.equal(g.cargo.passInvite,3);
  hold(12,true,false);
  assert.equal(g.cargo.pass.progress,0);
  assert.equal(g.cargo.pass.offering,owner===0);
  hold(8);
  assert(g.cargo.pass.progress>.5);
  // The UI's pause sends a normal blank input. Even release-and-repress
  // between successive room ticks must cancel the previous grip.
  controls(g,b,false); controls(g,b,true);
  assert.equal(g.cargo.pass.progress,0);
  hold(14);
  assert.equal(g.cargo.carrier,owner);
  hold(1);
  assert.equal(g.cargo.carrier,receiver);
  assert.equal(g.cargo.pass,null);
  assert.equal(g.cargo.release,null);
  assert.equal(g.cargo.dropped,false);
  assert.equal(g.cargo.dispatch,dispatch);
  assert.equal(g.cargo.finalCourier,null);
  hold(35);
  assert.equal(g.cargo.carrier,receiver);
  const pass=g.snapshot().events.filter(e=>e.kind==="case-pass");
  assert.equal(pass.length,1);
  assert.deepEqual([pass[0].from,pass[0].to],[owner,receiver]);
  hold(18,false,true);
  hold(20);
  assert.equal(g.cargo.carrier,receiver,"both seats must release before handing back");
  hold(1,false,false);hold(15);
  assert.equal(g.cargo.carrier,owner);
});

test("moving, facing away, live obstructions, and loading or docking stations prevent a pass",()=>{
  const {g,a,b,hold}=room();
  b.yaw=a.yaw;
  hold(18);
  assert.equal(g.cargo.pass,null);
  assert.equal(g.cargo.passInvite,1);
  b.yaw=Math.PI/2;
  controls(g,a,true,{dx:1}); controls(g,b,true); g.tick(dt);
  assert.equal(g.cargo.pass,null);
  Object.assign(a,{x:26.17,z:12.71});
  Object.assign(b,{x:27.37,z:12.71});
  hold(20);
  assert.equal(g.cargo.pass,null);
  assert.equal(g.cargo.passInvite,0);
  assert.equal(g.cargo.carrier,0);
  Object.assign(a,DOCK);Object.assign(b,{x:a.x+.7,z:a.z});
  hold(17);
  assert(g.cargo.docking && !g.cargo.operating && !g.cargo.pass);
  Object.assign(b,SWITCH);
  hold(49);
  assert.equal(g.stage,"egress");
  const roller=room();
  Object.assign(roller.a,ROLLER.loadAccess);
  Object.assign(roller.b,{x:roller.a.x+.75,z:roller.a.z});
  roller.hold(1);
  assert(roller.g.cargo.roller && !roller.g.cargo.pass && roller.g.cargo.carrier===null);
  assert(!roller.g.events.some(e=>e.kind==="case-pass"));
});

test("combat breaks the active grip and requires the fighter to release E before trying again",()=>{
  for (const action of ["trigger","reload","shove","hit"]) {
    const {g,a,b,hold}=room();
    hold(7);
    if(action==="reload"){a.ammo[a.slot]--;command(g,a,"reload");assert(a.reloadAt>0);}
    else if(action==="shove"){command(g,a,"shove");assert(a.shoveAt>g.now);}
    else if(action==="hit") a.interrupted=true;
    controls(g,a,true,{trigger:action==="trigger"}); controls(g,b,true);g.tick(dt);
    if(action==="trigger") assert(a.fireEvent>0);
    assert.equal(g.cargo.pass.progress,0);
    assert(a.useLatch);
    hold(100);
    assert.equal(g.cargo.carrier,0,action);
    hold(1,false,true); hold(15);
    assert.equal(g.cargo.carrier,1,action);
  }
});

test("G drops the single case mid-pass, incapacitation prioritizes aid, and disconnect cleanup discards progress",()=>{
  const {g,a,b,hold}=room();
  hold(5);
  clearCasePass(g.cargo);
  assert.equal(g.snapshot().campaign.cargo.pass,null);
  hold(10);
  assert.equal(g.cargo.carrier,0);
  command(g,a,"drop");hold(1);
  assert(!g.cargo.pass && g.cargo.dropped && g.cargo.carrier===null);
  hold(1,false,false);
  const other=room();
  other.hold(6);
  Object.assign(other.b,{hp:0,downAt:other.g.now,respawnAt:Infinity});
  other.hold(3);
  assert(other.b.aid>0 && other.g.cargo.pass===null && other.g.cargo.carrier===0);
  assert(!other.g.events.some(e=>e.kind==="case-pass"));
});

test("an accepted reload followed by a weapon switch cannot hide its interruption between ticks",()=>{
  const {g,a,hold}=room();
  hold(10);
  a.ammo[a.slot]--;
  command(g,a,"reload");
  command(g,a,"slot",{slot:1-a.slot});
  assert.equal(a.reloadAt,0);
  assert(a.useLatch && !g.cargo.pass.offering && g.cargo.pass.progress===0);
  hold(20);
  assert.equal(g.cargo.carrier,0);
});

test("a personal drawer takes E from its assigned seat in either carrying role and a searched drawer allows a pass",()=>{
  for (const drawerSeat of [0,1]) for (const owner of [0,1]) {
    const {g,a,b,hold}=room(owner), team=[a,b];
    const searcher=team[drawerSeat], other=team[1-drawerSeat];
    const place=packStations[drawerSeat];
    Object.assign(searcher,{x:place.x,z:place.z,yaw:-Math.PI/2});
    Object.assign(other,{x:place.x+1.05,z:place.z,yaw:Math.PI/2});
    assert(atPack(searcher) && !atPack(other));
    hold(20);
    assert.equal(g.cargo.pass,null);
    assert.equal(g.cargo.passInvite,0);
    assert.equal(g.cargo.carrier,owner);
    assert(searcher.looting>.6 && !searcher.collected);
    hold(40);
    assert(searcher.collected && searcher.useLatch);
    assert.equal(g.cargo.carrier,owner,"finishing the drawer keeps that E press spent");
    hold(1,false,false);hold(15);
    assert.equal(g.cargo.carrier,1-owner);
    // Switch places: the other seat faces the already-used drawer, which
    // belongs to the searcher. Standing there must not reserve its E.
    Object.assign(other,{x:place.x,z:place.z,yaw:-Math.PI/2});
    Object.assign(searcher,{x:place.x+1.05,z:place.z,yaw:Math.PI/2});
    assert(!other.collected && !atPack(other));
    hold(1,false,false);hold(15);
    assert.equal(g.cargo.carrier,owner);
  }
});

test("a computer partner at its own unopened drawer uses it before accepting the recorder",()=>{
  const {g,a:human,b:bot}=room();
  Object.assign(bot,{x:packStations[1].x,z:packStations[1].z,yaw:-Math.PI/2});
  Object.assign(human,{x:bot.x+1.05,z:bot.z,yaw:Math.PI/2});
  for(let tick=0;tick<20;tick++){
    controls(g,human,true); drivePartner(g,bot,human,dt); g.tick(dt);
  }
  assert(bot.looting>.6 && !bot.collected);
  assert.equal(g.cargo.pass,null);
  assert.equal(g.cargo.passInvite,0);
  assert.equal(g.cargo.carrier,human.id);
});

test("E-down from the receiver and G from the carrier in the same tick leaves the case on the floor",()=>{
  for (const owner of [0,1]) {
    const {g,a,b,hold}=room(owner), team=[a,b], carrier=team[owner], receiver=team[1-owner];
    a.x=-.35; b.x=.35;
    hold(1,owner===0,owner===1);
    assert(g.cargo.pass.offering && !g.cargo.pass.accepting);
    controls(g,receiver,true);
    command(g,carrier,"drop");
    assert(relayNear(receiver,g.cargo,1.15),"the receiver is in real pickup range");
    hold(20);
    assert(g.cargo.dropped && g.cargo.carrier===null && !g.cargo.pass);
    assert(receiver.useLatch);
    hold(1,owner===0,owner===1);hold(1);
    assert.equal(g.cargo.carrier,receiver.id);
  }
});

for(const owner of [0,1]) test("computer partner only approaches to give or receive after the human requests it: "+owner,()=>{
  const {g,a:human,b:bot}=room(owner);
  Object.assign(human,{x:-1.05,z:0});Object.assign(bot,{x:1.05,z:0,yaw:0});
  const drive=use=>{controls(g,human,use);drivePartner(g,bot,human,dt);g.tick(dt);};
  // Opening the invitation does not issue a command or transfer the case.
  assert(casePassRequest(human,bot,g.blocksMovement));
  drive(false);
  assert.equal(g.cargo.carrier,owner);
  assert(g.cargo.passInvite&1);
  for(let i=0;i<150 && g.cargo.carrier===owner;i++)drive(true);
  assert.equal(g.cargo.carrier,1-owner);
  for(let i=0;i<35;i++)drive(true);
  assert.equal(g.cargo.carrier,1-owner);
  assert.equal(g.snapshot().events.filter(e=>e.kind==="case-pass").length,1);
});
