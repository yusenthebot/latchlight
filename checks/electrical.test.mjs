import test from "node:test";
import assert from "node:assert/strict";
import {
  Scene,
  Vector3,
  Box3,
  PointLight,
  MeshStandardMaterial,
} from "three/webgpu";
import { createElectrical } from "../src/electrical.js";
const v = (x, y, z) => new Vector3(x, y, z);
test("bounded shot cuts the cable at its crossing, moves the free ends and resets", () => {
  const scene = new Scene(),
    c = createElectrical(scene),
    events = [],
    audio = { electric: (p) => events.push(p.clone()) };
  c.addWire(
    [
      [-1, 2, 0],
      [0, 1.7, 0],
      [1, 2, 0],
    ],
    0.02,
    new MeshStandardMaterial(),
    true,
  );
  c.trace(v(0, 1.7, 2), v(0, 1.7, 0.3), audio);
  assert.equal(c.cutCount, 0);
  c.trace(v(0, 1.7, 2), v(0, 1.7, -1), audio);
  assert.equal(c.cutCount, 1);
  for (let i = 0; i < 50; i++) c.update(1 / 60, i / 60, audio);
  assert.ok(events.length >= 2 && events[0].distanceTo(events[1]) > 0.01);
  c.trace(v(0, 1.7, 2), v(0, 1.7, -1), audio);
  assert.equal(c.cutCount, 1);
  c.reset();
  assert.equal(c.cutCount, 0);
});
test("occlusion, light decay, repeat hit and round reset", () => {
  const c = createElectrical(new Scene()),
    l = new PointLight(0xffffff, 14),
    m = new MeshStandardMaterial(),
    audio = { electric() {} };
  c.lamp("test", l, new Box3(v(-0.2, 1.8, -0.2), v(0.2, 2.2, 0.2)), m);
  c.trace(v(0, 2, 3), v(0, 2, 0.4), audio);
  assert.equal(c.darkCount, 0);
  c.trace(v(0, 2, 3), v(0, 2, 0), audio);
  c.update(0.03, 0, audio);
  assert.ok(l.intensity > 14);
  c.update(0.5, 1, audio);
  assert.equal(l.intensity, 0);
  assert.equal(m.emissiveIntensity, 0);
  c.trace(v(0, 2, 3), v(0, 2, 0), audio);
  c.update(0.03, 1, audio);
  assert.equal(l.intensity, 0);
  c.reset();
  assert.equal(l.intensity, 14);
  assert.equal(c.darkCount, 0);
});

test("severing a feed trips only the linked lamp", () => {
  const c = createElectrical(new Scene()),
    audio = { electric() {} },
    a = new PointLight(0xffffff, 7),
    b = a.clone(),
    mat = new MeshStandardMaterial();
  c.lamp("a", a, null);
  c.lamp("b", b, null);
  c.addWire(
    [
      [-1, 2, 0],
      [0, 1.7, 0],
      [1, 2, 0],
    ],
    0.02,
    mat,
    true,
    ["a"],
  );
  c.trace(v(0, 1.7, 2), v(0, 1.7, -1), audio);
  for (let i = 0; i < 50; i++) c.update(0.02, i * 0.02, audio);
  assert.equal(a.intensity, 0);
  assert.equal(b.intensity, 7);
});

test("preparing break effects leaves the intact circuit and reuses the displayed segments", () => {
  const scene = new Scene(),
    circuit = createElectrical(scene);
  circuit.addWire(
    [
      [-1, 2, 0],
      [0, 1.7, 0],
      [1, 2, 0],
    ],
    0.02,
    new MeshStandardMaterial(),
    true,
  );
  const intact = [...scene.children];
  const release = circuit.previewBreaks(v(0, 1.2, 0));
  const prepared = scene.children.filter((node) => !intact.includes(node));
  assert.equal(prepared.length, 4);
  release();
  assert.deepEqual(scene.children, intact);
  assert.equal(circuit.cutCount, 0);
  for (let run = 0; run < 2; run++) {
    circuit.trace(v(0, 1.7, 2), v(0, 1.7, -1), null);
    assert.equal(circuit.cutCount, 1);
    assert.ok(prepared.every((node) => scene.children.includes(node)));
    circuit.reset();
    assert.deepEqual(scene.children, intact);
  }
});

test("远端线路立即断开，首次短路火花随对应的击发播放", () => {
  const circuit=createElectrical(new Scene()), sounds=[], contacts=[];
  circuit.addWire([[-1,2,0],[0,1.7,0],[1,2,0]],0.02,new MeshStandardMaterial(),true);
  circuit.trace(v(0,1.7,2),v(0,1.7,-1),{electric:p=>sounds.push(p.clone())},0,contacts);
  assert.equal(circuit.cutCount,1);
  assert.equal(sounds.length,0);
  assert.equal(contacts.length,1);
  contacts[0]();
  assert(sounds[0].distanceTo(v(0,1.7,0))<0.01);
});
