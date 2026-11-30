import assert from "node:assert/strict";
import test from "node:test";
import {Vector3} from "three";
import {doorwayPressure, doorwayPace, advanceDoorwayBrake} from "../src/doorway-crowd.js";
import {infectedState} from "../src/infected-state.js";
import {makeInfected} from "../src/infected.js";
import {Campaign} from "../tools/campaign.mjs";
import {infectionRigs} from "../tools/infected-rigs.mjs";

const peer=(x,z,yaw=Math.PI/2,extra={})=>({hp:3,infected:true,root:{position:{x,z,yaw}},...extra});
test("only the reachable living body directly ahead through a threshold checks a stride",()=>{
  const rear={x:1.56,z:1.62};
  const front=peer(2.04,1.63);
  assert.equal(doorwayPressure(rear,1,0,[front]),1);
  assert.equal(doorwayPressure(rear,1,0,[{hp:5,root:{position:{x:2.04,z:1.63},rotation:{y:Math.PI/2}}}]),1);
  for(const other of [peer(.96,1.62),peer(2.2,2.15),peer(2.05,1.62,-Math.PI/2),
    {...front,infected:false},{...front,hp:0},{...front,sleeping:true}])
    assert.equal(doorwayPressure(rear,1,0,[other]),0);
  assert.equal(doorwayPressure({x:0,z:-10},1,0,[peer(.5,-10)]),0);
  assert.equal(doorwayPressure({x:1.72,z:4.6},1,0,[peer(2.58,4.6)]),0);
  assert(doorwayPace(2.15,1)>.9);
  let brake=0;
  for(let i=0;i<4;i++) brake=advanceDoorwayBrake(brake,1,1/30);
  assert.equal(brake,1);
  for(let i=0;i<5;i++) brake=advanceDoorwayBrake(brake,0,1/30);
  assert.equal(brake,0);
});

test("two pursuing workers pass the cable shop in order with a checked rear stride and a clear exit",()=>{
  const room=new Campaign(), a=room.add(), b=room.add();
  Object.assign(a,{x:3.25,z:1.62,yaw:Math.PI/2});
  Object.assign(b,{x:3.5,z:3.6,yaw:.82});
  room.enemies=room.enemies.slice(0,2);
  for(const [i,e] of room.enemies.entries())
    Object.assign(e,{x:i?-.95:.40,z:1.62,yaw:Math.PI/2,alert:true,stun:0,cool:0});
  const checked=[];
  let released=false, attacks=false,attackTime;
  for(let i=0;i<155;i++){
    if(attackTime && room.now-attackTime>1.45 && room.now-attackTime<2.60)
      for(const p of [a,b])room.command(p,{kind:"input",seq:p.seq+1,life:p.life,yaw:p.yaw,pitch:0,dx:0,dz:1});
    room.tick(1/30);
    const [lead,rear]=room.snapshot().campaign.enemies;
    if(lead.attack)attackTime??=room.now;
    if(rear.doorwayBrake>.4){
      assert(!rear.attack);
      assert.equal(lead.doorwayBrake,undefined);
      assert.equal(infectedState(rear,room.now).doorwayBrake,rear.doorwayBrake);
      assert(Math.hypot(lead.x-rear.x,lead.z-rear.z)>=.45-1e-7);
      checked.push(rear.speed);
    }
    if(checked.length && rear.x>2.55 && !rear.doorwayBrake)released=true;
    if(rear.attack)attacks=true;
  }
  assert(checked.length>=12 && Math.min(...checked)<1.1);
  assert(released && attacks);
});

for(const [kind,asset] of infectionRigs.entries()){
  test("rig "+kind+" brings both wrists back toward the shirt and keeps its planted feet",()=>{
    const raw=makeInfected(asset,kind), worker=makeInfected(asset,kind);
    const markers=a=>["arm","leg"].flatMap(part=>["left","right"].map(side=>
      a.volumes.findLast(v=>v.part===part&&v.side===side).end.getWorldPosition(new Vector3())));
    for(const phase of [.06,.30,.55,.80]){
      const state={speed:1.04,clipTime:phase*.64,poseTime:4,hydrate:true};
      raw.update(0,state);worker.update(0,{...state,doorwayBrake:1});
      const base=markers(raw),loaded=markers(worker);
      assert(loaded.slice(0,2).every((v,i)=>v.distanceTo(base[i])>.13 && v.y>1 && v.z<.31));
      assert(loaded.slice(2).every((v,i)=>v.distanceTo(base[i+2])<1e-7));
      for(const extra of [{doorwayBrake:0},{attacking:true,attackLength:.64},{down:true,fallAge:.25}]){
        raw.update(0,{...state,...extra});
        worker.update(0,{...state,doorwayBrake:1,...extra});
        const current=markers(raw);
        assert(markers(worker).every((v,i)=>v.distanceTo(current[i])<1e-7));
      }
    }
  });
}
