import test from "node:test";
import assert from "node:assert/strict";
import { createParticles } from "../src/particles.js";
import { PerspectiveCamera, Scene } from "three/webgpu";
import { prepareRoomGraphics } from "../src/room-graphics.js";

test("a lobby resize during preparation survives the last frame", async () => {
  const scene = new Scene();
  const fx = createParticles(scene, []);
  const camera = new PerspectiveCamera(),
    canvas = { style: { visibility: "visible" } };
  const originalPosition = camera.position.clone(),
    originalRotation = camera.quaternion.clone();
  let width = 1280,
    ratio = 1,
    released = false;
  const dimensions = ["innerWidth", "innerHeight"];
  const before = dimensions.map((k) =>
    Object.getOwnPropertyDescriptor(globalThis, k),
  );
  const none = () => {};
  try {
    Object.defineProperties(globalThis, {
      innerWidth: { get: () => width, configurable: true },
      innerHeight: { get: () => (width * 9) / 16, configurable: true },
    });
    const resize = () => {
      ratio = Math.min(1, 1920 / width);
    };
    const renderer = {
      getPixelRatio: () => ratio,
      setPixelRatio: (v) => {
        ratio = v;
      },
      compileAsync: async () => {
        const fragments = scene.children.find(o => o.isInstancedMesh);
        assert.equal(fragments?.count, 13);
        assert(fragments.visible);
        width = 3200;
        resize();
      },
    };
    const options = {
      scene,
      renderer,
      camera,
      canvas,
      resize,
      world: {
        ruin: {
          debris: none,
          eject: none,
          update: none,
          reset: none,
          electric: {
            previewBreaks: () => () => {
              released = true;
            },
          },
        },
        updateShadows: none,
      },
      avatar: { root: {}, update: none, reset: none },
      rig: { scene: {}, shoot: none, equip: none, reset: none },
      marks: { add: none, reset: none },
      fx,
      lens: { pipeline: { render: none } },
    };
    await prepareRoomGraphics(options);
    assert.equal(width * ratio, 1920);
    assert.ok(
      released &&
        originalPosition.equals(camera.position) &&
        originalRotation.equals(camera.quaternion),
    );
    assert.equal(canvas.style.visibility, "visible");
    const toggles = [];
    let compiles = 0;
    renderer.compileAsync = async () => {
      if (++compiles === 2) throw Error("relay program unavailable");
    };
    options.campaign = { previewCrew: none, previewRelay: on => toggles.push(on) };
    await assert.rejects(prepareRoomGraphics(options), /relay program unavailable/);
    assert.deepEqual(toggles,[true,false]);
    assert.equal(canvas.style.visibility,"visible");
    assert.ok(originalPosition.equals(camera.position) && originalRotation.equals(camera.quaternion));
  } finally {
    dimensions.forEach((k, i) => {
      if (before[i]) Object.defineProperty(globalThis, k, before[i]);
      else delete globalThis[k];
    });
  }
});
