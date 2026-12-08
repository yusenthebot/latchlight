import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { preparationMode, roomPreparation } from "../tools/room-preparation.mjs";

class Peer extends EventEmitter {
  constructor(id) {
    super();
    this.protocol=typeof id==="number" ? "latchlight-prep-"+id.toString(16).padStart(32,"0") : id;
  }
  say(word,binary=false) {this.emit("message",Buffer.from(word),binary);}
  close(code=1000) {this.code=code;this.emit("close");}
  terminate() {this.close(1006);}
}
function setup() {
  let t=1000;
  const room=roomPreparation(()=>t);
  const advance=ms=>{t+=ms;room.expire();};
  const visit=(mode,id)=>{const p=new Peer(id);room.observe(mode,p);return p;};
  return {room,advance,visit};
}
test("only explicit preparation endpoints accept a loading observer",()=>{
  for (const mode of ["coop","duel"]) assert.equal(preparationMode("/preparing/"+mode),mode);
  for (const path of ["/","/coop","/menu","/preparing/solo","/preparing/coop?token=data"])
    assert.equal(preparationMode(path),null);
  const {room,visit}=setup();
  assert.equal(visit("coop","").code,1008);
  assert.equal(visit("coop","actual-seat-secret").code,1008);
  assert.equal(room.phase("coop"),undefined);
});
test("selected modes stay independent through loading, ready, failure and navigation",()=>{
  const {room,visit}=setup(), a=visit("coop",1), b=visit("duel",2), c=visit("coop",3);
  assert.equal(room.phase("coop"),undefined,"a socket alone advertises nothing");
  a.say("loading"); b.say("loading"); c.say("ready");
  assert.equal(room.phase("coop"),"ready");
  assert.equal(room.phase("duel"),"loading");
  c.say("loading");
  assert.equal(room.phase("coop"),"ready","a delayed loading update cannot undo ready");
  c.close(); assert.equal(room.phase("coop"),"loading");
  a.close(); assert.equal(room.phase("coop"),undefined);
  b.close(); assert.equal(room.phase("duel"),undefined);
});
test("admission excludes the same page even if its pending socket arrives late; another tab on the same machine remains visible",()=>{
  const {room,visit}=setup(), coop=visit("coop",4), duel=visit("duel",4);
  coop.say("ready");duel.say("loading");
  const live=new Peer(4);
  room.admit("coop",live);
  assert.equal(coop.code,1000);
  assert.equal(room.phase("coop"),undefined);
  assert.equal(visit("coop",4).code,1008);
  assert.equal(room.phase("duel"),"loading");
  const second=visit("coop",5);second.say("loading");
  assert.equal(room.phase("coop"),"loading");
  // Untagged legacy connections continue to have ordinary seats.
  room.admit("coop",new Peer(""));
  assert.equal(room.phase("coop"),"loading");
  live.close();
  const reloaded=visit("coop",4);reloaded.say("ready");
  assert.equal(room.phase("coop"),"ready");
});
test("leases expire at 15 seconds without a pulse and at three minutes even when renewed",()=>{
  const {room,visit,advance}=setup(), slow=visit("coop",1), lost=visit("duel",2);
  slow.say("loading");lost.say("ready");
  for(let i=1;i<=44;i++){
    advance(4000);slow.say(i<12?"loading":"ready");
  }
  assert.equal(lost.code,1006);
  assert.equal(room.phase("duel"),undefined);
  assert.equal(room.phase("coop"),"ready");
  advance(4000);slow.say("ready");
  assert.equal(slow.code,1006);
  assert.equal(room.phase("coop"),undefined);
  const loading=visit("coop",3);loading.say("loading");advance(15000);
  assert.equal(loading.code,1006);
  assert.equal(room.phase("coop"),undefined);
});
test("unrecognized messages, floods and capacity are confined to the preparation socket",()=>{
  const {room,visit}=setup();
  for(const [text,binary] of [['{"kind":"join"}',false],["ready",true]]){
    const peer=visit("duel",3);peer.say(text,binary);
    assert.equal(peer.code,1008);assert.equal(room.phase("duel"),undefined);
  }
  const flood=visit("duel",4);
  for(let i=0;i<13;i++) flood.say("loading");
  assert.equal(flood.code,1008);
  const peers=Array.from({length:8},(_,i)=>visit("coop",i));
  assert.equal(visit("coop",20).code,1013);
  const other=visit("duel",20);other.say("ready");
  assert.equal(room.phase("duel"),"ready");
  room.close();
  assert(peers.every(p=>p.code===1006) && other.code===1006);
});
