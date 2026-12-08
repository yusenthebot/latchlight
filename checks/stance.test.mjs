import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from "three/webgpu";
import { fireDoorCrack, leanClearance } from "../src/near-wall.js";
import { tacticalPace, tacticalStance } from "../src/stance.js";

test("held breath stops footsteps and movement while preserving a camera lean", () => {
  const stance = tacticalStance();
  assert.equal(tacticalPace({listening:true,sprint:true}),0);
  for (let i=0;i<24;i++) stance.advance(1/60,true,-1);
  assert.ok(stance.focus > .98 && stance.lean < -.98);
  assert.equal(stance.evade(-1,true,true),false);
  stance.advance(.1,false,0);
  assert.ok(stance.focus < .31 && stance.lean > -.3);
  assert.ok(tacticalPace({retreat:true,sprint:true}) < tacticalPace({sprint:false}));
});

test("the sidestep spends stamina and integrates the same distance across refresh rates", () => {
  for (const rate of [30,60,144]) {
    const stance = tacticalStance();
    assert.equal(stance.evade(-1,false,false),false);
    assert.equal(stance.evade(-1,true,false),true);
    assert.equal(stance.evade(1,true,false),false);
    let distance = 0;
    while (stance.dodge > 0) distance += stance.advance(1/rate,false,0);
    assert.ok(Math.abs(distance+.76) < 1e-8);
    assert.equal(stance.evade(1,true,false),true);
    while (stance.dodge > 0) stance.advance(1/rate,false,0);
    assert.equal(stance.evade(1,true,false),false);
    stance.reset();
    assert.equal(stance.stamina,1);
  }
});

test("a doorway lip trims the near plane while the open direction permits the full peek", () => {
  const jamb = new Mesh(new BoxGeometry(.10,2,.10),new MeshBasicMaterial());
  jamb.position.set(.26,1.4,-.10);
  jamb.updateMatrixWorld();
  const limit = leanClearance(), from = new Vector3(0,1.55,0);
  const world = {colliders:[jamb]};
  assert.ok(Math.abs(limit(from,0,.34,world)-.125) < 1e-7);
  assert.ok(Math.abs(limit(from,0,-.34,world)+.34) < 1e-7);
  assert.equal(limit(from,0,0,world),0);
});

test("the cracked position updates the actual collision leaf through its hinge", () => {
  const door = {x:1.5,z:-1.6,w:1.5,h:2.2};
  const hinge = new Group();
  hinge.position.set(door.x+door.w/2,0,door.z);
  const leaf = new Mesh(new BoxGeometry(door.w-.025,door.h-.026,.12));
  leaf.userData.surface = "metal";
  leaf.position.set(-door.w/2,door.h/2,0);
  hinge.add(leaf);
  const set = fireDoorCrack({colliders:[leaf]},door);
  assert.equal(typeof set,"function");
  set(-.36);
  const pos = new Vector3().setFromMatrixPosition(leaf.matrixWorld);
  assert.ok(pos.z < door.z-.25 && pos.x > door.x);
  assert.equal(fireDoorCrack({colliders:[]},door),null);
});
