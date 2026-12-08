import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three/webgpu";
import { makeInfected } from "../src/infected.js";
import { advanceResidentRecovery, startResidentRecovery } from "../src/resident-motion.js";
import { houseActorGround as terrain } from "../src/solo-actor-ground.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

const dt=1/60, shove={x:.86,y:0,z:.47}, running={x:1,z:2.4};
const at=node=>node.getWorldPosition(new Vector3());
const above=(node,root)=>{
  const p=at(node);
  return p.y-terrain.surfaceAt(p.x,p.z,root.position.y);
};
function actor(rig,id,stair=false) {
  const a=makeInfected(rig,id,null,false,null,false,terrain,true);
  const x=stair?4.14:-2, z=stair?0:-.4;
  a.root.position.set(x,terrain.floorAt(x,z,0),z);
  const region=(part,side)=>a.volumes.find(v=>v.part===part&&v.side===side);
  const hip=a.volumes.find(v=>/Hips$|Pelvis$/.test(v.bone.name)).bone;
  const knees=["left","right"].map(side=>region("leg",side).end);
  return {
    rig:a,hip,knees,head:region("head").bone,
    hit(part) { a.hit(shove,part,region(part,"left")?.bone,"left"); },
    pose(t,recovery,extra) { return a.update(dt,{speed:0,poseTime:t,residentRecovery:recovery,...extra}); },
  };
}

for (const [id,asset] of infectionRigs.entries()) {
  test("one leg impact can put a living actor on a knee and recover once · "+id,()=>{
    const a=actor(asset,id);
    a.pose(0);
    const start=above(a.head,a.rig.root);
    let r=startResidentRecovery(null,running,shove,"leg","left",0,"right");
    assert.equal(r.type,"kneel");
    assert.equal(r.support,"right");
    a.hit("leg");
    let minHead=start, contacts=0;
    for(let i=1;i<=130;i++){
      r=advanceResidentRecovery(r,dt,1);
      if(a.pose(i*dt,r))contacts++;
      minHead=Math.min(minHead,above(a.head,a.rig.root));
      if(r?.load>.65) assert.ok(above(a.knees[0],a.rig.root)>.035);
      if(i===30) {
        assert.ok(above(a.hip,a.rig.root)<.43);
        assert.ok(above(a.knees[0],a.rig.root)<.28);
      }
    }
    assert.ok(minHead<start-.55);
    assert.equal(contacts,1);
    assert.equal(r,null);
    assert.ok(above(a.head,a.rig.root)>start-.06);
  });

  test("stair support and consecutive hits retain a continuous low posture · "+id,()=>{
    const a=actor(asset,id,true);
    a.pose(0);
    let r=startResidentRecovery(null,running,shove,"leg","left",0,"right");
    a.hit("leg");
    let before;
    for(let i=1;i<=85;i++) {
      if(i===46) {
        before=at(a.head);
        a.hit("leg");
        r=startResidentRecovery(r,running,shove,"leg","left",0,"right");
      }
      r=advanceResidentRecovery(r,dt,.80);
      a.pose(i*dt,r);
      if(r?.load>.65) for(const knee of a.knees)
        assert.ok(above(knee,a.rig.root)>-.024,"knee entered support");
      if(i===46) assert.ok(at(a.head).distanceTo(before)<.095,"repeat hit reset to stand");
    }
    assert.ok(r && r.load>.05);
  });
}

test("side spill and wall catch select different posture clearances",()=>{
  const a=actor(infectionRigs[0],0), b=actor(infectionRigs[0],0);
  a.pose(0); b.pose(0);
  let free=startResidentRecovery(null,running,shove,"torso","left",0,"right");
  let blocked=startResidentRecovery(null,running,shove,"torso","left",0,"right");
  assert.equal(free.type,"spill");
  let contacts=0;
  for(let i=1;i<=35;i++) {
    free=advanceResidentRecovery(free,dt,1);
    blocked=advanceResidentRecovery(blocked,dt,.10);
    if(a.pose(i*dt,free)) contacts++;
    b.pose(i*dt,blocked);
  }
  assert.equal(contacts,1);
  const aHead=at(a.head), bHead=at(b.head);
  assert.ok(aHead.x>bHead.x+.20 && aHead.y<bHead.y-.16);
  assert.ok(at(a.head).y>.27);
});

test("a fatal hit on a kneeling actor blends to floor contact without standing first",()=>{
  for(const [id,asset] of infectionRigs.entries()) {
    const a=actor(asset,id,true);
    a.pose(0);
    let r=startResidentRecovery(null,running,shove,"leg","left",0,"right");
    a.hit("leg");
    for(let i=1;i<=31;i++) {
      r=advanceResidentRecovery(r,dt,.9);
      a.pose(i*dt,r);
    }
    const low=at(a.head);
    a.hit("torso");
    let count=0, highs=low.y;
    for(let i=0;i<=90;i++) {
      const landing=a.pose((32+i)*dt,i*dt<.91?r:null,{down:true,fallAge:i*dt});
      highs=Math.max(highs,at(a.head).y);
      if(i===0)assert.ok(at(a.head).distanceTo(low)<.21);
      if(landing) {
        count++;
        assert.ok(Math.abs(landing.y-terrain.surfaceAt(landing.x,landing.z,a.rig.root.position.y))<.005);
      }
    }
    assert.ok(highs<low.y+.23);
    assert.equal(count,1);
  }
});
