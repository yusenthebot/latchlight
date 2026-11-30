import assert from "node:assert/strict";
import test from "node:test";
import { showInvitation } from "../src/room-invite.js";

const first = "http://192.168.0.22:43188/", second = "http://10.1.0.8:43188/";
const lobby = base => base + "?menu=1";

function room(t,{host=true,modern=true}={}) {
  const input = {value:"",select(){}}, button={}, refresh={}, note={}, details={};
  const select = {value:"",replaceChildren(...options){ this.value=options[0]?.value ?? ""; }};
  const nodes = {input,button,select,details,"#refresh-invite":refresh,"#invite-note":note,"#network-choice":{},label:{}};
  const panel = {querySelector:key=>nodes[key]};
  const writes=[],inFlight=[];
  let clipboardCalls=0;
  const clipboard = modern ? { async write([item]) {
    clipboardCalls++;
    const blob = await item.parts["text/plain"];
    writes.push(await blob.text());
  }} : {async writeText(text){ writes.push(text); }};
  const globals = {
    document:{getElementById:id=>id==="room-invite"?panel:{}},
    location:new URL(host?"http://127.0.0.1:43188":second),
    navigator:{clipboard}, ClipboardItem:class {constructor(parts){this.parts=parts;}},
    Option:class {constructor(title,value){this.value=value;this.text=title;}},
    fetch:() => new Promise((resolve,reject) => inFlight.push({reply:urls=>resolve({ok:true,json:async()=>({urls})}), fail:()=>reject(Error("offline"))})),
  };
  for(const [key,value] of Object.entries(globals)){
    const before=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{ if(before) Object.defineProperty(globalThis,key,before); else delete globalThis[key]; });
  }
  const status=showInvitation("menu",[first,second]);
  return {status,input,button,select,refresh,note,details,writes,inFlight,get calls(){return clipboardCalls;}};
}

test("a failed refresh revokes the address and a late successful poll cannot restore it",async t=>{
  const r=room(t), oldPoll=r.status.begin();
  const refresh=r.refresh.onclick();r.inFlight.shift().fail();await refresh;
  assert.equal(r.input.value,"");assert(r.button.disabled);
  r.status.update([first],oldPoll);
  assert.equal(r.input.value,"");
  r.status.update([second],r.status.begin());
  assert.equal(r.input.value,lobby(second));assert(!r.button.disabled);
});

test("the host rechecks the chosen NIC during copy and copies nothing after replacement or disconnection",async t=>{
  const r=room(t);r.select.value=lobby(second);r.select.onchange();
  let copy=r.button.onclick();
  assert.equal(r.calls,1,"Clipboard transaction starts inside the click");
  assert.deepEqual(r.writes,[]);assert(r.button.disabled);
  r.inFlight.shift().reply([second,first]);await copy;
  assert.deepEqual(r.writes,[lobby(second)]);
  copy=r.button.onclick();r.inFlight.shift().reply([first]);await copy;
  assert.deepEqual(r.writes,[lobby(second)]);assert.equal(r.input.value,lobby(first));assert.match(r.note.textContent,/address changed/);
  copy=r.button.onclick();r.inFlight.shift().fail();await copy;
  assert.equal(r.input.value,"");assert(r.button.disabled);assert.deepEqual(r.writes,[lobby(second)]);
});

test("a stale verification cannot override a newer offline or replacement result",async t=>{
  const r=room(t,{modern:false});
  const copy=r.button.onclick(), pending=r.inFlight.shift();
  r.status.update(null,r.status.begin());
  pending.reply([first]);await copy;
  assert(r.button.disabled);assert.deepEqual(r.writes,[]);
  r.status.update([first],r.status.begin());
  const refresh=r.refresh.onclick(), old=r.inFlight.shift();
  r.status.update([second],r.status.begin());old.fail();await refresh;
  assert.equal(r.input.value,lobby(second));assert(!r.button.disabled);
});

test("mixed interface data isolates invalid entries, loopback, unrelated ports and non-LAN links",t=>{
  const r=room(t);
  r.status.update([null,"bad","http://127.0.0.7:43188/","http://10.1.2.3.example.org:43188/",
    "http://10.1.2.3:43189/","http://name@10.1.2.3:43188/","http://10.1.2.3:43188/path",second]);
  assert.equal(r.input.value,lobby(second));
  r.status.update(["http://[::1]:43188/","http://8.8.8.8:43188/"]);
  assert.equal(r.input.value,"");assert(r.button.disabled);
});

test("guest keeps its own LAN origin with the legacy clipboard method",async t=>{
  const r=room(t,{host:false,modern:false});
  const success=r.button.onclick();r.inFlight.shift().reply([first,second]);await success;
  assert.deepEqual(r.writes,[lobby(second)]);assert.equal(r.inFlight.length,0);
  const failure=r.button.onclick();r.inFlight.shift().fail();await failure;
  assert.equal(r.input.value,"");assert(r.button.disabled);assert.deepEqual(r.writes,[lobby(second)]);
});
