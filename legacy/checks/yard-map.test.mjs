import test from "node:test";
import assert from "node:assert/strict";
import { renderMap } from "../src/map.js";
import { mapArea, mapGuide, taskMarker } from "../src/wayfinding.js";
import { mapTrail } from "../src/walk-grid.js";
import { englishHud } from "../src/hud-english.js";
import { roomEnglish } from "../src/room-english.js";
import { YARD_ENTRY, YARD_MUSTER } from "../src/yard.js";

test("yard floor plan fits the gate, both crew markers and a navigable route in either language", () => {
  const gate=taskMarker({stage:"yard"},YARD_ENTRY);
  assert.deepEqual(gate,{...YARD_MUSTER,label:"北侧集合门"});
  const mate={x:106,z:4,hp:100};
  const guide=mapGuide(YARD_ENTRY,mate,gate,"mission");
  assert.equal(guide.selfArea,"编组场货梯");
  assert.equal(guide.buddyArea,"东装卸棚");
  assert.equal(guide.targetArea,"北侧集合门");
  guide.trail=mapTrail()(YARD_ENTRY,gate);
  assert(guide.trail.length>1);
  for(const label of [x=>x,englishHud]){
    const written=[],circles=[],moves=[];
    const ctx=new Proxy({fillText:(s,x,y)=>written.push([s,x,y]),arc:(x,y)=>circles.push([x,y]),translate:(x,y)=>moves.push([x,y])},{get:(o,k)=>o[k]??(()=>{})});
    renderMap({width:480,height:380,getContext:()=>ctx},YARD_ENTRY,0,[],gate,mate,null,guide,label);
    assert(written.some(([s])=>s===label("西侧高台")));
    assert(!written.some(([s])=>s===label("值班室")));
    for(const [x,y] of [...circles,...moves,...written.map(t=>t.slice(1))])assert(x>=0&&x<=480&&y>=0&&y<=380);
    if(label===englishHud)assert(written.every(([text])=>!/[\u3400-\u9fff]/.test(text)));
  }
});
test("yard vote and ending are distinct from restarting the factory",()=>{
  for (const text of ["继续去编组场","撤回编组场选择","全队抵达集合门","从编组场货梯重试","第三章 · 夜班编组场"])
    assert(!/[\u3400-\u9fff]/.test(roomEnglish(text)));
  assert.equal(englishHud(mapArea(YARD_MUSTER)),"North muster gate");
});
