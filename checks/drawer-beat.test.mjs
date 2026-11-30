import {test} from "node:test";
import assert from "node:assert/strict";
import {drawerBeat} from "../src/chapter.js";

test("each pull, interrupted return and pickup has a single audible contact",()=>{
  const samples = [[0,false],[0.12,false],[0.2,false],[0.2,false],[0,false],
    [0.08,false],[0.3,false],[1.1,false],[0,true],[0,true]]
    .map(([looting,collected])=>({looting,collected,life:1}));
  const beats = samples.slice(1).map((now,i)=>drawerBeat(samples[i],now)).filter(Boolean);
  assert.deepEqual(beats,["open","return","open","take"]);
  assert.equal(drawerBeat(samples[2],{...samples[4],life:2}),null);
});

import {atPack,packStations} from "../src/chapter.js";
import {Campaign} from "../tools/campaign.mjs";
import {supplyRoute} from "../src/shift-log.js";
test("each mapped approach reaches its drawer, with no pickup from across the aisle",()=>{
  const game=new Campaign(),players=[game.add(),game.add()];
  for(const e of game.enemies)e.hp=0;
  for(const p of players){
    Object.assign(p,{x:11,z:-18.1});
    const station=supplyRoute({...game,cartSighted:true},p);
    assert.equal(station,packStations[p.id]);
    assert(!atPack(p));
    game.command(p,{kind:"input",life:p.life,seq:p.seq+1,dx:0,dz:0,yaw:0,pitch:0,use:true});
  }
  for(let n=0;n<50;n++) game.tick(1/30);
  assert(players.every(p=>!p.collected && p.looting===0));
  for(const p of players){
    Object.assign(p,packStations[1-p.id]);assert(!atPack(p));
    Object.assign(p,packStations[p.id]);assert(atPack(p));
  }
});
