import assert from "node:assert/strict";
import test from "node:test";
import { Box3, DirectionalLight, Scene, SpotLight, Vector3 } from "three/webgpu";
import { adaptBodycamGain, exposureTarget } from "../src/bodycam-exposure.js";
import { chestMount } from "../src/chest-mount.js";
import { bodycamVerticalFov, bodycamWarp } from "../src/lens.js";
import { cacheFixtureCone, focusQuartersShadows } from "../src/quarters-light.js";
import { VERTICAL_SLICE_BOUNDS } from "../src/solo-layout.js";
import { shoulderBeamLevel, shoulderReturnEnergy } from "../src/shoulder-beam.js";
import { bodycamBackend, bodycamBackendOptions, createFrameMetrics } from "../src/webgpu-bodycam.js";

test("optics hold the aim centre and bend off-axis lines without sampling outside the frame", () => {
  const wide = 16 / 9;
  assert.deepEqual(bodycamWarp({ x: 0, y: 0 }, wide), { x: .5, y: .5 });
  assert(bodycamWarp({ x: .38, y: .43 }, wide).x > bodycamWarp({ x: .38, y: 0 }, wide).x);
  assert(bodycamWarp({ x: .41, y: .25 }, wide, 1).x > bodycamWarp({ x: .41, y: .25 }, wide, -1).x);
  for (const aspect of [.8, 1, wide, 2.4]) {
    for (const x of [-.5, .5]) {
      for (const y of [-.5, .5]) {
        const uv = bodycamWarp({ x, y }, aspect, 1);
        assert(uv.x > 0 && uv.y > 0 && uv.x < 1 && uv.y < 1);
      }
    }
  }
  const horizontal = 2 * Math.atan(Math.tan(bodycamVerticalFov(false, wide) * Math.PI / 360) * wide);
  assert(Math.abs(horizontal * 180 / Math.PI - 114) < .001);
  assert(bodycamVerticalFov(true, wide) < bodycamVerticalFov(false, wide));
});

test("luminance metering protects a wall hotspot while a single glint barely changes gain", () => {
  const frame = new Uint8Array(16 * 12 * 4);
  for (let i = 0; i < frame.length; i += 4) frame[i] = 94;
  const dark = exposureTarget(frame);
  const glint = (6 * 16 + 8) * 4;
  frame[glint] = frame[glint + 1] = 255;
  assert(dark - exposureTarget(frame) < .11);
  for (let y = 4; y < 9; y++) {
    for (let x = 7; x < 12; x++) {
      const at = (y * 16 + x) * 4;
      frame[at] = 203;
      frame[at + 1] = 230;
    }
  }
  const lit = exposureTarget(frame);
  assert(dark > 1.3 && lit < .66 && dark - lit > .65);
  assert.equal(exposureTarget(new Uint8Array(4)), undefined);
  assert(adaptBodycamGain(dark, lit, .2) < dark - .5);
  assert(adaptBodycamGain(lit, dark, .2) < lit + .30);
  for (const hz of [30, 60, 144]) {
    let gain = dark;
    for (let i = 0; i < hz; i++) gain = adaptBodycamGain(gain, lit, 1 / hz);
    assert(Math.abs(gain - adaptBodycamGain(dark, lit, 1)) < 1e-10);
  }
});

test("chest mount carries a short footstep kick and dampens it while aiming", () => {
  const p = { x: 0, z: 0 }, idle = chestMount(), moving = chestMount();
  idle.reset(p, 0, 0);
  moving.reset(p, 0, 0);
  moving.step(1);
  const kick = idle.advance(p, 0, 0, 1 / 60, false).pitch - moving.advance(p, 0, 0, 1 / 60, false).pitch;
  assert(kick > .005 && kick < .012);
  for (let i = 0; i < 20; i++) {
    idle.advance(p, 0, 0, 1 / 60, false);
    moving.advance(p, 0, 0, 1 / 60, false);
  }
  assert(Math.abs(idle.advance(p, 0, 0, 0, false).pitch - moving.advance(p, 0, 0, 0, false).pitch) < .0001);
  idle.reset(p, 0, 0);
  moving.reset(p, 0, 0);
  moving.step(1);
  assert(idle.advance(p, 0, 0, 1 / 60, true).pitch - moving.advance(p, 0, 0, 1 / 60, true).pitch < kick / 2);
});

test("the beam has a smooth halo and wall return respects distance, material and incidence", () => {
  const beam = angle => shoulderBeamLevel(Math.cos(angle));
  assert.deepEqual([beam(0), beam(.42)], [1, 0]);
  assert(beam(.08) > 4 * beam(.27) && beam(.32) > 0 && beam(.32) < beam(.27));
  assert(shoulderReturnEnergy(.5, .65, 1) > 5 * shoulderReturnEnergy(2, .45, .8));
  assert.equal(shoulderReturnEnergy(.4, .75, 0), 0);
  assert.equal(shoulderReturnEnergy(Infinity, 1, 1), 0);
});

test("quarters shadows fit the near architecture and keep a higher-resolution practical map", () => {
  const scene = new Scene(), moon = new DirectionalLight(), pendant = new SpotLight();
  moon.position.set(-14, 7.7, 3.75);
  moon.target.position.set(0, 1.18, -.35);
  moon.castShadow = pendant.castShadow = true;
  pendant.position.set(0, 2.5, 0);
  cacheFixtureCone(pendant);
  pendant.userData.quartersReturn = true;
  scene.add(moon, moon.target, pendant, pendant.target);
  focusQuartersShadows(scene);
  assert(moon.shadow.camera.right - moon.shadow.camera.left < 19);
  assert(moon.shadow.camera.far - moon.shadow.camera.near < 19);
  assert(pendant.shadow.mapSize.x === 1024 && pendant.shadow.normalBias < .005);
});

test("renderer options and diagnostics reflect the actual backend including a Three fallback", () => {
  const query = raw => new URLSearchParams(raw);
  assert.deepEqual(bodycamBackendOptions(false, query(""), {}), { antialias: true, forceWebGL: false });
  assert.equal(bodycamBackendOptions(false, query(""), null).forceWebGL, true);
  assert.equal(bodycamBackendOptions(false, query("webgl=1"), {}).forceWebGL, true);
  assert.deepEqual(bodycamBackendOptions(true, query(""), {}), { antialias: false, forceWebGL: true });
  const canvas = { dataset: {}, width: 1280, height: 720 };
  const renderer = { backend: { isWebGLBackend: true }, domElement: canvas };
  assert.equal(bodycamBackend(renderer), "webgl2");
  const metrics = createFrameMetrics(renderer, true, () => ({ gain: 1.25 }));
  metrics.frame(0, 3, true);
  metrics.frame(17, 21, true);
  metrics.frame(30, 32, false);
  metrics.frame(110, 115, true);
  assert.deepEqual(canvas.bodycamDiagnostics(), {
    backend: "webgl2", canvas: [1280, 720],
    frameMs: { count: 1, p50: 17, p95: 17 },
    submitMs: { count: 3, p50: 4, p95: 5 }, gain: 1.25,
  });
  metrics.dispose();
  assert.equal(canvas.bodycamDiagnostics, undefined);
});

test("directional shadow corners can be mapped from the slice light frustum", () => {
  const scene = new Scene(), moon = new DirectionalLight();
  moon.castShadow = true;
  moon.position.set(-14, 7.7, 3.75);
  scene.add(moon, moon.target);
  const { minX, maxX, minZ, maxZ, rise } = VERTICAL_SLICE_BOUNDS;
  const bounds = new Box3(new Vector3(minX, -.2, minZ), new Vector3(maxX, 2 * rise, maxZ)).expandByScalar(.07);
  focusQuartersShadows(scene, bounds);
  for (const x of [bounds.min.x, bounds.max.x])
    for (const y of [bounds.min.y, bounds.max.y])
      for (const z of [bounds.min.z, bounds.max.z]) {
        const p = new Vector3(x, y, z).project(moon.shadow.camera);
        assert(Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && Math.abs(p.z) <= 1);
      }
});
