import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const [destination, build = ".", backend = "webgpu", variant, assetDirectory] = process.argv.slice(2);
const withFixtureGI = variant === "fixture-gi";
const withCyclesGI = variant === "cycles-gi";
const withGI = withFixtureGI || withCyclesGI;
const uncapped = process.env.LATCHLIGHT_UNCAPPED === "1";
assert(destination && ["webgpu", "webgl2"].includes(backend) && (!withCyclesGI || assetDirectory),
  "Usage: node checks/m1-rendering-capture.mjs OUTPUT [BUILD] [webgpu|webgl2] [fixture-gi|cycles-gi ASSET_DIR]");
const assets = new Map();
if (withCyclesGI) {
  for (const [name, contentType] of [
    ["night-quarters-arch.glb", "model/gltf-binary"], ["lightmap-poweroff.webp", "image/webp"],
    ["lightmap-poweron.webp", "image/webp"], ["lightmap-meta.json", "application/json"],
  ]) {
    assets.set(name, { body: await readFile(join(assetDirectory, name)), contentType });
  }
}
await mkdir(destination, { recursive: true });
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise(done => probe.close(done));
const url = "http://127.0.0.1:" + port;
const host = spawn(process.execPath, ["tools/serve.mjs"], {
  cwd: resolve(build), env: { ...process.env, LATCHLIGHT_PORT: String(port) },
});
const exited = once(host, "exit");

const corridor = [[1.14, -.27, 2.65], [.74, 1.15, -1.62], true];
const room = [[-1.12, 0, 1.77], [-3.45, 1.64, -.67], false];
const giName = withCyclesGI ? "cycles-gi" : "fixture-gi";
const views = withGI ? [
  [`01-${giName}-off`, ...corridor.slice(0, 2), false, true, 0],
  [`02-${giName}-midpoint`, ...corridor.slice(0, 2), false, true, .5],
  [`03-${giName}-on`, ...corridor.slice(0, 2), false, true, 1],
  ...(withCyclesGI ? [
    ["04-stairwell-window", [4.16, 2.51, -.94], [9, 4.09, -.94], false, true, 1],
    ["05-stairwell-window-shift", [4.16, 2.51, -.44], [9, 4.09, -.44], false, true, 1],
    ["06-side-room-window", [-3.68, 0, .25], [-10, 1.58, .25], false, true, 1],
    ["07-side-room-window-shift", [-3.68, 0, .75], [-10, 1.58, .75], false, true, 1],
    ["08-side-room-window-flashlight", [-3.68, 0, .25], [-10, 1.58, .25], true, true, 1],
  ] : []),
] : [
  ["01-corridor", ...corridor, true],
  ...(backend === "webgpu" ? [
    ["01b-corridor-ssr-off", ...corridor, false],
    ["01c-troffer-reflection", [.72, -.30, 2.95], [1.08, .10, -1.62], true],
  ] : []),
  ["02-close-wall", [.52, 0, 1.62], [-.04, 1.40, 1.48], true],
  ["03-east-window", [4.16, 2.51, -.94], [9, 4.09, -.94], false],
  ["04-east-window-shift", [4.16, 2.51, -.44], [9, 4.09, -.44], false],
  ["05-side-window", [-3.68, 0, .25], [-10, 1.58, .25], false],
  ["06-side-window-shift", [-3.68, 0, .75], [-10, 1.58, .75], false],
  ["07-lamp-off", ...room],
  ["08-bulkhead", [4.14, .76, 1.45], [5.39, 2.25, 1.12], false],
];
const errors = [];
let browser;
try {
  let reachable = false;
  for (let attempt = 0; attempt < 100 && host.exitCode === null; attempt++) {
    reachable = await fetch(url + "/health").then(response => response.ok).catch(() => false);
    if (reachable) break;
    await delay(100);
  }
  assert(reachable, "The lighting capture server did not start");
  browser = await chromium.launch({ channel: "chrome", headless: true,
    args: ["--headless=new", "--no-proxy-server", "--enable-unsafe-webgpu",
      ...(uncapped ? ["--disable-frame-rate-limit", "--disable-gpu-vsync"] : [])],
  });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" || /GPUValidationError|too many.*texture|render pipeline.*invalid/i.test(message.text()))
      errors.push(message.text());
  });
  await page.addInitScript(() => {
    window.lightingGpu = { validation: [], fragmentTextures: {}, adapter: null };
    if (typeof GPUDevice === "undefined") return;
    const pop = GPUDevice.prototype.popErrorScope;
    GPUDevice.prototype.popErrorScope = async function () {
      const error = await pop.call(this);
      if (error instanceof GPUValidationError) window.lightingGpu.validation.push(error.message);
      return error;
    };
    const shaderTextures = new WeakMap();
    const groupTextures = new WeakMap();
    const layoutTextures = new WeakMap();
    const createGroup = GPUDevice.prototype.createBindGroupLayout;
    const createLayout = GPUDevice.prototype.createPipelineLayout;
    GPUDevice.prototype.createBindGroupLayout = function (descriptor) {
      const group = createGroup.call(this, descriptor);
      groupTextures.set(group, [...descriptor.entries].filter(entry =>
        (entry.texture || entry.externalTexture) && (entry.visibility & GPUShaderStage.FRAGMENT)).length);
      return group;
    };
    GPUDevice.prototype.createPipelineLayout = function (descriptor) {
      const layout = createLayout.call(this, descriptor);
      layoutTextures.set(layout, [...descriptor.bindGroupLayouts]
        .reduce((count, group) => count + (groupTextures.get(group) ?? 0), 0));
      return layout;
    };
    const createShader = GPUDevice.prototype.createShaderModule;
    const requestDevice = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...args) {
      const device = await requestDevice.apply(this, args);
      window.lightingGpu.adapter = { vendor: this.info.vendor, architecture: this.info.architecture,
        maxSampledTexturesPerShaderStage: device.limits.maxSampledTexturesPerShaderStage };
      device.addEventListener("uncapturederror", event => window.lightingGpu.validation.push(event.error.message));
      return device;
    };
    GPUDevice.prototype.createShaderModule = function (descriptor) {
      const shader = createShader.call(this, descriptor);
      // Auto layouts derive stage bindings from shader declarations.
      const count = [...descriptor.code.matchAll(/\bvar\s+\w+\s*:\s*texture_(?!storage_)\w+/g)].length;
      shaderTextures.set(shader, count);
      return shader;
    };
    for (const method of ["createRenderPipeline", "createRenderPipelineAsync"]) {
      const create = GPUDevice.prototype[method];
      GPUDevice.prototype[method] = function (descriptor) {
        const count = layoutTextures.get(descriptor.layout)
          ?? shaderTextures.get(descriptor.fragment?.module);
        if (count !== undefined) {
          const name = descriptor.label || "(shader)";
          const counts = window.lightingGpu.fragmentTextures;
          counts[name] = Math.max(count, counts[name] ?? 0);
        }
        return create.call(this, descriptor);
      };
    }
  });
  if (withCyclesGI) {
    await page.route("**/assets/level/*", async route => {
      const filename = new URL(route.request().url()).pathname.split("/").at(-1);
      if (assets.has(filename)) await route.fulfill(assets.get(filename));
      else await route.continue();
    });
  }
  // Fixed viewing poses isolate the lighting comparison from combat and input timing.
  // The full night-quarters-session harness separately checks normal play and the climb.
  await page.route("**/src/game.js", async route => {
    const response = await route.fetch();
    const source = await response.text();
    const anchor = "    lamp.update(mode ===";
    const combat = "      combat.tick(dt,elapsed";
    const lens = "  const lens = createLens(renderer, scene, camera, rig, true);";
    assert(source.includes(anchor) && source.includes(combat) && source.includes(lens));
    const fixture = `
  const { createLevelGI } = await import('/src/level-gi.js');
  const fixtureMeshes = [];
  scene.traverse(mesh => {
    if (!mesh.isMesh || !mesh.geometry.hasAttribute('uv') || !mesh.material?.isMeshStandardMaterial) return;
    if (!['concrete', 'tile', 'linoleum'].includes(mesh.userData.surface) && !/BulkheadDiffuser/.test(mesh.name)) return;
    if (!mesh.geometry.hasAttribute('uv1')) mesh.geometry.setAttribute('uv1', mesh.geometry.attributes.uv.clone());
    fixtureMeshes.push(mesh);
  });
  const createTexture = enabled => {
    const rgba = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < 256; i++) {
      const slope = (i % 16) * (enabled ? 3 : 1);
      rgba.set(enabled ? [176 + slope, 150 + slope, 107 + slope, 255] : [31, 39, 55 + slope, 255], i * 4);
    }
    const texture = new T.DataTexture(rgba, 16, 16);
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
    texture.magFilter = texture.minFilter = T.LinearFilter;
    return texture;
  };
  const gi = createLevelGI({ powerOffUrl: 'off', powerOnUrl: 'on',
    loadTexture: url => createTexture(url === 'on'), loadMeta: () => ({ lightMapIntensity: 1.4 }) });
  const lens = createLens(renderer, scene, camera, rig, true, {
    levelGI: gi, architecture: { traverse: visit => fixtureMeshes.forEach(visit) },
  });
  window.fixtureGI = gi;
`;
    const cycles = `
  const { createLevelGI } = await import('/src/level-gi.js');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const arch = (await new GLTFLoader().loadAsync('assets/level/night-quarters-arch.glb')).scene;
  for (const object of scene.children) {
    if ((object.isMesh || object.isGroup) && object.name !== 'Fire door hinge') object.visible = false;
  }
  arch.traverse(mesh => {
    if (!mesh.isMesh || !mesh.geometry.hasAttribute('uv1')) return;
    mesh.receiveShadow = true;
    mesh.castShadow = !/^WetPuddle/.test(mesh.name);
    mesh.layers.enable(1);
  });
  scene.add(arch);
  const gi = createLevelGI();
  const loadedGI = await gi.ready;
  if (!loadedGI.dualState) throw new Error('The Cycles lightmaps did not both load');
  const lens = createLens(renderer, scene, camera, rig, true, {
    levelGI: gi, architecture: arch,
    windowApertures: [
      { x: -5.2, z: .25, outward: -1 }, { x: 5.5, z: -.85, outward: 1 },
    ],
  });
  window.fixtureGI = gi;
  window.cyclesStats = {
    resolution: loadedGI.metadata.resolution, irradianceScale: loadedGI.metadata.irradianceScale,
    bakeSamples: loadedGI.metadata.bakeSamples,
  };
`;
    const setup = withFixtureGI ? fixture : withCyclesGI ? cycles : lens;
    const injected = `    if (window.lightingPose) {
      const [eye, target, enabled, reflect] = window.lightingPose;
      camera.position.fromArray(eye);
      camera.position.y += 1.58;
      camera.lookAt(...target);
      camera.updateMatrixWorld();
      lampPose = { position: camera.position, yaw: camera.rotation.y, pitch: camera.rotation.x - .016 };
      lampOn = enabled;
      window.m1Lens.setWetFloorReflections(reflect !== false);
      if (window.fixturePowerTarget !== undefined) window.fixtureGI.setPowerState(window.fixturePowerTarget, dt);
      if (window.m1FrameTimes) window.m1FrameTimes.push(performance.now());
    }
`;
    const body = source.replace(lens, setup + `
  window.m1Lens = lens;
  window.m1AwaitGpu = () => renderer.backend.device?.queue.onSubmittedWorkDone() ?? renderer.getContext().finish();`)
      .replace("if(mode===\"play\") resolution.sample(delta);", uncapped ? "" : "if(mode===\"play\") resolution.sample(delta);")
      .replace(anchor, injected + anchor).replace(combat, "      if (!window.lightingPose) " + combat.trimStart());
    await route.fulfill({ response, body });
  });
  const query = new URLSearchParams({ solo: 1, lang: "en", quality: 0, renderStats: 1 });
  if (backend === "webgl2") query.set("webgl", "1");
  const bootStarted = performance.now();
  await page.goto(url + "/?" + query);
  await page.waitForFunction(() => ["ready", "error"].includes(document.body.dataset.mode), {}, { timeout: 90_000 });
  assert.equal(await page.locator("body").getAttribute("data-mode"), "ready", errors.join("\n"));
  const bootMs = performance.now() - bootStarted;
  const warmShaders = await page.evaluate(() => Object.keys(window.lightingGpu.fragmentTextures));
  await page.evaluate(pose => { window.lightingPose = pose; }, views[0].slice(1));
  await page.locator("#start").click();
  const canvas = page.locator("canvas[data-backend]");
  assert.equal(await canvas.getAttribute("data-backend"), backend);
  const results = {};
  for (const [name, eye, target, enabled, reflect, power] of views) {
    await page.evaluate(({ pose, power }) => {
      window.lightingPose = pose;
      if (power === .5) window.fixtureGI.setPowerState(1, Math.log(2) / 5.4);
      else if (power !== undefined) window.fixtureGI.setPowerState(power);
    }, { pose: [eye, target, enabled, reflect], power });
    await delay(1000);
    await page.evaluate(async () => {
      await window.m1AwaitGpu();
      window.m1FrameTimes = [];
    });
    await delay(1700);
    const frameRates = await page.evaluate(async () => {
      const frames = window.m1FrameTimes;
      window.m1FrameTimes = null;
      await window.m1AwaitGpu();
      return {
        fps: (frames.length - 1) * 1000 / (frames.at(-1) - frames[0]),
        completedFps: frames.length * 1000 / (performance.now() - frames[0]),
      };
    });
    const image = await page.screenshot({ path: join(destination, name + ".png"), timeout: 15_000 });
    const stats = await page.evaluate(async png => {
      const contents = Uint8Array.from(atob(png), char => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([contents], { type: "image/png" }));
      const width = 160, height = 100;
      const context = new OffscreenCanvas(width, height).getContext("2d");
      context.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();
      const pixels = context.getImageData(0, 10, width, 80).data;
      let total = 0, clipped = 0, black = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const luma = .2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2];
        total += luma / 255;
        if (luma > 248) clipped++;
        if (pixels[i] === 0 && pixels[i + 1] === 0 && pixels[i + 2] === 0) black++;
      }
      return { meanLuma: total / (pixels.length / 4), whiteFraction: clipped / (pixels.length / 4), black };
    }, image.toString("base64"));
    assert(stats.meanLuma > .025, name + " captured a black frame");
    assert(stats.whiteFraction < .10, name + " is washed out");
    results[name] = { ...await canvas.evaluate(element => element.bodycamDiagnostics()), ...stats, ...frameRates };
  }
  const transition = withGI ? await page.evaluate(async () => {
    window.fixtureGI.setPowerState(0);
    window.fixturePowerTarget = 1;
    const samples = [];
    while (samples.length < 5) {
      await new Promise(resolve => setTimeout(resolve, 90));
      samples.push(window.fixtureGI.powerBlend);
    }
    delete window.fixturePowerTarget;
    return samples;
  }) : null;
  const gpu = await page.evaluate(() => window.lightingGpu);
  const cycles = withCyclesGI ? await page.evaluate(() => window.cyclesStats) : null;
  const artifactHashes = Object.fromEntries([...assets].map(([name, { body }]) =>
    [name, createHash("sha256").update(body).digest("hex")]));
  const maxFragmentTextures = Math.max(0, ...Object.values(gpu.fragmentTextures));
  await writeFile(join(destination, "diagnostics.json"), JSON.stringify({ backend, bootMs, uncapped, variant: variant ?? null,
    maxFragmentTextures, warmShaders, gpu, errors, transition, cycles, artifactHashes, results }, null, 2));
  for (const result of Object.values(results)) {
    assert.deepEqual(result.canvas, [1920, 1080]);
    assert.equal(result.contactMode, backend === "webgpu" ? "gtao" : "shadow-maps");
    assert.equal(result.wetFloorMode, backend === "webgpu" ? "ssr" : "environment");
    if (uncapped) assert(result.worldScale === 1 && result.completedFps >= 60, "Below 60 completed FPS at native 1080p");
  }
  if (withGI) {
    const values = Object.values(results).slice(0, 3);
    assert.deepEqual(values.map(result => Math.round(result.powerBlend * 10) / 10), [0, .5, 1]);
    assert(values[0].meanLuma < values[1].meanLuma && values[1].meanLuma < values[2].meanLuma,
      "Rendered lightmap luma must increase at each breaker state");
    assert(transition.every((value, index) => index === 0 || value > transition[index - 1]));
  }
  if (backend === "webgpu") {
    const shaders = Object.entries(gpu.fragmentTextures);
    assert(shaders.some(([name, count]) => name.includes("SSRNode.SSR") && count >= 3));
    assert(warmShaders.some(name => name.includes("SSRNode.SSR")), "SSR must warm before play");
    assert(warmShaders.some(name => name.includes("GTAO")), "GTAO must warm before play");
    assert.equal(warmShaders.filter(name => name.includes("Bloom_separable")).length, 5);
  }
  assert(maxFragmentTextures <= 16, "Fragment sampler budget exceeded");
  assert.deepEqual(gpu.validation, []);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  if (host.exitCode === null) host.kill();
  await exited;
}
