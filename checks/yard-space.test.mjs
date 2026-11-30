import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { Vector3 } from "three";
import { canStep, floorAt, movePlayer, reachable } from "../src/route.js";
import { mapTrail, nearestWalkNode, pursuitField, nextStep } from "../src/walk-grid.js";
import { yardLayout, YARD_OFFSET, YARD_ENTRY, YARD_MUSTER } from "../src/yard.js";
import { Arena, sceneOccludes } from "../tools/arena.mjs";

test("both authored lanes and the crossover support stepwise travel at their surveyed heights", () => {
  for (const path of Object.values(yardLayout.routes)) {
    const p={x:YARD_OFFSET+path[0][0],z:path[0][2]};
    for (const [x,y,z] of path) {
      const target={x:x+YARD_OFFSET,z};
      assert(reachable(p,target));
      movePlayer(p,target.x-p.x,target.z-p.z);
      assert(Math.hypot(p.x-target.x,p.z-target.z)<.001);
      assert(Math.abs(floorAt(p.x,p.z)-y)<.001,JSON.stringify({p,y}));
    }
  }
  assert(!canStep({x:94.85,z:3},94.15,3),"raised platform face");
  assert(!reachable({x:103,z:4},{x:105,z:4}),"loading-shed column");
  assert(!reachable({x:96,z:7},{x:104,z:7}),"wagon");
});

test("the yard is a separate connected navigation island for pursuit and player guidance", () => {
  const field=pursuitField(YARD_MUSTER);
  const path=mapTrail()(YARD_ENTRY,YARD_MUSTER);
  assert(path.length>=3);
  let here=nearestWalkNode(YARD_ENTRY.x,YARD_ENTRY.z);
  for (let i=0;here!==field.target && i<420;i++) {
    const next=nextStep(here,YARD_MUSTER,field);
    assert(next!==here && reachable(here,next));
    here=next;
  }
  assert.equal(here,field.target);
  for(let i=1;i<path.length;i++) assert(reachable(path[i-1],path[i]));
  assert.deepEqual(mapTrail()({x:0,z:4},YARD_MUSTER),[]);
  assert(!canStep({x:0,z:4},YARD_ENTRY.x,YARD_ENTRY.z));
});

test("yard sight and shots meet actual wheels, steel sides, and the gap between the cars", () => {
  const sight=(y,z)=>sceneOccludes(new Vector3(97,y,z),new Vector3(1,0,0),6);
  assert.equal(sight(1.6,7),true);
  assert.equal(sight(1.27,7),true);
  assert.equal(sight(.43,7),false);
  assert.equal(sight(.43,4.2),true);
  assert.equal(sight(1.6,0),false);
  const a=new Arena(), shooter=a.add(), target=a.add();
  Object.assign(shooter,{x:97,z:7,yaw:-Math.PI/2,pitch:0});
  Object.assign(target,{x:103,z:7});
  a.shoot(shooter);
  assert.equal(target.hp,100);
  assert.equal(a.events.at(-1).surface,"metal");
  assert(a.events.at(-1).point[0]<target.x);
  a.now+=1;
  shooter.z=target.z=0;
  shooter.pitch=Math.atan2(floorAt(target.x,0)-floorAt(shooter.x,0),target.x-shooter.x);
  a.shoot(shooter);
  assert(target.hp<100);
});

test("the host cover bake matches the shipped models and authored socket placements", () => {
  const pack=JSON.parse(gunzipSync(readFileSync(new URL("../tools/yard-collision.gz",import.meta.url))));
  for(const file of ["assets/yard/yard.glb","assets/yard/wagon.glb","src/yard-layout.json"]) {
    const digest=createHash("sha256").update(readFileSync(new URL("../"+file,import.meta.url))).digest("hex");
    assert.equal(pack.sources[file],digest);
  }
});
