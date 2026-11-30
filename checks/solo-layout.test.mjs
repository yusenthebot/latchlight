import test from "node:test";
import assert from "node:assert/strict";
import { START, RADIO, RISE, DOOR, HURDLE, SPAWNS, moveHouse, houseNext, nearHouse, onHurdle } from "../src/solo-layout.js";

function walk(from,to,doorOpen) {
  const pos={...from};
  for (let i=0;i<800;i++) {
    if(Math.hypot(pos.x-to.x,pos.y-to.y,pos.z-to.z)<.05) return pos;
    const next=houseNext(pos,to,doorOpen);
    if(!next) return null;
    const dx=next.x-pos.x,dz=next.z-pos.z;
    const d=Math.hypot(dx,dz);
    if(d<.001) return null;
    const t=Math.min(.15/d,1);
    moveHouse(pos,dx*t,dz*t,{doorOpen});
  }
  return null;
}
test("through the laundry, the fire door, then the east stair to the radio",()=>{
  const approach={...DOOR,z:DOOR.z+.4};
  assert.ok(walk(START,approach,false));
  assert.ok(nearHouse(approach,DOOR));
  const radioApproach={...RADIO,x:RADIO.x+.55};
  assert.equal(houseNext(START,radioApproach,false),null);
  assert.ok(nearHouse(walk(START,radioApproach,true),RADIO));
  assert.equal(nearHouse({...RADIO,y:0},RADIO),false);
});
test("infected can pursue around solid furnishings and change floors on stairs",()=>{
  assert.equal(SPAWNS.length,11);
  for (const spawn of SPAWNS) assert.ok(walk(spawn,START,true),JSON.stringify(spawn));
});
test("players can jump the entry obstruction or use the ground-level bypass",()=>{
  const pos={x:HURDLE.x,z:HURDLE.z+.7,y:0};
  moveHouse(pos,0,-1.4);
  assert.ok(pos.z>HURDLE.z);
  moveHouse(pos,0,-.45,{jump:.55});
  assert.ok(onHurdle(pos));
  moveHouse(pos,0,-.65,{jump:.55});
  assert.ok(pos.z<HURDLE.z-.38);
  assert.equal(onHurdle(pos),false);
});
test("walls and slabs separate two actors with identical horizontal positions",()=>{
  const ground={x:1.5,z:0,y:0},up={...ground,y:RISE};
  assert.equal(houseNext(START,{...START,y:RISE},false),null);
  moveHouse(ground,-.8,0);
  assert.ok(ground.x>1.14);
  moveHouse(up,-.8,0);
  assert.ok(up.x<.8);
  assert.equal(up.y,RISE);
});
