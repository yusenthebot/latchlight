import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearYardLine } from "./yard-line-fixture.mjs";
import { Campaign } from "../tools/campaign.mjs";
import { checkpointStore } from "../tools/checkpoint-store.mjs";
import { mapArea } from "../src/wayfinding.js";
import { RECORDER, DOCK, SWITCH, GENERATOR_ACCESS, RENDEZVOUS } from "../src/chapter.js";
import { YARD_MUSTER } from "../src/yard.js";
import { historyEventLimit } from "../tools/action-history.mjs";

const dt=1/30;
function act(c,p,kind,extra={}) {
  c.command(p,{kind,seq:p.seq+1,life:p.life,epoch:c.epoch,dx:0,dz:0,yaw:0,pitch:0,...extra});
}
function time(c,steps,fn) {
  for(let i=0;i<steps;i++){fn?.();c.tick(dt);}
}
function room(store) {
  const c=new Campaign(store), a=c.add(), b=c.add();
  return {c,a,b};
}
function claim(store,first) {
  const r=room(store);
  act(r.c,r.a,"choose-start",{pick:first});act(r.c,r.b,"choose-start",{pick:1-first});
  return r;
}
function rescue({c,a,b},p) {
  Object.assign(a,{x:p.x-.4,z:p.z});
  Object.assign(b,{...p,hp:0,downAt:c.now,respawnAt:Infinity});
  const before=a.rescues;
  for(let i=0;i<150 && !b.hp;i++) {
    act(c,a,"input",{use:true,dx:0,dz:0});c.tick(dt);
  }
  assert.equal(a.rescues,before+1);
  act(c,a,"input",{use:false,dx:0,dz:0});c.tick(dt);
}
function finishFirst(r) {
  const {c,a,b}=r;
  c.enemies=[];
  Object.assign(a,GENERATOR_ACCESS);
  for(let i=0;i<70 && c.stage==="search";i++){
    act(c,a,"input",{use:true});c.tick(dt);
  }
  assert.equal(c.stage,"hold");
  c.stage="extract";
  Object.assign(a,{x:RENDEZVOUS.x-.42,z:RENDEZVOUS.z});
  Object.assign(b,{x:RENDEZVOUS.x+.42,z:RENDEZVOUS.z});
  c.tick(dt);
  assert.equal(c.stage,"safehouse");
}
function finishSecond(r) {
  const {c,a,b}=r;c.enemies=[];
  Object.assign(a,RECORDER);
  act(c,a,"input",{use:true});c.tick(dt);
  assert.equal(c.stage,"deliver");
  Object.assign(a,DOCK);Object.assign(b,SWITCH);
  time(c,55,()=>{act(c,a,"input",{use:true});act(c,b,"input",{use:true});});
  assert.equal(c.stage,"egress");
  Object.assign(a,{x:9,z:12}); Object.assign(b,{x:10,z:12});
  time(c,85);
  assert.equal(c.stage,"won");
}
function toYard(r){
  finishFirst(r);const {c,a,b}=r;
  act(c,a,"continue");act(c,b,"continue");
  finishSecond(r);act(c,a,"yard-vote");act(c,b,"yard-vote");
  assert.equal(c.stage,"yard");
}
function ring({c,b}){
  Object.assign(b,{x:106.25,z:4.01});
  act(c,b,"input",{dx:0,dz:-1,yaw:0});c.tick(dt);
  assert.equal(c.yardAlarm.by,b.id);
}
function lose({c,a,b}) {
  a.hp=b.hp=0;a.respawnAt=b.respawnAt=Infinity;c.tick(dt);
  assert.equal(c.stage,"lost");
}
function extract({c,a,b}) {
  clearYardLine(c,a,b);
  Object.assign(a,{x:YARD_MUSTER.x-.45,z:YARD_MUSTER.z});
  Object.assign(b,{x:YARD_MUSTER.x+.45,z:YARD_MUSTER.z});
  c.tick(dt);assert.equal(c.stage,"won");
}
function disk(t) {
  const path=mkdtempSync(join(tmpdir(),"latchlight-history-"));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  return checkpointStore(path);
}

test("the archive records real rescue seats and map areas, then follows each kit across two cold host claims",t=>{
  const store=disk(t), first=room(store);
  first.c.enemies=[];
  const area={x:27.4,z:11.95};
  rescue(first,area);first.a.kills+=4;
  finishFirst(first);
  const page1=structuredClone(first.c.snapshot().campaign.history[0]);
  assert.equal(page1.outcome,"won");
  assert.deepEqual(page1.events.map(e=>[e.kind,e.actor,e.target,e.area]),[
    ["rescue",0,1,mapArea(area)],["power",0,undefined,mapArea(GENERATOR_ACCESS)]]);
  assert.deepEqual(page1.crew.map(p=>[p.kills,p.rescues]),[[4,1],[0,0]]);
  assert.deepEqual(store.read().record.history,[page1]);
  const relay=claim(store,1);
  finishSecond(relay);
  const history=relay.c.snapshot().campaign.history;
  assert.equal(history.length,2);
  assert.deepEqual(history[0].crew.map(p=>[p.kills,p.rescues]),[[0,0],[4,1]]);
  assert.deepEqual(history[0].events.map(e=>[e.actor,e.target]),[[1,0],[1,undefined]]);
  assert.deepEqual(history[1].events.map(e=>[e.kind,e.actor,e.target,e.area]),[
    ["pickup",0,undefined,mapArea(RECORDER)],["handoff",0,1,mapArea(DOCK)]]);
  assert.deepEqual(history[1].crew.map(p=>p.role),["courier","operator"]);
  act(relay.c,relay.a,"yard-vote");act(relay.c,relay.b,"yard-vote");
  const yard=claim(store,1);ring(yard);
  const stamp=Math.floor(yard.c.yardAlarm.at-yard.c.startedAt);
  time(yard.c,62);
  const responder=yard.c.events.find(e=>e.kind==="yard-answer");
  assert(responder);
  extract(yard);
  const last=yard.c.snapshot().campaign.history;
  assert.deepEqual(last[0],page1);
  assert.deepEqual(last[1].events.map(e=>[e.actor,e.target]),[[1,undefined],[1,0]]);
  assert.deepEqual(last[2].chain,{status:"rattled",actor:1,seconds:stamp,area:"东装卸棚",reply:"answered",
    answer:{infectedId:responder.infectedId,seconds:Math.floor(responder.at-yard.c.startedAt),area:mapArea(responder)}});
  assert.deepEqual(yard.c.snapshot().campaign.history,last);
  assert.equal(store.read().record.history.length,2);
});

test("a wipe before warning resolution, a silent loss, and a clean exit are distinct attempts",()=>{
  const r=room();toYard(r);ring(r);lose(r);
  const snapshots=()=>r.c.snapshot().campaign.history;
  const old=snapshots(), previous=structuredClone(old.slice(0,2));
  assert.equal(old[2].chain.reply,"pending");
  const retry=()=>{act(r.c,r.a,"retry");act(r.c,r.b,"retry");};
  retry();lose(r);
  assert.deepEqual(snapshots()[2].chain,{status:"untripped"});
  retry();for(const e of r.c.enemies.filter(e=>e.yardLurker))e.hp=0;
  ring(r);time(r.c,60);lose(r);
  assert.equal(snapshots()[2].chain.reply,"none");
  retry();extract(r);
  assert.deepEqual(snapshots().slice(0,2),previous);assert.equal(snapshots().length,3);
  assert.deepEqual(snapshots()[2].chain,{status:"quiet"});
  assert.deepEqual(old[2].chain.reply,"pending");
  retry();assert.equal(r.c.stage,"search");assert.deepEqual(r.c.history,[]);
});

test("legacy checkpoints retain explicit missing pages and never invent elapsed time, events or counts",t=>{
  const store=disk(t), prior=room(store);
  toYard(prior);
  const old=store.read().record;delete old.history;store.write(old);
  const r=claim(store,0);extract(r);
  assert.deepEqual(r.c.snapshot().campaign.history.slice(0,2),[
    {chapter:1,outcome:"unrecorded"},{chapter:2,outcome:"unrecorded"}]);
  assert.deepEqual(r.c.snapshot().campaign.history[2].events.map(e=>e.kind),["line"]);
});

test("event retention is bounded while seat totals remain exact; invalid disk history leaves the prior save intact",t=>{
  const store=disk(t), r=room(store);
  r.c.enemies=[];
  const n=historyEventLimit+2;
  for(let i=0;i<n;i++)rescue(r,{x:0,z:2});
  finishFirst(r);
  const record=store.read().record, page=record.history[0];
  assert.equal(page.crew[0].rescues,n);assert.equal(page.events.length,historyEventLimit);
  assert.equal(page.omitted,n+1-historyEventLimit);
  assert(page.events.every((e,i)=>!i || e.seconds>=page.events[i-1].seconds));
  for(const alter of [
    p=>p.events[0].actor=7, p=>p.events[0].target=p.events[0].actor,
    p=>p.events[0].area="<img>", p=>p.events.push(p.events[0]),
    p=>p.events[0].seconds=p.seconds+10, p=>p.outcome="lost",p=>p.crew[0].kills=-1,
  ]){
    const bad=structuredClone(record);alter(bad.history[0]);assert.throws(()=>store.write(bad));
  }
  assert.deepEqual(store.read().record,record);
});
