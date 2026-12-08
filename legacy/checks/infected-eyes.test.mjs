import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three/webgpu";
import { makeInfected } from "../src/infected.js";
import { geometryGLTF, infectionRigs } from "../tools/infected-rigs.mjs";

const goggles = (await geometryGLTF("infected-grinder/goggles.glb")).scene;
const mechanic = { ...infectionRigs[1], goggles };
const states = (t, extra) => ({speed:0, clipTime:.4, poseTime:10+t, breathOrigin:10, ...extra});
const lidName = "Base_HumanHeadLEyelid";
const sample = (actor, t, extra) => actor.update(0, states(t, {hydrate:true, ...extra}));
const left = actor => actor.root.getObjectByName(lidName).quaternion.clone();

test("机械工上眼睑扫过真实角膜，眼球、头、护目镜和其余皮肤固定", () => {
  const actor = makeInfected(mechanic, 1);
  function record(t, extra) {
    sample(actor, t, extra);
    const head = actor.root.getObjectByName("Z_Head");
    const geo = head.geometry, indices = geo.attributes.skinIndex, weights = geo.attributes.skinWeight;
    const points = {left:[], right:[], other:[]};
    for (let i = 0; i < geo.attributes.position.count; i++) {
      let key = "other";
      for (let k = 0; k < 4; k++) {
        const joint = head.skeleton.bones[indices.getComponent(i,k)];
        if (weights.getComponent(i,k) > 0 && joint.name.endsWith("Eyelid")) {
          key = joint.name.endsWith("LEyelid") ? "left" : "right";
          break;
        }
      }
      points[key].push(head.localToWorld(head.getVertexPosition(i, new Vector3())));
    }
    const gear = [];
    actor.root.traverse(o => { if (/goggles/i.test(o.name)) gear.push(...o.matrixWorld.elements); });
    assert(gear.length > 0);
    return {points, gear};
  }
  const open = record(2.08, {noiseAge:.18}), closed = record(2.08);
  const released = record(2.32), rest = record(2.32, {noiseAge:.18});
  for (const side of ["left", "right", "other"]) {
    const neutral = open.points[side];
    const sweep = Math.max(...neutral.map((v, i) => v.distanceTo(closed.points[side][i])));
    assert(neutral.length > 50);
    if (side === "other") assert(sweep < 1e-6);
    else assert(sweep > .006 && sweep < .016, "upper lid sweep " + sweep);
    assert(rest.points[side].every((v, i) => v.distanceTo(released.points[side][i]) < 1e-6));
  }
  assert.deepEqual(closed.gear, open.gear);
});

test("逐帧、晚加入和房主时钟回拨取同一闭睑相位，两名感染者错开", () => {
  const running = makeInfected(mechanic,1), fresh = makeInfected(mechanic,1);
  const other = makeInfected(mechanic,3);
  for (let n = 0; n <= 123; n++) running.update(1/60, states(n/60));
  const ref = left(running);
  sample(fresh, 2.05);
  assert(ref.angleTo(left(fresh)) < 1e-6);
  sample(fresh, 18.6);
  sample(fresh, 2.05);
  assert(ref.angleTo(left(fresh)) < 1e-6);
  sample(other, 2.05);
  assert(ref.angleTo(left(other)) > .38);
  sample(fresh, 5.43);
  sample(running, 2.08);
  assert(left(fresh).angleTo(left(running)) < 1e-6);
});

test("声音到来时定睛，旧档、灯晃、死亡和复用有稳定的眼睑", () => {
  const a = makeInfected(mechanic,1);
  sample(a, 1.95);
  const open = left(a);
  sample(a, 2.08, {noiseAge:.18});
  assert(open.angleTo(left(a)) < 1e-6);
  sample(a, 2.08, {breathOrigin:undefined});
  assert(open.angleTo(left(a)) < 1e-6);
  sample(a, 1.95, {dazzled:true});
  const dazzle = left(a);
  assert(Math.abs(open.angleTo(dazzle) - .24) < 1e-5);
  a.update(1/60, states(1.97,{dazzled:true}));
  assert(dazzle.angleTo(left(a)) < 1e-6);
  sample(a, 2.08, {down:true,fallAge:2});
  const dead = left(a);
  sample(a, 10, {down:true,fallAge:10});
  assert(dead.angleTo(left(a)) < 1e-6);
  a.reset();
  assert(open.angleTo(left(a)) < 1e-6);
  const worker = makeInfected(infectionRigs[0],0);
  assert.equal(worker.root.getObjectByName(lidName), undefined);
  for (const extra of [{},{dazzled:true},{down:true,fallAge:3}]) sample(worker, 2.08, extra);
  worker.reset();
});

test("房主刚判定眩目与刚移开灯的第一帧，连播与新加入者的左右上睑一致", () => {
  const live = makeInfected(mechanic,1);
  sample(live,1.30);
  for (const [frame,dazzled] of [true,true,false,true,false].entries()) {
    const t = 1.30 + (frame+1)/60;
    live.update(1/60,states(t,{dazzled}));
    const guest = makeInfected(mechanic,1);
    sample(guest,t,{dazzled});
    for (const name of [lidName,"Base_HumanHeadREyelid"]) {
      const saved = guest.root.getObjectByName(name).quaternion;
      const running = live.root.getObjectByName(name).quaternion;
      assert(saved.angleTo(running) < 1e-6);
    }
  }
});
