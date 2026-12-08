import test from "node:test";
import assert from "node:assert/strict";
import {shoulderPassFor} from "../src/shoulder-pass.js";
import {shoulderPassRelease} from "../src/infected-state.js";
import {Campaign} from "../tools/campaign.mjs";

const body = (x,z) => ({hp:3,x,z});
const step = (a,others,t=1,moving=true,yaw=0) =>
  a.shoulderPass=shoulderPassFor(a,[a,...others],a,yaw,t,moving);

test("a close shoulder on the same walkable floor gives a side relative to facing",()=>{
  const a=body(0,2);
  assert.equal(step(a,[body(.58,2.3)]).side,1);
  const b=body(0,2);assert.equal(step(b,[body(-.58,1.7)],1,true,Math.PI).side,1);
  const c=body(0,2);
  assert.equal(step(c,[body(0,2.55),body(.55,1.38),{...body(-.55,2.3),hp:0}]),null);
  const east=body(.35,-16.2);
  assert.equal(step(east,[body(-.35,-16.1)]),null);
});
test("two passing neighbors preserve the original shoulder until it has unwound",()=>{
  const a=body(0,2), l=body(.62,2.2), r=body(-.52,2.1);
  const started=step(a,[l]);
  assert.equal(step(a,[r,l],1.1),started);
  assert.deepEqual(step(a,[r],1.2),{...started,releaseAt:1.2});
  assert.deepEqual(step(a,[r],1.3),{...started,releaseAt:1.2});
  assert.equal(step(a,[r],1.2+shoulderPassRelease+.001).side,-1);
  assert.equal(step(a,[r],1.6,false).releaseAt,1.6);
  assert.equal(step(a,[r],2,false),null);
});
test("the two original pursuers turn different shoulders during an unmodified chapter one chase",()=>{
  const c=new Campaign(), a=c.add(), b=c.add();
  const seen=new Map(), released=new Set();
  for(let i=0;i<480;i++){
    for(const p of [a,b]){
      const dz=p===b ? 0 : i<92 ? -1 : i<172 ? 1 : 0;
      c.command(p,{kind:"input",seq:p.seq+1,life:p.life,yaw:0,pitch:0,dx:0,dz,sprint:!!dz});
    }
    c.tick(1/30);
    for(const e of c.snapshot().campaign.enemies){
      if(!e.shoulderPass)continue;
      assert(e.hp>0 && !e.attack);
      assert.equal(e.shoulderPass.side,c.enemies.find(v=>v.id===e.id).shoulderPass.side);
      if(!seen.has(e.id)) seen.set(e.id,e.shoulderPass.side);
      if(e.shoulderPass.releaseAt!=null) released.add(e.id);
    }
  }
  assert.equal(seen.get(0),1);assert.equal(seen.get(1),-1);
  assert(released.has(0));
});
