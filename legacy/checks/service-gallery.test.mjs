import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import { areaName } from "../src/annex.js";
import { canStep, reachable } from "../src/route.js";
import { nextPassage } from "../src/wayfinding.js";
import { nearestWalkNode, pursuitField, nextStep } from "../src/walk-grid.js";
import { GALLERY, ROLLER } from "../src/transfer-gallery.js";
import { sceneOccludes } from "../tools/arena.mjs";

const point = (x, z) => ({x, z});
test("both gallery entrances clear the old furniture and the new perimeter remains solid", () => {
  for (const [lo, hi] of GALLERY.doors) {
    const x = (lo + hi)/2;
    assert(reachable(point(x,-19.3),point(x,-22.3)));
    assert(reachable(point(x,-22.3),point(x,-19.3)));
  }
  assert.equal(areaName(25, -25.8), "北侧检修廊");
  for (const [x,z] of [[25,-21],[25,-27],[35,-24],[16.6,-24],[26,-24.1]])
    assert.equal(canStep(point(x,z),x,z), false);
  const sides = [ROLLER.z-1.10, ROLLER.z+1.10];
  for (const z of sides) assert(reachable(point(18.2,z),point(33.3,z)));
  assert.equal(reachable(point(26,sides[0]),point(26,sides[1])),false);
});

test("two workers can pass the parked tool cart and turn around the returns rack", () => {
  for (const z of [-25.40, -24.94])
    assert(reachable(point(23.2,z),point(26.2,z)));
  for (const x of [32.65, 33.25])
    assert(reachable(point(x,-25.40),point(x,-22.80)));
  for (const p of [point(24.7,-26.18),point(34.46,-23.98),point(34.13,-25.43)])
    assert.equal(canStep(p,p.x,p.z),false);
  assert(reachable(point(31.2,-19.3), ROLLER.loadAccess));
});

test("floor plan and infected pursuit find the two unlocked gallery doors", () => {
  for (const [x, access] of [[31.2, ROLLER.loadAccess],[17.75, ROLLER.unloadAccess]]) {
    const approach = point(x, -19.5);
    const passage = nextPassage(approach, access);
    assert.equal(passage.room, "北侧检修廊");
    assert.equal(passage.x, x);
    const field = pursuitField(access);
    let here = nearestWalkNode(approach.x, approach.z);
    assert(here && field?.target);
    let crossed = false;
    for (let i=0; i<180 && here !== field.target; i++) {
      const next = nextStep(here, access, field, here);
      assert.notEqual(here, next);
      assert(reachable(here, next));
      if (Math.abs(next.z-GALLERY.south)<0.13 && Math.abs(next.x-x)<1) crossed = true;
      here = next;
    }
    assert(crossed && here === field.target);
  }
  const branch = nextPassage(point(31.2,-15.5),point(22.45,-19.85));
  assert.equal(branch.room, "转运厅");
});

test("host geometry admits both door sightlines and catches the tray below shoulder level", () => {
  const north = new Vector3(0,0,-1);
  for (const [lo,hi] of GALLERY.doors) {
    const x = (lo+hi)/2;
    assert.equal(sceneOccludes(new Vector3(x,1.55,-20.5), north, 1.3), false);
  }
  assert.equal(sceneOccludes(new Vector3(25,1.55,-20.5), north, 1.3), true);
  assert.equal(sceneOccludes(new Vector3(26,0.66,-22.9), north, 2.1), true);
  assert.equal(sceneOccludes(new Vector3(26,1.60,-22.9), north, 2.1), false);
  assert.equal(sceneOccludes(new Vector3(26,1.60,-25.9), north, 1.5), true);
});
