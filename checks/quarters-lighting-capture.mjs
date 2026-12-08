import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const [destination, build = ".", backend = "webgpu"] = process.argv.slice(2);
assert(destination && ["webgpu", "webgl2"].includes(backend),
  "Usage: node checks/quarters-lighting-capture.mjs OUTPUT [BUILD] [webgpu|webgl2]");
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

const views = [
  ["01-corridor", [1.00, 0, 2.65], [.76, 1.44, -1.62], true],
  ["02-close-wall", [.52, 0, 1.62], [-.04, 1.40, 1.48], true],
  ["03-stairwell", [4.08, .72, 1.53], [4.28, 3.3, -2.55], true],
  ["04-side-room", [-1.12, 0, 1.77], [-3.45, 1.64, -.67], true],
  ["05-lamp-off", [-1.12, 0, 1.77], [-3.45, 1.64, -.67], false],
  ["06-bulkhead", [4.14, .76, 1.45], [5.39, 2.25, 1.12], false],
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
  browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--headless=new", "--no-proxy-server"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" || /GPUValidationError|too many.*texture|render pipeline.*invalid/i.test(message.text()))
      errors.push(message.text());
  });
  await page.addInitScript(() => {
    window.lightingGpu = { validation: [], fragmentTextures: {} };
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
  // Fixed viewing poses isolate the lighting comparison from combat and input timing.
  // The full night-quarters-session harness separately checks normal play and the climb.
  await page.route("**/src/game.js", async route => {
    const response = await route.fetch();
    const source = await response.text();
    const anchor = "    lamp.update(mode ===";
    const combat = "      combat.tick(dt,elapsed";
    assert(source.includes(anchor) && source.includes(combat));
    const injected = `    if (window.lightingPose) {
      const [eye, target, enabled] = window.lightingPose;
      camera.position.fromArray(eye);
      camera.position.y += 1.58;
      camera.lookAt(...target);
      camera.updateMatrixWorld();
      lampOn = enabled;
    }
`;
    const body = source.replace(anchor, injected + anchor).replace(combat, "      if (!window.lightingPose) " + combat.trimStart());
    await route.fulfill({ response, body });
  });
  const query = new URLSearchParams({ solo: 1, lang: "en", quality: 0, renderStats: 1 });
  if (backend === "webgl2") query.set("webgl", "1");
  await page.goto(url + "/?" + query);
  await page.waitForFunction(() => ["ready", "error"].includes(document.body.dataset.mode), {}, { timeout: 90_000 });
  assert.equal(await page.locator("body").getAttribute("data-mode"), "ready", errors.join("\n"));
  await page.evaluate(pose => { window.lightingPose = pose; }, views[0].slice(1));
  await page.locator("#start").click();
  const canvas = page.locator("canvas[data-backend]");
  assert.equal(await canvas.getAttribute("data-backend"), backend);
  const results = {};
  for (const [name, eye, target, enabled] of views) {
    await page.evaluate(pose => { window.lightingPose = pose; }, [eye, target, enabled]);
    await delay(2600);
    const image = await page.screenshot({ path: join(destination, name + ".png"), timeout: 15_000 });
    const stats = await page.evaluate(async png => {
      const contents = Uint8Array.from(atob(png), char => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([contents], { type: "image/png" }));
      const width = 160, height = 100;
      const context = new OffscreenCanvas(width, height).getContext("2d");
      context.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();
      const pixels = context.getImageData(0, 10, width, 80).data;
      let total = 0, clipped = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const luma = .2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2];
        total += luma / 255;
        if (luma > 248) clipped++;
      }
      return { meanLuma: total / (pixels.length / 4), whiteFraction: clipped / (pixels.length / 4) };
    }, image.toString("base64"));
    assert(stats.meanLuma > .025, name + " captured a black frame");
    assert(stats.whiteFraction < .10, name + " is washed out");
    results[name] = { ...await canvas.evaluate(element => element.bodycamDiagnostics()), ...stats };
  }
  const gpu = await page.evaluate(() => window.lightingGpu);
  const maxFragmentTextures = Math.max(0, ...Object.values(gpu.fragmentTextures));
  await writeFile(join(destination, "diagnostics.json"), JSON.stringify({ backend, maxFragmentTextures, gpu, errors, results }, null, 2));
  if (backend === "webgpu") assert(maxFragmentTextures > 0, "WGSL texture probe did not capture any shaders");
  if (results["01-corridor"].contactMode) {
    assert.equal(results["01-corridor"].contactMode, backend === "webgpu" ? "gtao" : "shadow-maps");
    assert(results["05-lamp-off"].iso > results["02-close-wall"].iso);
    if (backend === "webgpu") {
      const shaders = Object.keys(gpu.fragmentTextures);
      assert(shaders.some(name => name.includes("GTAO")));
      assert.equal(shaders.filter(name => name.includes("Bloom_separable")).length, 5);
    }
  }
  assert(maxFragmentTextures <= 16, "Fragment sampler budget exceeded");
  assert.deepEqual(gpu.validation, []);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  if (host.exitCode === null) host.kill();
  await exited;
}
