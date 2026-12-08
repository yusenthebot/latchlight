import assert from "node:assert/strict";
import test from "node:test";
import { Campaign } from "../tools/campaign.mjs";
import { LISTENER_HOME, hearListener } from "../src/listener.js";
import { RECORDER } from "../src/chapter.js";
import { canStep } from "../src/route.js";

const dt = 1/30;
const gap = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
function room() {
  const game = new Campaign(), a=game.add(), b=game.add();
  assert(!game.enemies.some(e=>e.listener));
  game.enterSafehouse([a,b]);
  game.startRelay();
  const listener=game.enemies.find(e=>e.listener);
  assert.equal(game.enemies.filter(e=>e.listener).length,1);
  assert.equal(listener.kind,0);
  assert(gap(listener,LISTENER_HOME) === 0);
  for (const e of game.enemies) if (e!==listener) e.hp=0;
  return {game,a,b,listener};
}
function control(game,p,overrides={}) {
  game.command(p,{kind:"input",life:p.life,seq:p.seq+1,epoch:game.epoch,
    yaw:0,pitch:0,dx:0,dz:0,...overrides});
}
function run(game,seconds,callback) {
  for(let i=0;i<Math.round(seconds/dt);i++) {
    callback?.(i);
    game.tick(dt);
  }
}
function fire(game,player) {
  game.command(player,{kind:"shot",life:player.life,seq:player.seq+1,epoch:game.epoch});
}
function cues(game) {return game.events.filter(e=>e.kind==="listener");}

test("两人在备件库北门持灯蹲行可以通过，碰到身体才会挨扑",()=>{
  const {game,a,b,listener}=room();
  Object.assign(a,{x:27.4,z:-17.72,lamp:true});
  Object.assign(b,{x:31.48,z:-16.1,lamp:true});
  run(game,3.5,()=>{
    control(game,a,{crouch:true,dx:1});
    control(game,b,{crouch:true,dz:-1});
  });
  assert(a.x>30.7 && b.z< -19.4);
  assert.equal(listener.listener,"idle");
  assert.equal(listener.alert,false);
  assert.deepEqual(cues(game),[]);
  assert.equal(gap(listener,LISTENER_HOME),0);
  Object.assign(a,{x:listener.x,z:listener.z+.81});
  const hp=a.hp;
  run(game,1,()=>control(game,a,{crouch:true}));
  assert(a.hp<hp);
});

test("单发枪声固定最后声源，玩家安静移位后循声工到旧点搜寻再放弃",()=>{
  const {game,a,b,listener}=room();
  Object.assign(a,{x:33,z:-19.2,yaw:Math.PI/2});
  Object.assign(b,{x:29.6,z:-17.6});
  fire(game,a);
  const target={x:a.x,z:a.z};
  assert.equal(listener.listener,"orient");
  run(game, .65,()=>{control(game,a,{crouch:true,dz:1});control(game,b,{crouch:true});});
  assert.equal(gap(listener,LISTENER_HOME),0);
  assert.equal(listener.yaw,0);
  assert(listener.gaze>.6);
  run(game,.25,()=>control(game,a,{crouch:true,dz:1}));
  assert(listener.listener==="track" && gap(listener,LISTENER_HOME)>.08 && listener.yaw>.1);
  run(game,2.6,()=>control(game,a,{crouch:true,dz:1}));
  assert(gap(listener,target)<.3);
  assert(gap(listener,a)>2.3);
  assert.equal(listener.listener,"search");
  const firstCues=cues(game);
  const pose=game.snapshot().campaign.enemies.find(e=>e.listener);
  assert.equal(pose.listenerAt,firstCues.at(-1).at);
  assert(!Object.hasOwn(pose,"listenPoint") && !Object.hasOwn(pose,"listenerField"));
  const stance=[listener.x,listener.z,listener.yaw];
  run(game,2.4,()=>{
    assert.deepEqual([listener.x,listener.z,listener.yaw],stance);
    control(game,a,{crouch:true});
  });
  assert.equal(listener.listener,"search");
  run(game,2.3);
  assert.equal(listener.listener,"idle");
  assert.equal(listener.alert,false);
  assert.deepEqual([...firstCues,...cues(game)].map(e=>e.cue),["orient","search"]);
  fire(game,b);
  assert.equal(listener.listener,"orient");
  assert.deepEqual(listener.listenPoint,{x:b.x,z:b.z});
});

test("实际冲刺脚步引走一名工人，北侧分隔墙削弱脚步，寻路经门避开滚道",()=>{
  const {game,a,b,listener}=room();
  Object.assign(a,{x:31.05,z:-22.45});
  Object.assign(b,{x:24.5,z:-17.2});
  // This player is just behind the wall west of the north door.
  const across={x:27.6,z:-21.55};
  Object.assign(listener,{x:27.6,z:-20.44});
  assert(!hearListener(listener,across,game.now,2.85,false,()=>{}));
  Object.assign(listener,LISTENER_HOME);
  run(game,.75,()=>control(game,a,{dx:-1,sprint:true}));
  assert(a.x<29 && listener.listener==="orient");
  const heard={...listener.listenPoint};
  assert(heard.z< -21);
  let crossedAt=null;
  for (let i=0;i<240;i++){
    control(game,a,{dx:-1,crouch:true});game.tick(dt);
    if(listener.z< -21 && crossedAt===null)crossedAt={x:listener.x,z:listener.z};
    assert(canStep(listener,listener.x,listener.z));
    if(listener.listener==="search")break;
  }
  assert(crossedAt && crossedAt.x>30 && crossedAt.x<32.4);
  assert(gap(heard,listener)<.30);
  assert.deepEqual(cues(game).map(e=>e.cue),["orient","search"]);
  game.startRelay();
  assert.equal(game.snapshot().campaign.enemies.filter(e=>e.listener).length,1);
  assert.equal(game.enemies.find(e=>e.listener).listener,"idle");
});

test("死亡后响声无法重新唤起循声工，下一次开局重新驻守",()=>{
  const {game,a,listener}=room();
  Object.assign(a,{x:listener.x,z:listener.z+.78,yaw:0,pitch:0});
  listener.hp=1;
  game.shove(a);
  assert.equal(listener.hp,0);
  const before=cues(game).length;
  fire(game,a);
  run(game,1);
  assert.equal(cues(game).length,before);
  assert.equal(game.snapshot().campaign.enemies.find(e=>e.listener).hp,0);
});

test("同一条取箱路线，销单后无声取箱，直接取箱的警铃能将循声工引到箱位",()=>{
  for(const quiet of [true,false]) {
    const {game,a,listener}=room();
    if(quiet) game.cargo.dispatch.posted=game.cargo.dispatch.manifest;
    Object.assign(a,RECORDER);
    control(game,a,{use:true,crouch:true});
    game.tick(dt);
    assert.equal(game.cargo.carrier,a.id);
    assert.equal(listener.listener,quiet ? "idle" : "orient");
    if(!quiet)assert.deepEqual(listener.listenPoint,{x:RECORDER.x,z:RECORDER.z});
  }
});
