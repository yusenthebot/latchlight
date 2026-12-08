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

const quick = process.env.LATCHLIGHT_CAPTURE_QUICK === "1";
const corridor = [[1.19, 1.67, 4.53], [.38, 1.37, -1.56]];
const sideRoom = [[-1.16, 1.64, 1.04], [-3.05, 1.06, -1.23]];
const troffer = [[.72, 2.09, 3.36], [.66, .74, -.25]];
const stairsA = [[3.33, 3.40, -.74], [6.2, 3.85, -1.35]];
const stairsB = [[3.33, 3.40, -.24], [6.2, 3.85, -.85]];
const views = [
  ["02-corridor-poweroff-gi", ...corridor, false, true, 0],
  ["02b-corridor-midpoint", ...corridor, false, true, .5],
  ["03-corridor-poweron-gi", ...corridor, false, true, 1],
  ...(backend === "webgpu" && !withFixtureGI ? [
    ["03b-corridor-poweron-ssr-off", ...corridor, false, false, 1],
    ["03c-corridor-troffer-ssr", ...troffer, false, true, 1],
    ["03d-corridor-troffer-ssr-off", ...troffer, false, false, 1],
  ] : []),
  ["04-sideroom-breaker-crt-rain", ...sideRoom, false, true, 1],
  ["05-stairwell-rain-parallax-a", ...stairsA, false, true, 1],
  ["06-stairwell-rain-parallax-b", ...stairsB, false, true, 1],
  ["07-upstairs-vintage-radio", [-3.99, 4.04, 4.83], [-4.68, 3.96, 4.61], false, true, 1],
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
  page.on("response", response => {
    if (response.status() >= 400 || response.url().endsWith("/assets/courtyard.jpg"))
      errors.push(response.status() + " " + response.url());
  });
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
  if (withFixtureGI) {
    await page.route("**/assets/level/night-quarters-arch.glb", route => route.fulfill({ status: 204 }));
  } else if (withCyclesGI) {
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
    const lens = "  const lens = createLens(renderer, scene, camera, rig, true, {";
    const afterLens = "  resolution=quartersResolution";
    assert(source.includes(anchor) && source.includes(combat) && source.includes(lens));
    const fixture = `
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
  await gi.apply({ traverse: visit => fixtureMeshes.forEach(visit) });
  window.fixtureGI = gi;
`;
    const injected = `    if (window.lightingPose) {
      const [eye, target, enabled, reflect, showRig] = window.lightingPose;
      camera.position.fromArray(eye);
      camera.lookAt(...target);
      camera.updateMatrixWorld();
      rig.scene.visible = showRig;
      lampPose = { position: camera.position, yaw: camera.rotation.y, pitch: camera.rotation.x - .016 };
      lampOn = enabled;
      window.m1Lens.setWetFloorReflections(reflect !== false);
      if (window.fixturePowerOverride !== undefined) window.fixtureGI.setPowerState(window.fixturePowerOverride);
      if (window.m1FrameTimes) window.m1FrameTimes.push(performance.now());
    }
`;
    const body = source.replace(lens, (withFixtureGI ? fixture : "") + lens)
      .replace("    levelGI,", "    levelGI: window.fixtureGI ?? levelGI,")
      .replace("    readPowerState: () => Number(world.powerOn),",
        "    readPowerState: () => window.fixturePowerOverride ?? Number(world.powerOn),")
      .replace(afterLens, `
  window.m1Lens = lens;
  window.fixtureGI ??= levelGI;
  window.m1AwaitGpu = () => renderer.backend.device?.queue.onSubmittedWorkDone() ?? renderer.getContext().finish();
  window.m1Power = (target, immediate = true) => world.setPowerState(target, immediate);
  window.m1World = world;
` + afterLens)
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
  await page.evaluate(pose => { window.lightingPose = [...pose, false]; }, views[0].slice(1, 5));
  await page.keyboard.press("Enter");
  const canvas = page.locator("canvas[data-backend]");
  assert.equal(await canvas.getAttribute("data-backend"), backend);
  const results = {};
  for (const [name, eye, target, enabled, reflect, power] of views) {
    await page.evaluate(({ pose, power }) => {
      window.lightingPose = pose;
      window.m1Power(power > 0);
      window.fixturePowerOverride = power === .5 ? .5 : undefined;
      window.fixtureGI.setPowerState(power);
    }, { pose: [eye, target, enabled, reflect, /stairwell/.test(name)], power });
    await delay(quick ? 550 : 1200);
    await page.evaluate(async () => {
      await window.m1AwaitGpu();
      window.m1FrameTimes = [];
    });
    await delay(quick ? 200 : 1700);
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
    const monitorFrames = await page.evaluate(() => window.m1World.monitorFrames);
    results[name] = { ...await canvas.evaluate(element => element.bodycamDiagnostics()), ...stats, ...frameRates, monitorFrames };
  }
  const transition = await page.evaluate(async () => {
    window.m1Power(false);
    window.m1Power(true, false);
    const samples = [];
    while (samples.length < 5) {
      await new Promise(resolve => setTimeout(resolve, 90));
      samples.push(window.fixtureGI.powerBlend);
    }
    return samples;
  });
  const gpu = await page.evaluate(() => window.lightingGpu);
  const cycles = withFixtureGI ? null : await page.evaluate(async () => {
    const { available, dualState, metadata } = await window.fixtureGI.ready;
    const { archRoot, windowApertures, wetPuddles, monitorFrames, crtScreen } = window.m1World;
    const { resolution, irradianceScale, flipY, uvChannel, colorSpace } = metadata;
    return { available, dualState, resolution, irradianceScale, flipY, uvChannel, colorSpace,
      arch: !!archRoot, windowApertures, crtFlipY: crtScreen.material.map.flipY, monitorFrames,
      puddles: wetPuddles.map(mesh => ({ name: mesh.name, transparent: mesh.material.transparent,
        roughness: mesh.material.roughness, uv1: mesh.geometry.hasAttribute("uv1") })),
    };
  });
  const artifactHashes = Object.fromEntries([...assets].map(([name, { body }]) =>
    [name, createHash("sha256").update(body).digest("hex")]));
  const maxFragmentTextures = Math.max(0, ...Object.values(gpu.fragmentTextures));
  await writeFile(join(destination, "diagnostics.json"), JSON.stringify({ backend, bootMs, uncapped, variant: variant ?? null,
    maxFragmentTextures, warmShaders, gpu, errors, transition, cycles, artifactHashes, results }, null, 2));
  for (const result of Object.values(results)) {
    assert.deepEqual(result.canvas, [1920, 1080]);
    assert.equal(result.contactMode, backend === "webgpu" ? "gtao" : "shadow-maps");
    assert.equal(result.wetFloorMode, backend === "webgpu" ? "planar" : "environment");
    if (uncapped && !quick) assert(result.worldScale === 1 && result.completedFps >= 60, "Below 60 completed FPS at native 1080p");
  }
  if (!quick) {
    const values = Object.values(results).slice(0, 3);
    assert.deepEqual(values.map(result => Math.round(result.powerBlend * 10) / 10), [0, .5, 1]);
    assert(values[0].meanLuma < values[1].meanLuma && values[1].meanLuma < values[2].meanLuma,
      "Rendered lightmap luma must increase at each breaker state");
    assert(transition.every((value, index) => index === 0 || value > transition[index - 1]));
    assert(transition.at(-1) > .8, "Live breaker did not bring the baked lightmaps near full power");
  }
  if (cycles) {
    assert(cycles.arch && cycles.dualState && cycles.available);
    assert.deepEqual(cycles.resolution, [2048, 2048]);
    assert.equal(cycles.flipY, false);
    assert.equal(cycles.uvChannel, 1);
    assert.equal(cycles.colorSpace, "sRGB");
    assert.equal(cycles.irradianceScale, 2);
    assert.equal(cycles.crtFlipY, false);
    assert.equal(cycles.windowApertures.length, 3);
    assert.equal(cycles.puddles.length, 3);
    assert(cycles.puddles.every(puddle => !puddle.transparent && puddle.uv1 && puddle.roughness <= .05));
    assert(results["04-sideroom-breaker-crt-rain"].monitorFrames >= 2);
  }
  if (backend === "webgpu") {
    const shaders = Object.entries(gpu.fragmentTextures);
    assert(shaders.some(([name, count]) => name.includes("planar wet reflection") && count >= 3));
    assert(warmShaders.some(name => name.includes("planar wet reflection")), "Planar puddles must warm before play");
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
