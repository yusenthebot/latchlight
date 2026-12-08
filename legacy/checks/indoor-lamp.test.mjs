import assert from "node:assert/strict";
import test from "node:test";
import { Campaign } from "../tools/campaign.mjs";
import { seesSurvivor } from "../tools/yard-watch.mjs";

const tick=(g,n)=>{for(let i=0;i<n;i++) g.tick(1/30);};
const input=(g,p,data)=>g.command(p,{kind:"input",life:p.life,seq:p.seq+1,
  yaw:p.yaw,pitch:p.pitch,dx:0,dz:0,...data});
const toggle=(g,p)=>g.command(p,{kind:"lamp",life:p.life,seq:p.seq+1});
function room() {
  const g=new Campaign(), a=g.add(), b=g.add(), worker=g.enemies[0];
  return {g,a,b,worker,watch:worker.indoor};
}

test("at the actual first chapter spawn a short light draws a glance without revealing a survivor",()=>{
  const {g,a,b,worker,watch}=room(), start={x:worker.x,z:worker.z};
  assert(Math.hypot(worker.x-a.x,worker.z-a.z)>11 && seesSurvivor(worker,a,14,g.shotSurfaces));
  tick(g,31);
  assert(!worker.alert && !worker.noiseTurn);
  toggle(g,b);tick(g,13);
  const cue=g.snapshot().campaign.enemies[0].noiseTurn;
  assert(cue && cue.side===1);
  assert(!worker.alert && !watch.point && watch.seenId==null);
  toggle(g,b);tick(g,50);
  assert(!worker.alert && !worker.noiseTurn && !watch.point);
  assert.deepEqual({x:worker.x,z:worker.z},start);
  assert.equal(g.enemies.filter(e=>e.alert).length,0);
});

test("a sustained light attracts only the exposed worker and follows the actual bearer, not the nearer dark partner",()=>{
  const {g,a,b,worker,watch}=room(), startZ=worker.z;
  toggle(g,b);tick(g,35);
  assert.equal(watch.seenId,b.id);
  assert.deepEqual(watch.point,{x:b.x,z:b.z});
  assert(worker.alert && worker.z>startZ+.15);
  assert(!g.enemies.filter(e=>e!==worker).some(e=>e.alert || e.noiseTurn));
  // The other lamp joining the existing chase cannot redirect it.
  toggle(g,a);tick(g,4);
  assert.equal(watch.seenId,b.id);
  const last={...watch.point};
  for(let i=0;i<12;i++){if(!i)toggle(g,b);input(g,b,{dx:1,crouch:true});tick(g,1);}
  assert(b.x>last.x+.3 && watch.seenUntil<=g.now);
  assert.deepEqual(watch.point,last);
  input(g,b,{crouch:true});toggle(g,b);tick(g,27);
  assert(Math.hypot(b.x-worker.x,b.z-worker.z)>8.2,"outside ordinary sight");
  assert.equal(watch.seenId,b.id);
  assert.deepEqual(watch.point,{x:b.x,z:b.z});
});

test("a flicker preserves recognition but a forgotten lamp must earn a full second look",()=>{
  const {g,a,b,worker,watch}=room();
  toggle(g,b);tick(g,31);
  const old={...watch.point};
  toggle(g,b);input(g,b,{dx:1,crouch:true});tick(g,2);
  assert.deepEqual(watch.point,old);
  input(g,b,{crouch:true});toggle(g,b);tick(g,5);
  assert.deepEqual(watch.point,{x:b.x,z:b.z});

  toggle(g,b);
  Object.assign(a,{x:22,z:0});Object.assign(b,{x:23,z:0});tick(g,174);
  assert(!worker.alert && !watch.point);
  Object.assign(worker,{x:-.6,z:-7.2,yaw:0});
  Object.assign(b,{x:.65,z:4,yaw:0});toggle(g,b);tick(g,18);
  assert(!worker.alert && !watch.point);
  tick(g,15);
  assert.equal(watch.seenId,b.id);
  assert.deepEqual(watch.point,{x:b.x,z:b.z});
});

test("a nearer visible survivor or a newly heard shot takes precedence over the former lamp",()=>{
  for (const stimulus of ["sight","shot"]) {
    const {g,a,b,worker,watch}=room();
    toggle(g,b);tick(g,32);toggle(g,b);tick(g,7);
    if (stimulus==="sight") {
      Object.assign(a,{x:worker.x,z:worker.z+4});
      tick(g,6);
      assert.equal(watch.seenId,a.id);
    } else {
      input(g,a,{pitch:.9});
      g.command(a,{kind:"shot",life:a.life,seq:a.seq+1});
      assert.equal(a.fireEvent,1);
      assert(watch.loudUntil>g.now);
    }
    assert.deepEqual(watch.point,{x:a.x,z:a.z});
    const known={...watch.point};
    Object.assign(a,{x:22,z:0});toggle(g,b);tick(g,22);
    assert(Math.hypot(b.x-worker.x,b.z-worker.z)>8.2);
    assert.deepEqual(watch.point,known,stimulus);
  }
});

test("remembering the bearer does not reveal their new position across a closed wall",()=>{
  const {g,a,b,worker,watch}=room();
  toggle(g,b);tick(g,32);toggle(g,b);
  const known={...watch.point};
  Object.assign(a,{x:22,z:0});
  Object.assign(worker,{x:3.7,z:4.6,yaw:-Math.PI/2});
  Object.assign(b,{x:1.15,z:4.8,yaw:-Math.PI/2});
  assert(!seesSurvivor(worker,b,14,g.shotSurfaces));
  toggle(g,b);tick(g,16);
  assert(!seesSurvivor(worker,b,14,g.shotSurfaces));
  assert.deepEqual(watch.point,known);
});

test("different bearers cannot pool exposure; aiming aside even between sight scans resets it",()=>{
  const {g,a,b,worker,watch}=room();
  toggle(g,a);tick(g,16);toggle(g,a);toggle(g,b);tick(g,14);
  assert(!worker.alert);
  input(g,b,{yaw:Math.PI});tick(g,1);
  input(g,b,{yaw:0});tick(g,17);
  assert(!worker.alert);
  tick(g,18);
  assert(worker.alert && watch.seenId===b.id);
});

test("an aimed beam through masonry, behind the worker, past its range or over its head gives no cue",()=>{
  for (const situation of ["masonry","behind","far","ceiling"]) {
    const {g,a,b,worker,watch}=room();
    Object.assign(b,{x:22,z:0});
    if (situation==="masonry") {
      Object.assign(worker,{x:3.7,z:4.6,yaw:-Math.PI/2});
      Object.assign(a,{x:1.15,z:4.8,yaw:-Math.PI/2,pitch:0});
      assert(!seesSurvivor(worker,a,14,g.shotSurfaces));
    } else if (situation==="behind") worker.yaw=Math.PI;
    else if (situation==="far") worker.z=-11.5;
    else input(g,a,{pitch:.9});
    toggle(g,a);tick(g,41);
    assert(!worker.alert && !worker.noiseTurn && !watch.point,situation);
  }
});
