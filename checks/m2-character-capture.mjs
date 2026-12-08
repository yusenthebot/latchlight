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
let gpu, playback, stock, audio, facs;
let browser;

function cadence(frames) {
  const intervals = frames.slice(1).map((time, i) => time - frames[i]);
  const sorted = intervals.toSorted((a, b) => a - b);
  return {
    frames: frames.length,
    fps: (frames.length - 1) * 1000 / (frames.at(-1) - frames[0]),
    p95FrameMs: sorted[Math.floor(sorted.length * .95)],
    missedSlots: intervals.reduce((total, ms) => total + Math.max(0, Math.round(ms / (1000 / 60)) - 1), 0),
  };
}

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
    audio: { cues: [], impacts: [] },
    awaitGpu: () => renderer.backend.device?.queue.onSubmittedWorkDone() ?? renderer.getContext().finish(),
    stage(name) {
      combat.reset();
      world.setPowerState(true, true);
      const stair = name.startsWith("stairs");
      const face = name.startsWith("face");
      const upper = ["stairs", "face2", "corridor2"].includes(name);
      const actor = combat.units[Number(upper)];
      const other = combat.units[Number(!upper)];
      other.root.visible = false;
      actor.root.visible = true;
      const z = stair ? -.90 : face ? 2.10 : .75;
      const x = stair ? 4.20 : face ? .98 : 1.46;
      actor.root.position.set(x, stair ? 2.08 : 0, z);
      actor.root.rotation.y = stair || face ? Math.PI : 0;
      for (let i = 0; i < 12; i++) actor.update(1 / 60, { state: "idle_sway" });
      const surface = actor.volumes.find(volume => volume.region === 'Head');
      const hit = surface.a.clone().lerp(surface.b, .42);
      const head = actor.head.getWorldPosition(new T.Vector3());
      const eye = face ? hit.clone().add(new T.Vector3(.075, .013, -.796)) :
        stair ? new T.Vector3(4.18, 3.58, -1.94) : new T.Vector3(.27, 1.55, 2.63);
      const target = face ? hit.clone().add(new T.Vector3(0, -.045, 0)) :
        new T.Vector3(x + (stair ? 0 : .11), stair ? 2.23 : .55, z + (stair ? .55 : 0));
      const floor = new T.Vector3(eye.x, stair ? 2.7 : 0, eye.z);
      this.view = { eye, target, floor, actor, other, head, name, face, stair };
      if (!face) {
        const direction = new T.Vector3(stair ? -.05 : .96, stair ? -.15 : -.14, stair ? 1 : -.34).normalize();
        const origin = hit.clone().addScaledVector(direction, stair ? -.58 : -.65);
        combat.launch(origin, direction);
        // Resolve the shot while the camera and actor are in their exact staged pose.
        combat.tick(1/60, 0, eye, 0, null, null, floor, eye);
      }
      return { distance: eye.distanceTo(hit), actor: actor.id,
        morphs: [...new Set(actor.meshes.flatMap(mesh => Object.keys(mesh.morphTargetDictionary ?? {})))],
        materials: Object.fromEntries(actor.meshes.flatMap(mesh => [mesh.material].flat())
          .map(material => [material.name, {
            physical: !!material.isMeshPhysicalNodeMaterial, alphaHash: material.alphaHash,
            alphaTest: material.alphaTest, side: material.side, transparent: material.transparent, depthWrite: material.depthWrite,
            roughnessMapped: !!material.roughnessMap, roughness: material.roughness, clearcoat: material.clearcoat,
            vertexColors: material.vertexColors, roomFill: !!material.contextNode,
          }])) };
    },
    expression(phase) {
      const { actor, target, eye, floor } = this.view;
      if (phase === "alert" || phase === "snarl") {
        actor.alert = 1;
        actor.glare = phase === "alert";
        for (let frame = 0; frame < 15; frame++) actor.update(1 / 60, {
          state: phase === "snarl" ? "lunge_reach" : "idle_sway", look: eye,
        });
      }
      if (phase === "wince" || phase === "death") {
        const region = phase === "wince" ? "Chest" : "Head";
        const capsule = actor.volumes.find(volume => volume.region === region);
        const aim = capsule.a.clone().lerp(capsule.b, .42);
        const ray = aim.clone().sub(eye).normalize();
        combat.launch(aim.clone().addScaledVector(ray, -.55), ray);
        let hit;
        combat.tick(1 / 60, 0, eye, 0, (_, __, injury) => { hit = injury; }, null, floor, eye);
        if (!hit || hit.dead !== (phase === "death"))
          throw new Error("FACS " + phase + " shot did not register the expected hit");
      }
      actor.head.getWorldPosition(target).y += .12;
      const skin = actor.meshes.find(mesh => mesh.material.name === "Hero_Skin" && mesh.morphTargetDictionary);
      return Object.fromEntries(Object.entries(skin.morphTargetDictionary)
        .map(([key, index]) => [key, skin.morphTargetInfluences[index]]));
    },
  };
  perf.frameObserver = () => window.m2.frameTimes?.push(performance.now());
  interactions.subscribe(event => {
    if (event.contactKind) window.m2.audio.impacts.push({ scene: window.m2.view?.name, ...event });
  });
  const m2Sample = audio.sample.bind(audio);
  audio.sample = (...args) => {
    if (args[0].startsWith("cc0-foley/") && audio.samples.has(args[0]))
      window.m2.audio.cues.push({ scene: window.m2.view?.name, name: args[0], gain: args[1], delay: args[3] });
    return m2Sample(...args);
  };
`;
    const pose = `
    if (window.m2?.view) {
      const { eye, target, face } = window.m2.view;
      if (camera.zoom !== (face ? 1.55 : 1)) {
        camera.zoom = face ? 1.55 : 1;
        camera.updateProjectionMatrix();
      }
      camera.position.copy(eye);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      const isFace = window.m2.view.face;
      lampPose = { position: camera.position, yaw: camera.rotation.y, pitch: camera.rotation.x + (isFace ? .08 : -.016) };
      lampOn = true;
      rig.scene.visible = false;
    }
`;
    const stagedTick = `
      if (window.m2?.view) {
        const { face, floor, eye } = window.m2.view;
        if (!face && !window.m2.view.actor.landed)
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
  await delay(1600);
  await page.evaluate(async () => { await window.m2.awaitGpu(); window.m2.frameTimes = []; });
  await delay(5200);
  const stockFrames = await page.evaluate(async () => {
    const { frameTimes } = window.m2;
    window.m2.frameTimes = null;
    await window.m2.awaitGpu();
    return { frameTimes, diagnostics: document.querySelector("canvas[data-backend]").bodycamDiagnostics() };
  });
  stock = { ...cadence(stockFrames.frameTimes), diagnostics: stockFrames.diagnostics };
  const names = backend === "webgpu" ? {
    face1: "hero1-face-08m-webgpu", face2: "hero2-face-08m-webgpu",
    corridor: "ragdoll-corridor-webgpu", stairs: "ragdoll-stairs-webgpu",
    corridor2: "webgpu-hero2-corridor", stairs1: "webgpu-hero1-stairs",
  } : {
    face1: "webgl2-face-hero1", face2: "webgl2-face-hero2",
    corridor: "webgl2-ragdoll-corridor", stairs: "webgl2-ragdoll-stairs",
    corridor2: "webgl2-hero2-corridor", stairs1: "webgl2-hero1-stairs",
  };
  for (const [name, filename] of Object.entries(names)) {
    const stage = await page.evaluate(name => window.m2.stage(name), name);
    if (!name.startsWith("face")) {
      const status = await page.evaluate(() => window.m2.combat.debugState());
      assert(status.find(actor => actor.id === stage.actor)?.ragdoll, JSON.stringify(status));
      await page.waitForFunction(() => window.m2.view.actor.landed, {}, { timeout: 18000 }).catch(async error => {
        const snapshot = await page.evaluate(() => {
          const { ragdoll } = window.m2.view.actor;
          return { age: ragdoll.age, quiet: ragdoll.quiet, contacts: [...ragdoll.contacts],
            bodies: Object.fromEntries([...ragdoll.parts].map(([name, { body }]) =>
              [name, { v: Object.values(body.linvel()), spin: Object.values(body.angvel()), position: Object.values(body.translation()) }])) };
        });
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
      const { actor } = window.m2.view;
      const point = actor.root.position.clone();
      const pose = actor.ragdoll && Object.fromEntries([...actor.ragdoll.parts].map(([name, part]) =>
        [name, part.bone.getWorldPosition(point).toArray()]));
      const joints = actor.ragdoll && [...actor.ragdoll.parts.values()].filter(part => part.constraint?.frameA).map(part => {
        const { frameA, frameB } = part.constraint;
        const parent = actor.ragdoll.parts.get(part.parent);
        const rotation = frameA.clone().copy(parent.body.rotation()).multiply(frameA).invert()
          .multiply(frameB.clone().copy(part.body.rotation()).multiply(frameB));
        const degrees = 360 / Math.PI;
        return {
          name: part.name,
          swingDegrees: Math.atan2(Math.hypot(rotation.y, rotation.z), Math.hypot(rotation.x, rotation.w)) * degrees,
          twistDegrees: Math.atan2(Math.abs(rotation.x), Math.abs(rotation.w)) * degrees,
          swingLimitDegrees: part.swing * 180 / Math.PI, twistLimitDegrees: part.twist * 180 / Math.PI,
        };
      });
      let meshContact = null;
      if (actor.ragdoll) {
        const { houseActorGround } = await import("/src/solo-actor-ground.js");
        const { STAIRS, WALLS } = await import("/src/solo-layout.js");
        const wall = WALLS.find(box => box.id === "return-wall");
        const outside = WALLS.find(box => box.id === "facade-east");
        const spine = WALLS.find(box => box.id === "stair-spine");
        let floorDepth = 0, wallDepth = 0;
        const byMaterial = {};
        for (const mesh of actor.meshes) {
          for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
            mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
            if (window.m2.view.stair) {
              wallDepth = Math.max(wallDepth, point.x - (outside.x - outside.w / 2),
                spine.x + spine.w / 2 - point.x);
              if (point.x < STAIRS.minX || point.x > STAIRS.maxX) continue;
            } else wallDepth = Math.max(wallDepth, point.x - (wall.x - wall.w / 2));
            const depth = houseActorGround.surfaceAt(point.x, point.z, actor.root.position.y) - point.y;
            floorDepth = Math.max(floorDepth, depth);
            const name = mesh.material.name;
            if (depth > (byMaterial[name]?.depth ?? 0)) {
              const { skinIndex, skinWeight } = mesh.geometry.attributes;
              byMaterial[name] = { depth, vertex: point.toArray(),
                bones: Array.from({ length: 4 }, (_, slot) => [
                  mesh.skeleton.bones[skinIndex.getComponent(i, slot)].name, skinWeight.getComponent(i, slot),
                ]) };
            }
          }
        }
        meshContact = { floorDepth, wallDepth, byMaterial, peakContact: actor.ragdoll.peakContact,
          restAdjustment: actor.ragdoll.restAdjustment, settleSeconds: actor.ragdoll.age,
          contacts: [...actor.ragdoll.contacts] };
      }
      return { frames, pose, meshContact, joints,
        diagnostics: document.querySelector("canvas[data-backend]").bodycamDiagnostics(),
        actor: window.m2.combat.debugState().find(actor => actor.id === window.m2.view.actor.id) };
    });
    const { frames, ...snapshot } = data;
    results[name] = { ...stage, ...snapshot, ...cadence(frames) };
    await page.screenshot({ path: join(destination, filename + ".png"), timeout: 15000 });
  }
  if (backend === "webgpu") {
    facs = {};
    for (const name of ["face1", "face2"]) {
      const stages = ["neutral", "alert", "snarl", "wince", "death"];
      facs[name] = {};
      for (const [index, phase] of stages.entries()) {
        await page.evaluate(name => window.m2.stage(name), name);
        const weights = await page.evaluate(phase => window.m2.expression(phase), phase);
        facs[name][phase] = weights;
        await page.evaluate(async () => {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          await window.m2.awaitGpu();
        });
        const prefix = name === "face1" ? "facs" : "hero2_facs";
        await page.screenshot({ path: join(destination, prefix + "_0" + (index + 1) + "_" + phase + ".png"), timeout: 15000 });
      }
      const { neutral, alert, snarl, wince, death } = facs[name];
      assert(alert.eyeWide_L > neutral.eyeWide_L && alert.browDown_L > neutral.browDown_L);
      assert(snarl.jawOpen > .70 && snarl.mouthSnarl > .70);
      assert(wince.painWince > .80 && death.painWince === 0 && death.blink_L === .45);
    }
  }
  gpu = await page.evaluate(() => window.m2Gpu);
  audio = await page.evaluate(() => window.m2.audio);
  playback = await page.evaluate(() => {
    const { combat } = window.m2;
    combat.reset();
    return combat.debugState();
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(gpu.errors, []);
  const maximum = Math.max(...Object.values(gpu.textures), 0);
  if (backend === "webgpu") assert(maximum > 0 && maximum <= 15, "WebGPU fragment textures: " + maximum);
  for (const [name, result] of Object.entries(results)) {
    assert.deepEqual(result.diagnostics.canvas, [1920, 1080]);
    assert.equal(result.diagnostics.worldScale, 1);
    if (name.startsWith("face")) {
      assert(Math.abs(result.distance - .8) < .025);
      assert.equal(result.morphs.length, 16);
      const skin = result.materials.Hero_Skin, hair = result.materials.Hero_Hair;
      const eyes = result.materials.Hero_Eye ?? result.materials.Hero_Eye_Cornea;
      assert(skin.physical && skin.clearcoat === .28 && skin.roughnessMapped && skin.vertexColors);
      assert(eyes.physical && eyes.clearcoat === 1 && eyes.roughness === .04);
      assert(hair.physical && !hair.alphaHash && hair.alphaTest >= .45 && hair.alphaTest <= .50);
      assert.equal(hair.side, 2);
      assert(!hair.transparent && hair.depthWrite);
      if (name === "face2") {
        assert(Math.abs(hair.alphaTest - .48) < 1e-6);
        const cap = result.materials.Hero_Hair_Cap;
        assert(cap.physical && cap.alphaTest === 0);
        assert(!cap.alphaHash && !cap.transparent && cap.depthWrite);
      }
      assert(result.materials.Hero_Teeth.clearcoat > 0);
      assert(Object.values(result.materials).every(material => material.physical && material.roomFill));
      assert(Object.entries(result.materials).filter(([name]) => /^Hero_(Cloth_|Boots|Limbs_Skin)/.test(name))
        .every(([, material]) => material.vertexColors && material.roughnessMapped));
      continue;
    }
    assert(result.actor.ragdoll.settled);
    assert.equal(result.joints.length, 8);
    for (const joint of result.joints) {
      assert(joint.swingDegrees <= joint.swingLimitDegrees + .1 &&
        joint.twistDegrees <= joint.twistLimitDegrees + .1, JSON.stringify(joint));
    }
    assert(result.actor.ragdoll.maxPenetration < .02, JSON.stringify(result.actor.ragdoll));
    assert(result.meshContact.floorDepth < .02 && result.meshContact.wallDepth < .02,
      JSON.stringify(result.meshContact));
    assert(Object.values(result.pose).flat().every(Number.isFinite), "Invalid writeback to the live skeleton");
  }
  assert(playback.every(actor => actor.hp === 1 && actor.ragdoll === null));
  assert.deepEqual(stock.diagnostics.canvas, [1920, 1080]);
  assert.equal(stock.diagnostics.worldScale, 1);
  assert(stock.fps >= 59.5 && stock.missedSlots === 0, JSON.stringify(stock));
} finally {
  if (browser) await browser.close();
  server.kill();
  await closed;
  await writeFile(join(destination, backend + "-metrics.json"),
    JSON.stringify({ backend, errors, warnings, gpu, stock, playback, results, facs, audio }, null, 2));
}
