import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const [destination, backend, assetDirectory] = process.argv.slice(2);
assert(destination && ["webgpu", "webgl2"].includes(backend),
  "Usage: node checks/m2-character-capture.mjs OUTPUT webgpu|webgl2 [HERO_ASSET_DIRECTORY]");
await mkdir(destination, { recursive: true });

const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const { port } = probe.address();
await new Promise(resolve => probe.close(resolve));
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["tools/serve.mjs"], {
  env: { ...process.env, LATCHLIGHT_PORT: String(port) }, stdio: "ignore",
});
const closed = once(server, "exit");
const errors = [], warnings = [], results = {};
let gpu, playback;
let browser;

try {
  for (let attempt = 0; ; attempt++) {
    if (await fetch(url + "/health").then(response => response.ok).catch(() => false)) break;
    assert(attempt < 100 && server.exitCode === null, "Local game server failed to boot");
    await delay(80);
  }
  browser = await chromium.launch({ channel: "chrome", headless: true,
    args: ["--headless=new", "--no-proxy-server", "--enable-unsafe-webgpu"] });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on("console", message => {
    const info = message.text();
    if (message.type() === "error" || /GPUValidationError|pipeline.*invalid|shader.*error/i.test(info))
      errors.push(info);
    else if (message.type() === "warning") warnings.push(info);
  });
  page.on("pageerror", error => errors.push(error.message));
  page.on("requestfailed", request => errors.push(request.failure().errorText + " " + request.url()));
  page.on("response", response => {
    if (response.status() >= 400) errors.push(response.status() + " " + response.url());
  });
  await page.addInitScript(() => {
    window.m2Gpu = { errors: [], textures: {} };
    if (typeof GPUDevice === "undefined") return;
    const groups = new WeakMap(), layouts = new WeakMap();
    const createGroup = GPUDevice.prototype.createBindGroupLayout;
    GPUDevice.prototype.createBindGroupLayout = function (descriptor) {
      const group = createGroup.call(this, descriptor);
      groups.set(group, [...descriptor.entries].filter(entry =>
        (entry.texture || entry.externalTexture) && (entry.visibility & GPUShaderStage.FRAGMENT)).length);
      return group;
    };
    const createLayout = GPUDevice.prototype.createPipelineLayout;
    GPUDevice.prototype.createPipelineLayout = function (descriptor) {
      const layout = createLayout.call(this, descriptor);
      layouts.set(layout, [...descriptor.bindGroupLayouts].reduce((sum, group) => sum + (groups.get(group) ?? 0), 0));
      return layout;
    };
    for (const method of ["createRenderPipeline", "createRenderPipelineAsync"]) {
      const createPipeline = GPUDevice.prototype[method];
      GPUDevice.prototype[method] = function (descriptor) {
        const name = descriptor.label || "(pipeline)";
        const textures = window.m2Gpu.textures;
        textures[name] = Math.max(textures[name] ?? 0, layouts.get(descriptor.layout) ?? 0);
        return createPipeline.call(this, descriptor);
      };
    }
    const pop = GPUDevice.prototype.popErrorScope;
    GPUDevice.prototype.popErrorScope = async function () {
      const error = await pop.call(this);
      if (error instanceof GPUValidationError) window.m2Gpu.errors.push(error.message);
      return error;
    };
    const request = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...args) {
      const device = await request.apply(this, args);
      device.addEventListener("uncapturederror", event => window.m2Gpu.errors.push(event.error.message));
      return device;
    };
    HTMLCanvasElement.prototype.requestPointerLock = () => Promise.resolve();
  });

  if (assetDirectory) {
    await page.route(/\/assets\/infected\/hero_(downstairs|upstairs)\.glb$/, async route => {
      const filename = new URL(route.request().url()).pathname.split("/").at(-1);
      await route.fulfill({ body: await readFile(join(assetDirectory, filename)), contentType: "model/gltf-binary" });
    });
  }
  await page.route("**/src/game.js", async route => {
    const response = await route.fetch();
    const source = await response.text();
    const camera = "    lamp.update(mode ===";
    const combat = "      combat.tick(dt,elapsed";
    const start = "  resolution=quartersResolution";
    assert(source.includes(camera) && source.includes(combat) && source.includes(start));
    // Only the harness controls staging and framing. Rendering, hit tracing,
    // encounter actions, room shaders, and discharge all use the running game.
    const hooks = `
  window.m2 = {
    combat, world, lens,
    awaitGpu: () => renderer.backend.device?.queue.onSubmittedWorkDone() ?? renderer.getContext().finish(),
    stage(name) {
      combat.reset();
      world.setPowerState(true, true);
      const stair = name === "stairs";
      const actor = combat.units[Number(stair)];
      const other = combat.units[Number(!stair)];
      other.root.visible = false;
      actor.root.visible = true;
      const z = stair ? -.90 : 2.10;
      const x = stair ? 4.20 : name === "face" ? .98 : 1.31;
      actor.root.position.set(x, stair ? 2.08 : 0, z);
      actor.root.rotation.y = stair || name === "face" ? Math.PI : Math.PI * .5;
      for (let i = 0; i < 12; i++) actor.update(1 / 60, { state: "idle_sway" });
      const surface = actor.volumes.find(volume => volume.region === 'Head');
      const hit = surface.a.clone().lerp(surface.b, .34);
      const head = actor.head.getWorldPosition(new T.Vector3());
      const eye = name === "face" ? hit.clone().add(new T.Vector3(.075, .013, -.796)) :
        stair ? new T.Vector3(4.18, 3.58, -1.94) : new T.Vector3(.73, 1.17, 3.06);
      const target = name === "face" ? hit.clone().add(new T.Vector3(0, -.045, 0)) :
        new T.Vector3(x + (stair ? 0 : .11), stair ? 2.23 : .55, z + (stair ? .55 : 0));
      const floor = new T.Vector3(eye.x, stair ? 2.7 : 0, eye.z);
      this.view = { eye, target, floor, actor, other, head, name };
      if (name !== "face") {
        const direction = new T.Vector3(stair ? -.05 : .83, stair ? -.15 : -.14, stair ? 1 : -.56).normalize();
        const origin = hit.clone().addScaledVector(direction, stair ? -.58 : -.65);
        combat.launch(origin, direction);
        // Resolve the shot while the camera and actor are in their exact staged pose.
        combat.tick(1/60, 0, eye, 0, null, null, floor, eye);
      }
      return { distance: eye.distanceTo(hit), actor: actor.id,
        morphs: actor.meshes.flatMap(mesh => Object.keys(mesh.morphTargetDictionary ?? {})),
        materials: Object.fromEntries(actor.meshes.filter(mesh => /_(Skin|Hair|Eyes)$/.test(mesh.material.name))
          .map(mesh => [mesh.material.name.split("_").at(-1), {
            physical: !!mesh.material.isMeshPhysicalNodeMaterial, alphaHash: mesh.material.alphaHash,
            roughnessMapped: !!mesh.material.roughnessMap, clearcoat: mesh.material.clearcoat,
          }])) };
    },
  };
`;
    const pose = `
    if (window.m2?.view) {
      const { eye, target } = window.m2.view;
      camera.position.copy(eye);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      const isFace = window.m2.view.name === "face";
      lampPose = { position: camera.position, yaw: camera.rotation.y, pitch: camera.rotation.x + (isFace ? .08 : -.016) };
      lampOn = true;
      rig.scene.visible = false;
      if (window.m2.frameTimes) window.m2.frameTimes.push(performance.now());
    }
`;
    const stagedTick = `
      if (window.m2?.view) {
        const { name, floor, eye } = window.m2.view;
        if (name !== "face" && !window.m2.view.actor.landed)
          combat.tick(1 / 60, elapsed, eye, 0, null, null, floor, eye);
      } else `;
    await route.fulfill({ response, body: source.replace(start, hooks + start)
      .replace(camera, pose + camera).replace(combat, stagedTick + combat.trimStart()) });
  });

  await page.goto(url + "/?solo=1&lang=en&quality=0&renderStats=1" + (backend === "webgl2" ? "&webgl=1" : ""));
  await page.waitForFunction(() => ["ready", "error"].includes(document.body.dataset.mode), {}, { timeout: 90000 });
  assert.equal(await page.locator("body").getAttribute("data-mode"), "ready", errors.join("\n"));
  await page.keyboard.press("Enter");
  const canvas = page.locator("canvas[data-backend]");
  assert.equal(await canvas.getAttribute("data-backend"), backend);
  for (const name of ["face", "corridor", "stairs"]) {
    const stage = await page.evaluate(name => window.m2.stage(name), name);
    if (name !== "face") {
      const status = await page.evaluate(() => window.m2.combat.debugState());
      assert(status.find(actor => actor.id === stage.actor)?.ragdoll, JSON.stringify(status));
      await page.waitForFunction(() => window.m2.view.actor.landed, {}, { timeout: 18000 }).catch(async error => {
        const snapshot = await page.evaluate(() => window.m2.combat.debugState());
        throw new Error(JSON.stringify(snapshot), { cause: error });
      });
      await page.evaluate(() => {
        const { actor, target } = window.m2.view;
        const joint = actor.ragdoll.parts.get("Hips").body.translation();
        target.copy(actor.head.getWorldPosition(target)).lerp(joint, .60);
      });
    }
    await delay(650);
    await page.evaluate(async () => { await window.m2.awaitGpu(); window.m2.frameTimes = []; });
    await delay(1650);
    const data = await page.evaluate(async () => {
      const frames = window.m2.frameTimes;
      window.m2.frameTimes = null;
      await window.m2.awaitGpu();
      const intervals = frames.slice(1).map((time, i) => time - frames[i]);
      const sorted = intervals.slice().sort((a, b) => a - b);
      const { actor } = window.m2.view;
      const point = actor.root.position.clone();
      const pose = actor.ragdoll && Object.fromEntries([...actor.ragdoll.parts].map(([name, part]) =>
        [name, part.bone.getWorldPosition(point).toArray()]));
      let meshContact = null;
      if (actor.ragdoll) {
        const { houseActorGround } = await import("/src/solo-actor-ground.js");
        const { STAIRS, WALLS } = await import("/src/solo-layout.js");
        const wall = WALLS.find(box => box.id === "return-wall");
        const outside = WALLS.find(box => box.id === "facade-east");
        const spine = WALLS.find(box => box.id === "stair-spine");
        let floorDepth = 0, wallDepth = 0;
        for (const mesh of actor.meshes) {
          for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
            mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
            if (window.m2.view.name === "stairs") {
              wallDepth = Math.max(wallDepth, point.x - (outside.x - outside.w / 2),
                spine.x + spine.w / 2 - point.x);
              if (point.x < STAIRS.minX || point.x > STAIRS.maxX) continue;
            } else wallDepth = Math.max(wallDepth, point.x - (wall.x - wall.w / 2));
            floorDepth = Math.max(floorDepth,
              houseActorGround.surfaceAt(point.x, point.z, actor.root.position.y) - point.y);
          }
        }
        meshContact = { floorDepth, wallDepth, settleSeconds: actor.ragdoll.age };
      }
      return { frames: frames.length, p95FrameMs: sorted[Math.floor(sorted.length * .95)], pose, meshContact,
        fps: (frames.length - 1) * 1000 / (frames.at(-1) - frames[0]),
        diagnostics: document.querySelector("canvas[data-backend]").bodycamDiagnostics(),
        actor: window.m2.combat.debugState().find(actor => actor.id === window.m2.view.actor.id) };
    });
    results[name] = { ...stage, ...data };
    await page.screenshot({ path: join(destination, backend + "-" + name + ".png"), timeout: 15000 });
  }
  gpu = await page.evaluate(() => window.m2Gpu);
  playback = await page.evaluate(() => {
    const { combat } = window.m2;
    combat.reset();
    return combat.debugState();
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(gpu.errors, []);
  const maximum = Math.max(...Object.values(gpu.textures), 0);
  if (backend === "webgpu") assert(maximum > 0 && maximum <= 16, "WebGPU fragment textures: " + maximum);
  for (const [name, result] of Object.entries(results)) {
    assert.deepEqual(result.diagnostics.canvas, [1920, 1080]);
    assert.equal(result.diagnostics.worldScale, 1);
    if (name === "face") {
      assert(Math.abs(result.distance - .8) < .025);
      const { Skin, Hair, Eyes } = result.materials;
      assert(Skin.physical && Skin.clearcoat === .28 && Eyes.physical && Eyes.clearcoat === 1);
      assert(Hair.physical && Hair.alphaHash);
      continue;
    }
    assert(result.actor.ragdoll.settled);
    assert(result.actor.ragdoll.maxPenetration < .02, JSON.stringify(result.actor.ragdoll));
    assert(result.meshContact.floorDepth < .02 && result.meshContact.wallDepth < .02,
      JSON.stringify(result.meshContact));
    assert(Object.values(result.pose).flat().every(Number.isFinite), "Invalid writeback to the live skeleton");
  }
  assert(playback.every(actor => actor.hp === 1 && actor.ragdoll === null));
} finally {
  if (browser) await browser.close();
  server.kill();
  await closed;
  await writeFile(join(destination, backend + "-metrics.json"), JSON.stringify({ backend, errors, warnings, gpu, playback, results }, null, 2));
}
