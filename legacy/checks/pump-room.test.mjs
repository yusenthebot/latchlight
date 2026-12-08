import test from "node:test";
import assert from "node:assert/strict";
import { areaName, PUMP_ROOM } from "../src/annex.js";
import { canStep, reachable, movePlayer } from "../src/route.js";
import { mapTrail, nearestWalkNode, pursuitField, nextStep } from "../src/walk-grid.js";
import { nextPassage } from "../src/wayfinding.js";
import { Vector3 } from "three";
import { sceneOccludes } from "../tools/arena.mjs";

const point=(x,z)=>({x,z});
const [west,east]=PUMP_ROOM.doors.map(([lo,hi])=>(lo+hi)/2);
const lane=(z)=>[point(west,6),point(west,z),point(east,z),point(east,6)];

test("both routes around the pump skid connect doors in different bays",()=>{
  for (const z of [8.2,11.95]) {
    const points=lane(z), avatar={...points[0]};
    for(const dest of points.slice(1)) {
      assert(reachable(avatar,dest));
      movePlayer(avatar,dest.x-avatar.x,dest.z-avatar.z);
      assert(Math.hypot(avatar.x-dest.x,avatar.z-dest.z)<1e-7);
    }
  }
  assert.equal(areaName(west,6),"维修车间");
  assert.equal(areaName(west,9),"循环水泵房");
  assert.equal(areaName(east,6),"发电机房");
  const center=point(26.75,10.1);
  assert(!canStep(center,center.x,center.z));
  assert(!reachable(point(west,10.1),point(east,10.1)));
  assert(!reachable(point(26.1,6),point(26.1,8)));
  assert(!reachable(point(26.1,12),point(26.1,13.8)));
});

test("navigation, infected pursuit and the map can enter the pump service aisles",()=>{
  const start=point(22.325,5.9), target=point(27,12);
  const passage=nextPassage(start,target);
  assert.equal(passage.room,"循环水泵房");
  const route=mapTrail()(start,target);
  assert(route.length>=3);
  for(let i=1;i<route.length;i++) assert(reachable(route[i-1],route[i]));
  const field=pursuitField(target);
  let current=nearestWalkNode(start.x,start.z,true);
  for(let i=0;i<120 && current!==field.target;i++){
    const next=nextStep(current,target,field,current);
    assert(next);
    assert(reachable(current,next));
    current=nearestWalkNode(next.x,next.z,true);
  }
  assert.equal(current,field.target);
});

test("both baked pipe risers and the pad intercept sight while the two aisles stay clear",()=>{
  const {pad,stations}=PUMP_ROOM, zMid=(pad.front+pad.rear)/2;
  const alongZ=(x,y,z,far)=>sceneOccludes(new Vector3(x,y,z),new Vector3(0,0,1),far);
  for(const x of stations) {
    assert(!alongZ(x+1.45,2.25,zMid-.42,.2));
    assert(alongZ(x+1.45,2.25,zMid-.42,.7));
    assert(alongZ(x+.506,2.25,pad.front-.28,.7));
  }
  assert(alongZ(26.75,pad.height/2,8.8,1));
  assert(!alongZ(26.75,1.5,7.6,1.4));
  assert(!alongZ(26.75,1.5,11.8,1));
});
