import test from "node:test";
import assert from "node:assert/strict";
import { Quaternion, Vector3 } from "three";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { makeInfected } from "../src/infected.js";
import { infectedState } from "../src/infected-state.js";

for (const [i, rig] of infectionRigs.entries()) {
  test("yard worker turns its head before its shoulders and releases on rig " + i, () => {
    const actor = makeInfected(rig, i);
    const bone = part => actor.volumes.find(v => v.part === part).bone;
    const feet = actor.volumes.filter(v => v.part === "leg" && v.end.name.endsWith("Foot"));
    function pose(age, side) {
      const e = {hp:5, speed:0, yardHear:{at:2,side}};
      actor.update(0,{...infectedState(e, 2+age),clipTime:.35,hydrate:true});
      return {
        head:bone("head").getWorldQuaternion(new Quaternion()),
        torso:bone("torso").getWorldQuaternion(new Quaternion()),
        feet:feet.map(v=>v.end.getWorldPosition(new Vector3())),
      };
    }
    const first=pose(.105,1), full=pose(.36,1), left=pose(.36,-1), released=pose(.73,1);
    const idle=pose(.105,0), midIdle=pose(.36,0), endIdle=pose(.73,0);
    assert.ok(first.head.angleTo(idle.head)>.28 && first.torso.angleTo(idle.torso)<.001);
    assert.ok(full.torso.angleTo(midIdle.torso)>.23 && full.head.angleTo(left.head)>.85);
    assert.ok(released.head.angleTo(endIdle.head)<.001);
    assert.equal(feet.length,2);
    full.feet.forEach((foot,j)=>assert.ok(foot.distanceTo(midIdle.feet[j])<.00001));
  });
}

test("the shunter wears one bound uniform, with the same skeleton on the host and browser", () => {
  const regular=makeInfected(infectionRigs[0],0), worker=makeInfected(infectionRigs[0],0,null,false,null,true);
  assert(regular.root.getObjectByName("Line vest"));
  assert(!worker.root.getObjectByName("Line vest"));
  const jacket=worker.root.getObjectByName("Yard shunter");
  assert(jacket?.isSkinnedMesh);
  const skins=[];worker.root.traverse(n=>{if(n.isSkinnedMesh && n!==jacket)skins.push(n);});
  assert(skins.some(mesh=>mesh.skeleton===jacket.skeleton));
  const rows=jacket.geometry.attributes.skinWeight, indices=jacket.geometry.attributes.skinIndex;
  for(let i=0;i<rows.count;i++){
    let sum=0;
    for(let j=0;j<4;j++){
      const weight=rows.getComponent(i,j);sum+=weight;
      if(weight>0)assert(indices.getComponent(i,j)<jacket.skeleton.bones.length);
    }
    assert(Math.abs(sum-1)<.005);
  }
  worker.update(1/30,{speed:2.1});
  for(let i=0;i<rows.count;i+=5)assert(worker.root.worldToLocal(
    jacket.localToWorld(jacket.getVertexPosition(i,new Vector3()))).length()<2.5);
});
