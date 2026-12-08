import test from "node:test";
import assert from "node:assert/strict";
import { Box3, Matrix4, Raycaster, Vector3 } from "three";
import { makeInfected } from "../src/infected.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

test("only the maintenance worker wears the rigid lamp helmet", () => {
  const crew = [2, 3, 4, 5].map(id => makeInfected(infectionRigs[id % 3 === 1 ? 1 : 0], id));
  assert.deepEqual(crew.map(a => !!a.root.getObjectByName("Maintenance hard hat")), [false, false, true, false]);
  assert.deepEqual(crew.map(a => !!a.root.getObjectByName("Fisherman hat")), [false, true, false, false]);
});

for (const asset of infectionRigs) {
  test("helmet clears the bare scalp and follows rig " + asset.index, () => {
    const rig = makeInfected(asset, 4);
    const hat = rig.root.getObjectByName("Maintenance hard hat");
    const head = rig.volumes.find(v => v.part === "head").bone;
    assert.equal(hat.parent, head);
    rig.root.updateMatrixWorld(true);
    const shape = new Box3().setFromObject(hat);
    const points = [];
    rig.root.traverse(node => {
      if (!node.isSkinnedMesh) return;
      const bone = node.skeleton.bones.indexOf(head);
      if (bone < 0) return;
      const {skinIndex, skinWeight} = node.geometry.attributes;
      for (let i=0; i<skinIndex.count; i++) {
        if (![0,1,2,3].some(k => skinIndex.getComponent(i,k) === bone && skinWeight.getComponent(i,k) > .8)) continue;
        points.push(node.getVertexPosition(i,new Vector3()).applyMatrix4(node.matrixWorld));
      }
    });
    const scalp = new Box3().setFromPoints(points);
    // Check actual shell triangles above the crown; avoid the rim, strap and facial vertices.
    const ray = new Raycaster(), down = new Vector3(0,-1,0);
    const crown = points.filter(p => p.y > scalp.max.y - .043);
    assert(crown.length > 8);
    for (let i=0; i<crown.length; i+=Math.max(1,Math.floor(crown.length/15))) {
      const sample = crown[i];
      ray.set(new Vector3(sample.x,shape.max.y + .1,sample.z),down);
      const hit = ray.intersectObject(hat,true)[0];
      assert(hit && hit.point.y > sample.y+.005, "exposed crown at "+sample.toArray());
    }
    const relative = () => new Matrix4().copy(head.matrixWorld).invert().multiply(hat.matrixWorld);
    const binding = relative();
    for (let frame=0; frame<36; frame++) {
      rig.update(1/30,{speed:1.55,entrySide:1,entryAge:frame/30});
      rig.root.updateMatrixWorld(true);
      assert(relative().elements.every((v,i) => Math.abs(v-binding.elements[i])<1e-8));
    }
  });
}
