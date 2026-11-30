import assert from "node:assert/strict";
import test from "node:test";
import {createArrivalPresence} from "../src/arrival-presence.js";

function fixture() {
  const sockets=[],events=new Map(),timers=new Map();
  let seq=0;
  const timer=fn=>{timers.set(++seq,fn);return seq;};
  const env={
    location:{href:"http://192.168.1.20:43188/?menu=1"},crypto:globalThis.crypto,
    addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name),
    setInterval:timer,setTimeout:timer,clearInterval:id=>timers.delete(id),clearTimeout:id=>timers.delete(id),
    WebSocket:class {
      readyState=0;
      sent=[];
      constructor(url,tag){Object.assign(this,{url,tag});sockets.push(this);}
      open(){this.readyState=1;this.onopen?.();}
      send(value){assert.equal(this.readyState,1);this.sent.push(value);}
      close(){this.readyState=3;this.onclose?.();}
    },
  };
  return {presence:createArrivalPresence(env),sockets,events,timers};
}

test("a room page announces its actual phase and clears every hook when joining",()=>{
  const {presence,sockets,events,timers}=fixture();
  presence.begin("menu");assert.equal(sockets.length,0);
  presence.begin("coop");
  const [ws]=sockets;assert.match(ws.tag,/^latchlight-prep-[0-9a-f]{32}$/);
  assert.equal(ws.url,"ws://192.168.1.20:43188/preparing/coop");
  ws.open();presence.ready();presence.ready();
  assert.deepEqual(ws.sent,["loading","ready"]);
  assert.equal(presence.finish(),ws.tag);assert.equal(presence.finish(),undefined);
  assert.equal(ws.readyState,3);assert.equal(timers.size,0);assert.equal(events.size,0);
});

test("a cached page releases presence while away and cannot revive a finished arrival",()=>{
  const {presence,sockets,events,timers}=fixture();
  presence.begin("duel");const first=sockets[0];first.open();
  events.get("pagehide")();presence.ready();events.get("pageshow")({persisted:true});
  sockets[1].open();assert.equal(sockets[1].tag,first.tag);
  assert.deepEqual(sockets[1].sent,["ready"]);
  const [expire]=timers.values();expire();assert.equal(timers.size,0);
  assert.equal(sockets[1].readyState,3);assert.equal(events.size,0);
});

test("a dropped preparation link announces the current phase after recovery",()=>{
  const {presence,sockets,events,timers}=fixture();
  presence.begin("coop");sockets[0].open();
  sockets[0].onclose({code:1006});
  presence.ready();
  assert.equal(sockets.length,2);
  events.get("online")();assert.equal(sockets.length,2);
  sockets[1].open();assert.deepEqual(sockets[1].sent,["ready"]);
  sockets[1].onclose({code:1006});
  events.get("pagehide")();events.get("online")();
  assert.equal(sockets.length,2);
  events.get("pageshow")({persisted:true});sockets[2].open();
  sockets[2].onclose({code:1013});
  assert.equal(timers.size,0);assert.equal(events.size,0);
});
