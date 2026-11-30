import test from "node:test";
import assert from "node:assert/strict";
import {trialRecord} from "../src/trial-record.js";

function lab() {
  let saved, time = 100000;
  const storage = {getItem:()=>saved, setItem:(_,v)=>{saved=v;}};
  const make = () => trialRecord(storage,()=>time);
  const clock = n => time+=n;
  const trial = make(); trial.display("WebGPU","标准",1920,1080); trial.connect(false);
  trial.seat({trial:"shared",build:"build-53",id:0,token:"secret"},false,1200,900);
  const frame = r => r.frameState(22,1,3,"search","收货库",true,true,"双人在线");
  frame(trial);
  return {trial,clock,make,frame};
}
test("foreground frame intervals retain stalls and exclude menus and offline time", () => {
  const {trial,clock}=lab();
  for(const ms of [0,17,85,17]) trial.render(clock(ms),true);
  trial.event("打开菜单"); trial.render(clock(60000),false);
  trial.render(clock(1000),true); trial.render(clock(18),true);
  trial.display("WebGL 2","高清",2560,1440);
  trial.render(clock(1200),true); trial.render(clock(16),true);
  const {windows}=trial.snapshot();
  assert.deepEqual(windows.map(w=>[w.frames,w.longestMs,w.over50,w.preset]),[[3,85,1,"标准"],[2,1200,1,"标准"],[1,16,0,"高清"]]);
});
test("reload resumes one public session, explicit join resets and exported fields exclude credentials",()=>{
  const {trial,make,frame}=lab();trial.disconnect();
  const next=make();next.connect(true,1450);next.seat({trial:"shared",build:"build-53",id:0,binding:24},true,1500,1000);
  frame(next);
  let d=next.snapshot();
  assert.equal(d.firstPageReadyMs,900); assert.equal(d.latestPageReadyMs,1000);
  assert.equal(d.firstPageToSeatMs,1200); assert.equal(d.events.find(e=>e.kind==="恢复席位").handshakeMs,50);
  assert.equal(d.events.find(e=>e.kind==="连接断开").link,"已断开");
  assert.doesNotMatch(JSON.stringify(d),/secret|token|binding|192\.168/);
  next.leave();next.event("返回前台");assert.equal(next.snapshot().events.at(-1).kind,"主动离房");
  next.connect(false);next.seat({trial:"new",build:"next",id:1},false,500,400);
  assert.equal(next.snapshot().session,"new");assert.equal(next.snapshot().events.length,2);
});
test("records remain bounded and export works even when storage is denied",()=>{
  const t=trialRecord({getItem(){throw Error();},setItem(){throw Error();}});t.connect(false);
  for(let i=0;i<405;i++) t.event("尝试重连");
  const d=t.snapshot();assert.equal(d.events.length,360);assert.equal(d.omittedEvents,46);
});

test("a lost frame across a doorway is attributed to the preceding visible room",()=>{
  const {trial,clock} = lab();
  trial.render(clock(1),true);
  trial.frameState(22.2,1,3,"search","维修车间",true,true,"双人在线");
  trial.render(clock(180),true); trial.render(clock(17),true);
  assert.deepEqual(trial.snapshot().windows.map(w=>[w.area,w.longestMs]),[["收货库",180],["维修车间",17]]);
});

test("the worst slow frame keeps its own local start and observed host ticks through export and reload", () => {
  const {trial, clock, make} = lab();
  const display = (gap, server, area = "收货库") => {
    trial.frameState(server,1,3,"search",area,true,true,"双人在线");
    trial.render(clock(gap),true);
  };
  display(0,22);
  display(62,22.04);
  display(16,22.07);
  display(99,22.13,"维修车间");
  display(16,22.16,"维修车间");
  display(55,22.16,"维修车间");
  const [first, next] = trial.snapshot().windows;
  assert.deepEqual(first.longestFrame,{atMs:78,fromServer:22.07,untilServer:22.13});
  assert.equal(first.over50,2);
  assert.deepEqual(next.longestFrame,{atMs:193,fromServer:22.16,untilServer:22.16});
  assert.deepEqual(make().snapshot().windows, [first,next]);
});
