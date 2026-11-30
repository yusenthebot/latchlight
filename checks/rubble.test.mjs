import assert from "node:assert/strict";
import test from "node:test";
import { Scene, Vector3 } from "three/webgpu";
import { createWreckage } from "../src/wreckage.js";

const materials = { plaster: 0xccbd9e, wood: 0x976c41 };
const normal = new Vector3(-1, 0, 0);
function fixture() {
  const scene = new Scene(), wreckage = createWreckage(scene);
  return {
    hit(id, at) {
      const point = new Vector3(1.8, 0.8, -10 + id / 20);
      wreckage.debris(point, normal, id % 2 ? "wood" : "plaster", 1 + id % 4, id, at);
    },
    frame(at, delta) { wreckage.update(delta, at, {}, null); },
    state() {
      return Object.fromEntries(Object.entries(materials).map(([key, color]) => {
        const mesh = scene.children.find(node => node.isInstancedMesh && node.material.color.getHex() === color);
        return [key, Array.from(mesh.instanceMatrix.array.subarray(0, mesh.count * 16))];
      }));
    },
    clear() { wreckage.reset(); },
  };
}

test("石膏块与木屑在漏帧和重进时复原同一运动姿态", () => {
  const smooth = fixture(), sparse = fixture();
  for (const view of [smooth, sparse]) { view.hit(78, -0.015); view.hit(79, 0.02); }
  for (let tick = 0; tick < 11; tick++) smooth.frame(tick / 60, 1 / 60);
  smooth.frame(.19,.02); sparse.frame(.19,.08);
  assert.deepEqual(smooth.state(), sparse.state());
  const midair = sparse.state();
  sparse.frame(35,.08); smooth.frame(3,.08);
  assert.notDeepEqual(midair, sparse.state());
  assert.deepEqual(smooth.state(), sparse.state());
});

test("连续命中封顶后仍可重建碎块，清场后可以再次使用两个碎块池", () => {
  const live = fixture(), resumed = fixture();
  for (let id=0; id<50; id++) {
    live.hit(id,id/8); live.frame(id/8,.05);
    resumed.hit(id,id/8);
  }
  for(const view of [live,resumed]) view.frame(2000,.02);
  const record=live.state();
  assert.equal(record.plaster.length,84*16);
  assert.equal(record.wood.length,52*16);
  assert.deepEqual(record,resumed.state());
  resumed.clear();
  assert.deepEqual(resumed.state(),{plaster:[],wood:[]});
  const fresh=fixture();
  for(const view of [fresh,resumed]) { view.hit(21,0);view.hit(22,0);view.frame(3,.08); }
  assert.deepEqual(fresh.state(),resumed.state());
});
