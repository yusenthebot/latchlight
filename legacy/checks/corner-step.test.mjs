import test from "node:test";
import assert from "node:assert/strict";
import { Quaternion, Vector3 } from "three";
import { makeInfected } from "../src/infected.js";
import { chaseHeading } from "../src/infected-swing.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { Campaign } from "../tools/campaign.mjs";

const foot = (rig, side) => rig.volumes.find(v=>v.side===side && v.end?.name.endsWith("Foot")).end;
const point = bone => bone.getWorldPosition(new Vector3());
const orientation = bone => bone.getWorldQuaternion(new Quaternion());
const flatDrift = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);

for (const [index,asset] of infectionRigs.entries()) {
  test("an actual planted boot stays at its world contact on both turn directions, rig "+index, () => {
    for (const direction of [-1,1]) {
      const host=makeInfected(asset,index+3), neutral=makeInfected(asset,index+3);
      const dt=1/60, speed=index===0 ? 1.3 : 2.05;
      let yaw=0, x=0, z=0, tested=false;
      for(let frame=0;frame<85;frame++) {
        const angle=frame>=32 ? direction*Math.PI/2 : 0;
        const time=dt*frame;
        yaw=chaseHeading(yaw,Math.sin(angle),Math.cos(angle),dt);
        x+=dt*speed*Math.sin(angle);
        z+=dt*speed*Math.cos(angle);
        for(const rig of [host,neutral]) {
          rig.root.position.set(x,0,z);
          rig.root.rotation.y=yaw;
        }
        host.update(dt,{speed,poseTime:time});
        neutral.update(dt,{speed,poseTime:time,corner:null});
        const plant=host.corner;
        if(frame<32 || frame===84) assert.equal(plant,null);
        if(!plant || Math.abs(time-plant.at-.1)>.001) continue;
        assert.equal(Math.sign(plant.bend),direction);
        const shoe=foot(host,plant.side);
        assert(flatDrift(point(shoe),plant)<.002);
        assert(orientation(shoe).angleTo(new Quaternion().fromArray(plant.rotation))<.002);
        assert(flatDrift(point(foot(neutral,plant.side)),plant)>.06);
        const head=rig=>rig.volumes.find(v=>v.part==="head").bone;
        assert(point(head(host)).distanceTo(point(head(neutral)))>.05);
        // A guest entering mid-plant rebuilds the boot from the wire data on its first frame.
        const guest=makeInfected(asset,index+3);
        guest.root.position.copy(host.root.position);
        guest.root.rotation.y=yaw;
        guest.update(0,{speed,poseTime:time,corner:structuredClone(plant),hydrate:true,clipTime:host.clipTime});
        assert(point(shoe).distanceTo(point(foot(guest,plant.side)))<.002);
        assert(orientation(shoe).angleTo(orientation(foot(guest,plant.side)))<.002);
        tested=true;
      }
      assert(tested);
    }
  });
}

test("the campaign publishes the actual turn contact and clears it after the actor drops", () => {
  const game=new Campaign(), a=game.add(), b=game.add();
  const e=game.enemies[0];
  for (const other of game.enemies.slice(1)) other.hp=0;
  Object.assign(e,{x:0,z:-5,yaw:0,alert:true,speed:0});
  Object.assign(a,{x:0,z:-2.35});
  Object.assign(b,{x:0,z:4.7});
  // Let the chase establish its normal stride, then have the same player sprint
  // across the corridor. A changed spawn yaw alone need not cause a loaded turn.
  for(let tick=0;tick<18;tick++) game.tick(1/30);
  assert.equal(e.pursuedId,a.id);
  assert(e.z> -4.2 && e.speed>1 && Math.abs(e.yaw)<.01);
  assert.equal(e.corner,null);
  let observed;
  for(let tick=0;tick<16;tick++) {
    game.command(a,{kind:"input",seq:tick+1,life:a.life,dx:1,dz:0,yaw:0,pitch:0,sprint:true});
    game.tick(1/30);
    const frame=game.snapshot().campaign.enemies.find(actor=>actor.id===e.id);
    if (frame.corner) {
      observed=frame.corner;
      assert.deepEqual(observed,e.corner);
      assert(a.x>.2 && e.yaw>.05 && observed.bend>0);
      assert(["left","right"].includes(observed.side));
      assert(observed.rotation.every(Number.isFinite));
      assert(Math.hypot(e.x-observed.x,e.z-observed.z)<.6);
      break;
    }
  }
  assert(observed);
  e.hp=0;
  assert.equal(game.snapshot().campaign.enemies.find(actor=>actor.id===e.id).corner,undefined);
});

test("the plant releases during the wind-up, and reset or teleport cannot invent a heavy step", () => {
  const rig=makeInfected(infectionRigs[0],3), dt=1/60;
  for(let n=0;n<32;n++)rig.update(dt,{speed:1.3});
  rig.root.rotation.y+=.075;
  rig.update(dt,{speed:1.3});
  assert(rig.corner);
  const stamp=rig.corner.at;
  rig.update(dt,{speed:0,attacking:true,attackLength:.64,attackRemaining:.64});
  assert.equal(rig.corner.at,stamp);
  assert(rig.corner.releaseAt>stamp);
  for(let n=1;n<13;n++)rig.update(dt,{speed:0,attacking:true,attackLength:.64,attackRemaining:.64-n*dt});
  assert.equal(rig.corner,null);
  rig.reset();
  rig.root.rotation.y=2.3;
  rig.update(dt,{speed:2.05,hydrate:true});
  rig.root.position.x+=4;
  rig.root.rotation.y=-1.9;
  rig.update(dt,{speed:2.05});
  assert.equal(rig.corner,null);
});
