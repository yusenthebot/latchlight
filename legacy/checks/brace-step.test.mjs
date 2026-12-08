import test from "node:test";
import assert from "node:assert/strict";
import {Vector3} from "three";
import {Campaign} from "../tools/campaign.mjs";
import {infectionRigs} from "../tools/infected-rigs.mjs";
import {braceFootfalls,pushTravel} from "../src/brace-step.js";
import {makeInfected} from "../src/infected.js";
import {canStep,floorAt} from "../src/route.js";

function room(x,z,yaw,hp=3) {
  const game=new Campaign(), a=game.add(), b=game.add();
  for(const e of game.enemies) e.hp=0;
  const e=game.enemies[0];
  Object.assign(e,{x,z,yaw:0,speed:0,hp,attack:.4});
  Object.assign(a,{x:x+Math.sin(yaw),z:z+Math.cos(yaw),yaw});
  Object.assign(b,{x:-.9,z:3.8});
  game.shove(a);
  return {game,a,b,e};
}

test("a shove carries a live or falling actor over several ticks, respects obstructions and clears",()=>{
  for(const [x,z,yaw,hp] of [[0,1,0,3],[1.70,4.8,-Math.PI/2,3],[0,1,0,1]]){
    const {game,a,e}=room(x,z,yaw,hp);
    assert.equal(e.hp,hp-1);
    assert.deepEqual([e.x,e.z],[x,z]);
    assert.equal(e.attack,0);
    assert.equal(a.kills,Number(hp===1));
    let moving=0,last=0;
    for(let i=0;i<15;i++){
      game.tick(1/30);
      const travel=Math.hypot(e.x-x,e.z-z);
      if(travel>last+1e-6)moving++;
      assert(travel-last<.061 && travel>=last-1e-8);
      assert(canStep(e,e.x,e.z));
      const net=game.snapshot().campaign.enemies.find(v=>v.id===e.id);
      assert.equal(!!net.brace,i<14);
      if(hp===1) assert.equal(net.downAt,0);
      last=travel;
    }
    if(x===0) {assert(moving>=6);assert(Math.abs(last-.28)<1e-6);}
    else assert(last<.10);
  }
});

test("a second player can interrupt a recovery; the new incident starts at the current position",()=>{
  const {game,b,e}=room(0,1,0,3);
  for(let n=0;n<3;n++)game.tick(1/30);
  const z=e.z;
  Object.assign(b,{x:-1,z,yaw:-Math.PI/2});
  game.shove(b);
  assert.equal(e.brace.z,z);
  assert.equal(e.brace.at,game.now);
  assert.equal(e.hp,1);
  for(let n=0;n<9;n++)game.tick(1/30);
  assert(Math.abs(e.x-.28)<1e-6);
  assert(Math.abs(e.z-z)<1e-6);
});

test("both shipped skeletons plant the trailing foot, then catch their balance on the leading foot",()=>{
  for(const [i,asset] of infectionRigs.entries()) {
    const rig=makeInfected(asset,i),late=makeInfected(asset,i);
    const feet=rig.volumes.filter(v=>v.end?.name.endsWith("Foot"));
    const freshFeet=late.volumes.filter(v=>v.end?.name.endsWith("Foot"));
    const leading=i===0?0:1, trailing=1-leading;
    for(const [x,z] of [[0,1],[-1,-17.5]]){
      rig.reset();late.reset();
      const brace={at:0,x,z,dx:0,dz:-1}, samples=[];
      for(let frame=0;frame<=30;frame++){
        const age=frame/60,atZ=z-.28*pushTravel(age);
        const state={speed:0,clipTime:.6,brace,braceAge:age,hydrate:frame===0};
        rig.root.position.set(x,floorAt(x,atZ),atZ);
        rig.update(1/60,state);
        samples.push(feet.map(v=>v.end.getWorldPosition(new Vector3())));
        if(frame===17){
          late.root.position.copy(rig.root.position);
          late.update(1/60,{...state,hydrate:true});
          freshFeet.forEach((v,j)=>assert(v.end.getWorldPosition(new Vector3()).distanceTo(samples[frame][j])<.007));
        }
      }
      assert(samples[8][trailing].distanceTo(samples[0][trailing]) < .021);
      assert(samples[8][leading].y > samples[0][leading].y+.075);
      assert(samples[22][leading].distanceTo(samples[16][leading]) < .012);
      const clearance = p => p.y-floorAt(p.x,p.z);
      assert(clearance(samples[19][trailing]) > clearance(samples[30][trailing])+.071);
    }
  }
});

test("the two foot contacts fire once; a late, muted or skipped sample never replays a missed step",()=>{
  const cue=braceFootfalls(),seen=[],log=first=>seen.push(first);
  for(const a of [0,.12,.22,.25,.235,.255,.36,.475,.48])cue(4,a,true,log);
  assert.deepEqual(seen,[true,false]);
  cue(undefined);
  for(const a of [.32,.4,.477])cue(4,a,true,log);
  assert.deepEqual(seen,[true,false,false]);
  cue(5,0,true,log);cue(5,.31,true,log);cue(5,.40,true,log);cue(5,.48,false,log);cue(5,.49,true,log);
  assert.deepEqual(seen,[true,false,false]);
});

test("a second shove changes direction without snapping either foot back beneath the hips",()=>{
  for(const [i,asset] of infectionRigs.entries()){
    const {game,b,e}=room(0,1,0,3);
    e.id=i;
    const rig=makeInfected(asset,i);
    const ankles=rig.volumes.filter(v=>v.end?.name.endsWith("Foot"));
    function pose() {
      rig.root.position.set(e.x,0,e.z);
      rig.update(0,{speed:0,clipTime:.65,brace:e.brace,braceAge:game.now-e.brace.at});
      return ankles.map(v=>v.end.getWorldPosition(new Vector3()));
    }
    for(let n=0;n<6;n++)game.tick(1/30);
    const before=pose();
    Object.assign(b,{x:-1,z:e.z,yaw:-Math.PI/2});
    game.shove(b);
    const after=pose();
    assert(e.brace.carry);
    assert(before.every((v,j)=>v.distanceTo(after[j])<.003));
    for(let n=0;n<4;n++){
      game.tick(1/30);
      const next=pose();
      assert(next.every((v,j)=>v.distanceTo(after[j])<.15));
      next.forEach((v,j)=>after[j].copy(v));
    }
  }
});

test("a fatal interruption carries the planted foot into the death blend and then settles",()=>{
  for(const [i,asset] of infectionRigs.entries()){
    const rig=makeInfected(asset,i);
    const brace={at:0,x:0,z:0,dx:0,dz:-1};
    const feet=rig.volumes.filter(v=>v.end?.name.endsWith("Foot"));
    for(let n=0;n<=12;n++){
      const age=n/60;rig.root.position.z=-.28*pushTravel(age);
      rig.update(1/60,{speed:0,clipTime:.7,brace,braceAge:age,hydrate:n===0});
    }
    const before=feet.map(v=>v.end.getWorldPosition(new Vector3()));
    rig.update(0,{speed:0,down:true,fallAge:0,brace,braceAge:.2});
    assert(before.every((p,j)=>p.distanceTo(feet[j].end.getWorldPosition(new Vector3()))<.015));
    for(let n=1;n<=90;n++)rig.update(1/60,{speed:0,down:true,fallAge:n/60,brace,braceAge:.2+n/60});
    assert.equal(rig.action,"death");
    assert(rig.volumes[0].pos.y<.55);
  }
});
