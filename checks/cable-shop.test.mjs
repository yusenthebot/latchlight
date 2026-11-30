import test from "node:test";
import assert from "node:assert/strict";
import {Vector3} from "three";
import {areaName,CABLE_SHOP} from "../src/annex.js";
import {canStep, movePlayer, reachable} from "../src/route.js";
import {mapTrail, nearestWalkNode, nextStep, pursuitField} from "../src/walk-grid.js";
import {nextPassage} from "../src/wayfinding.js";
import {GENERATOR_ACCESS} from "../src/chapter.js";
import {Campaign} from "../tools/campaign.mjs";
import {sceneOccludes} from "../tools/arena.mjs";

const point=(x,z)=>({x,z});
const midpoint=([a,b])=>(a+b)/2;
const west=midpoint(CABLE_SHOP.hallDoor), east=midpoint(CABLE_SHOP.assemblyDoor);
const hall=point(1.5,west), assembly=point(6.75,east), center=point(4,2), winder=CABLE_SHOP.winder;
const march=(p,q)=>movePlayer(p,q.x-p.x,q.z-p.z);

test("both doors admit two people abreast and connect the corridor to assembly",()=>{
  assert.equal(areaName(center.x,center.z),"电缆检修间");
  assert.equal(areaName(hall.x,hall.z),"一层走廊");
  assert.equal(areaName(assembly.x,assembly.z),"装配间");
  for(const offset of [-.36,.36]){
    const route=[hall,point(3.1,west),point(4.8,east),assembly].map(p=>point(p.x,p.z+offset));
    const pos={...route[0]};
    for(const to of route.slice(1)){assert(reachable(pos,to));march(pos,to);assert(Math.hypot(pos.x-to.x,pos.z-to.z)<1e-6);}
  }
  for(const [start,finish] of [[point(1.5,4.85),point(2.9,4.85)],[point(5.35,1.25),point(6.65,1.25)]]){
    assert(!reachable(start,finish));
  }
  assert(!canStep(winder,winder.x,winder.z));
  const pos=point(4.25,1.25);
  march(pos,winder);
  assert(pos.z>winder.z+.2 && pos.z<1.25);
});

test("host navigation uses the short connection to assembly in both directions",()=>{
  for(const [from,to] of [[hall,assembly],[assembly,hall]]){
    assert.equal(nextPassage(from,center)?.room,"电缆检修间");
    const field=pursuitField(to);
    let node=nearestWalkNode(from.x,from.z,true);
    const visited=new Set();
    while(node && node!==field.target && !visited.has(node)){
      visited.add(node);node=nextStep(node,to,field,node);
    }
    assert.equal(node,field.target);
    assert([...visited].some(n=>areaName(n.x,n.z)==="电缆检修间"));
    const trail=mapTrail()(from,to);
    assert(trail.length>=2);
    for(let i=1;i<trail.length;i++)assert(reachable(trail[i-1],trail[i]));
  }
});

test("the map leads from the winder to the generator without clipping a closed response hatch",()=>{
  const room=new Campaign();
  const starts=[point(2.8,west),point(4.1,1.4),point(4.6,2.35),point(3.35,3.15),point(5.4,2),point(3.1,4.5),point(5,4.9)];
  for(const start of starts){
    const path=mapTrail()(start,GENERATOR_ACCESS);
    assert(path.length>=2);
    assert.deepEqual([path.at(-1).x,path.at(-1).z],[GENERATOR_ACCESS.x,GENERATOR_ACCESS.z]);
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i],length=Math.hypot(b.x-a.x,b.z-a.z);
      const samples=Math.max(1,Math.ceil(length/.04));
      for(let j=0;j<=samples;j++){
        const t=j/samples,x=a.x+(b.x-a.x)*t,z=a.z+(b.z-a.z)*t;
        assert(!room.blocksMovement(x,z,.22),"Map trail hits a closed fixture at "+[x,z].map(v=>v.toFixed(2)).join(","));
      }
    }
  }
});

test("the chapter-one host carries both fresh co-op seats through the shop to assembly",()=>{
  const game=new Campaign(), crew=[game.add(),game.add()];
  assert.equal(game.chapter,1);
  let sharedShop=false;
  for(const waypoint of [point(1.4,west),point(3.1,west),point(4.8,east),point(6.85,east)]){
    const goals=crew.map(p=>point(waypoint.x,waypoint.z+(p.id ? -.37 : .37)));
    for(let i=0;i<110;i++){
      let arrived=true;
      for(const p of crew){
        const goal=goals[p.id],dx=goal.x-p.x,dz=goal.z-p.z,distance=Math.hypot(dx,dz);
        const scale=distance<.09 ? 0 : 1/Math.max(.35,distance);
        if(scale) arrived=false;
        game.command(p,{kind:"input",seq:p.seq+1,life:p.life,dx:dx*scale,dz:dz*scale,yaw:0,pitch:0,sprint:true});
      }
      if(arrived)break;
      game.tick(1/30);
      const snapshot=game.snapshot();
      if(snapshot.players.every(p=>areaName(p.x,p.z)==="电缆检修间"))sharedShop=true;
    }
    for(const p of crew)assert(Math.hypot(p.x-goals[p.id].x,p.z-goals[p.id].z)<.13,"Blocked co-op seat "+JSON.stringify([p.id,p.x,p.z,goals[p.id]]));
  }
  assert(sharedShop);
  assert(game.snapshot().players.every(p=>p.hp>0&&areaName(p.x,p.z)==="装配间"));
});

test("baked host geometry admits door sightlines and blocks neighbouring masonry and the winder",()=>{
  const horizontal=(x,z)=>sceneOccludes(new Vector3(x,1.42,z),new Vector3(1,0,0),1.25);
  assert.equal(horizontal(1.50,west),false);
  assert.equal(horizontal(5.40,east),false);
  assert.equal(horizontal(1.50,4.85),true);
  assert.equal(horizontal(5.40,1.25),true);
  const facing=new Vector3(0,0,-1);
  assert([.18,.35,.55,.75,.95].some(y=>sceneOccludes(new Vector3(winder.x,y,1.25),facing,1.95)),"Host rays pass through the whole winder");
});
