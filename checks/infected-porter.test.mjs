import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three/webgpu";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { makeInfected } from "../src/infected.js";
import { porterExpression } from "../src/infected-eyes.js";

test("the porter opens his jaw on a lunge and blinks through the same skinned face", () => {
  const actor = makeInfected(infectionRigs[0], 0);
  const face = actor.root.getObjectByName("Porter_face");
  const jaw = actor.root.getObjectByName("PorterJaw");
  const lids = ["PorterLeftLid", "PorterRightLid"].map(name => actor.root.getObjectByName(name));
  const control = porterExpression(actor.root, 0);
  const vertices = [jaw, ...lids].map(joint => {
    const jointIndex = face.skeleton.bones.indexOf(joint);
    assert.ok(jointIndex >= 0);
    const { skinIndex, skinWeight } = face.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i++) {
      for (let k = 0; k < 4; k++) {
        if (skinIndex.getComponent(i, k) === jointIndex && skinWeight.getComponent(i, k) > .88) return i;
      }
    }
    assert.fail("Each facial joint must carry visible surface vertices");
  });
  function points() {
    actor.root.updateMatrixWorld(true);
    return vertices.map(i => face.localToWorld(face.getVertexPosition(i, new Vector3())));
  }
  const rest = points();
  control.pose({ attacking: true, residentLunge: { phase: .5 } }, 0);
  const lunge = points();
  assert.ok(lunge[0].distanceTo(rest[0]) > .005);
  assert.ok(lunge[1].distanceTo(rest[1]) < .0001);
  control.pose({ poseTime: 3.62 }, 0);
  const blink = points();
  assert.ok(blink[1].distanceTo(rest[1]) > .004);
  assert.ok(blink[2].distanceTo(rest[2]) > .004);
  control.reset();
  assert.ok(points().every((point, i) => point.distanceTo(rest[i]) < .0001));
});
