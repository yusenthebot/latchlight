import test from "node:test";
import assert from "node:assert/strict";
import {Matrix4, Scene, Vector3} from "three/webgpu";
import {mountWorkshopCurtains} from "../src/workshop-curtains.js";
import {entrances} from "../src/reinforcements.js";

test("a crossing brushes one strip, then the free tip rebounds without disturbing the rail or replaying audio", t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {configurable:true, value:{
    createElement:() => ({getContext:() => ({fillRect(){}})}),
  }});
  t.after(() => previous ? Object.defineProperty(globalThis, "document", previous) : delete globalThis.document);
  const clips = [], scene = new Scene();
  const update = mountWorkshopCurtains(scene, (point,speed) => clips.push({point,speed}));
  const strips = scene.getObjectByName("Service bay curtain");
  function position(index, depth) {
    const matrix = new Matrix4();
    strips.getMatrixAt(index, matrix);
    return new Vector3(0, depth, 0).applyMatrix4(matrix);
  }
  const gate = entrances[0], index = 4;
  const x = gate.x + (gate.width - 0.18) / 16;
  const rest = position(index,-1), top = position(index,0), untouched = position(0,-1);
  const actor = {id:12, x, z:gate.z+0.8, hp:100};
  const state = {epoch:1, enemies:[actor]};
  update(state,0);
  const freed = [];
  for (let tick=1; tick <= 96; tick++) {
    const now = tick/30;
    actor.z = gate.z + 0.8 - now*3;
    update(state,now);
    update(state,now);
    if (actor.z < gate.z - .57) freed.push(position(index,-1).z-rest.z);
    assert(position(index,0).distanceTo(top)<1e-7);
    assert(position(0,-1).distanceTo(untouched)<1e-7);
  }
  assert.equal(clips.length,1);
  assert(Math.abs(clips[0].speed-3)<1e-7);
  assert(Math.abs(clips[0].point.x-x)<1e-6);
  assert(Math.max(...freed)>.03);
  assert(Math.abs(freed.at(-1))<.001);
  // Looking into an occupied curtain after a room restart creates no historical sound.
  actor.z = gate.z-.12; update({...state,epoch:2},0.2);
  assert.equal(clips.length,1);
});

test("room snapshots keep the entrance face across reload and clear it after leaving or changing epoch", async () => {
  const {Campaign} = await import("../tools/campaign.mjs");
  const room = new Campaign(), player = room.add();
  room.add();
  const gate = entrances[0], enemy = room.enemies[0];
  const key = "infected-" + enemy.id;
  const sides = () => room.snapshot().campaign.curtainSides;
  Object.assign(player,{x:gate.x,z:gate.z+.32}); Object.assign(enemy,{x:gate.x,z:gate.z-.28});
  assert.equal(sides()["player-0"],1); assert.equal(sides()[key],-1);
  player.z = gate.z-.10; enemy.z = gate.z+.11;
  assert.equal(sides()["player-0"],1); assert.equal(sides()[key],-1);
  room.epoch++;
  assert.equal(sides()["player-0"],-1); assert.equal(sides()[key],1);
  player.z = gate.z-1.2; enemy.hp = 0;
  assert.equal(sides()?.["player-0"],undefined); assert.equal(sides()?.[key],undefined);
});
