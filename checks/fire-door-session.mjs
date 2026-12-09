import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const compat = process.env.LATCHLIGHT_HOUSE_COMPAT === "1";
let url = process.env.LATCHLIGHT_DOOR_URL;
let host, hostExit, browser;
try {
  if (!url) {
    const probe = createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    url = `http://127.0.0.1:${port}`;
    host = spawn(process.execPath, ["tools/serve.mjs"], {
      env: { ...process.env, LATCHLIGHT_PORT: String(port) }, stdio: "ignore",
    });
    hostExit = once(host, "exit");
    let ready = false;
    for (let i = 0; i < 100 && host.exitCode === null && !ready; i++) {
      ready = await fetch(url + "/health").then(response => response.ok).catch(() => false);
      if (!ready) await delay(100);
    }
    assert(ready, "Door test server did not start");
  }

  browser = await chromium.launch({
    channel: "chrome", headless: true, args: ["--headless=new", "--no-proxy-server"],
  });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const diagnostics = [];
  page.on("pageerror", error => diagnostics.push(error.message));
  page.on("console", message => {
    if (["warning", "error"].includes(message.type())) diagnostics.push(message.text());
  });
  page.on("response", response => {
    if (response.status() >= 400) diagnostics.push(`HTTP ${response.status()} ${response.url()}`);
  });
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.requestPointerLock = () => {
      Object.defineProperty(document, "pointerLockElement", {
        configurable: true, value: document.querySelector("canvas"),
      });
      document.dispatchEvent(new Event("pointerlockchange"));
      return Promise.resolve();
    };
  });
  await page.route("**/src/first-person-rig.js", async route => {
    const response = await route.fetch();
    const source = await response.text();
    const pose = "    modified = true;";
    assert(source.includes(pose));
    await route.fulfill({ response, body: source.replace(pose, pose + `
      if (gesture.kind === "door") window.doorPoseFrames = (window.doorPoseFrames ?? 0) + 1;
    `) });
  });
  await page.route("**/src/game.js", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      const doorTestEvents = [];
      const gestures = [];
      interactions.subscribe(event => {
        if (event.actorId === "player" && event.type.startsWith("door-")) doorTestEvents.push(event.type);
      });
      function aimDoorTest(x,z,dy=0,yawBias=0) {
        yaw=Math.atan2(player.x-x,player.z-z)+yawBias;
        pitch=Math.atan2(dy,Math.hypot(player.x-x,player.z-z));
        freeAim.reset(yaw,pitch);
      }
      window.doorQA = {
        read: () => ({
          ...player, height, mode, act: acts.act, power: world.powerOn,
          target: actionTarget(), prompt: promptHud.textContent, opening: world.doorOpening,
          latched: world.physics.door.latched, overlap: world.physics.door.overlaps(player, world.doorAngle),
          events: doorTestEvents.slice(), gestures: gestures.slice(), backend: perf.rendererBackend,
          poseFrames: window.doorPoseFrames ?? 0,
        }),
        aim: aimDoorTest,
        recordGestures() {
          const triggerInteraction=rig.triggerInteraction.bind(rig);
          rig.triggerInteraction=(kind,...args)=>{
            gestures.push(kind);
            return triggerInteraction(kind,...args);
          };
        },
        stage(x,y,z,cold) {
          if (cold) reset();
          else {
            rig.cancelInteraction();
            combat.reset();
            world.setDoor(false,true);
            cracked = doorOpen = doorUnbolted = audio.doorOpen = false;
            gait.reset();
          }
          Object.assign(player,{x,y,z});
          height=lift=0;
          grounded=true;
          doorTestEvents.length=gestures.length=0;
          window.doorPoseFrames=0;
          aimDoorTest(1.37,-1.6);
        },
      };
    ` });
  });
  await page.goto(url + "/?quality=0&lang=en" + (compat ? "&solo=1&compat=1&webgl=1" : ""));
  await page.waitForFunction(() => document.body.dataset.mode === "ready", null, { timeout: 90000 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => doorQA.read().mode === "play");
  await page.evaluate(() => doorQA.recordGestures());
  const read = () => page.evaluate(() => doorQA.read());
  const walkUntil = async (predicate, arg, timeout = 6000) => {
    await page.keyboard.down("KeyW");
    try {
      await page.waitForFunction(predicate, arg, { timeout });
    } catch (error) {
      throw Error("Keyboard approach stalled: " + JSON.stringify(await read()), { cause: error });
    } finally {
      await page.keyboard.up("KeyW");
    }
  };
  const aimAt = (x,z,dy=0,yawBias=0) => page.evaluate(args => doorQA.aim(...args), [x,z,dy,yawBias]);
  const walkTo = (x,z) => walkUntil(([x,z]) => {
    const p = doorQA.read();
    if (Math.hypot(p.x-x,p.z-z) < .13) return true;
    doorQA.aim(x,z);
    return false;
  }, [x,z]);
  const stage = (x,y,z,cold=false) => page.evaluate(args => doorQA.stage(...args), [x,y,z,cold]);
  const prompt = (target, copy) => page.waitForFunction(([target,copy]) => {
    const state = doorQA.read();
    return state.target === target && state.prompt.includes(copy);
  }, [target,copy], { timeout: 2500 });
  const expectOpen = async (label) => {
    try {
      await page.waitForFunction(() => doorQA.read().opening > .96, null, { timeout: 5500 });
    } catch (error) {
      throw Error(label + ": " + JSON.stringify(await read()), { cause: error });
    }
    const result = await read();
    assert(!result.latched && !result.overlap, JSON.stringify(result));
    assert.equal(result.gestures.filter(kind => kind === "door").length, 1);
    assert(result.poseFrames > 0, "the left-hand shove never posed");
    assert.equal(result.events.filter(event => event === "door-latch").length, 1);
    await delay(160);
    assert((await read()).opening >= result.opening, "the open leaf returned toward the latch");
    console.log(label, JSON.stringify(result));
  };

  // This route starts at the real spawn. Movement, jump, breaker and fire-door
  // input use the production key handlers and collision, including both trips
  // through the ajar Duty Records doorway.
  await walkUntil(() => doorQA.read().z < 4.25);
  await page.keyboard.down("KeyW");
  await page.keyboard.press("Space");
  await page.waitForFunction(() => doorQA.read().z < 2.65, null, { timeout: 6500 });
  await page.keyboard.up("KeyW");
  await walkTo(1.06, 0.44);
  await aimAt(1.19,-1.6,-.1,.17);
  await prompt("locked-door", "RESTORE POWER IN DUTY RECORDS");
  await page.keyboard.press("KeyE");
  assert((await read()).latched);
  console.log("cold corridor", JSON.stringify(await read()));
  await walkTo(-.48,.61);
  await walkTo(-1.62,-.34);
  await aimAt(-1.65,-1.52,-.09);
  await page.waitForFunction(() => doorQA.read().target === "breaker");
  await page.keyboard.press("KeyE");
  await page.waitForFunction(() => doorQA.read().act === 2 && doorQA.read().power);
  await walkTo(-.52,.59);
  await walkTo(1.09,.43);
  await aimAt(1.23,-1.6,-.12,.1);
  await prompt("door", "[E] OPEN FIRE DOOR");
  const far = await read();
  assert(far.z + 1.6 > 1.85 && far.z + 1.6 <= 2.2, JSON.stringify(far));
  await page.keyboard.press("KeyE");
  await expectOpen("powered keyboard route, far corridor approach");

  // Isolate spacing/aim cases after demonstrating the full natural route.
  // Only the spawn pose and closed starting fixture are staged.
  await stage(1.39,0,-.69);
  await aimAt(1.43,-1.6,-.18);
  await page.keyboard.down("KeyW");
  try {
    await page.waitForFunction(() => doorQA.read().z < -1.295);
    await prompt("door", "[E] OPEN FIRE DOOR");
    await page.keyboard.press("KeyE");
    await page.keyboard.down("ArrowLeft");
    await delay(125);
    await page.keyboard.up("ArrowLeft");
    await delay(160);
  } finally {
    await page.keyboard.up("KeyW");
  }
  await expectOpen("powered corridor, pressing E while walking against the leaf and turning");

  for (const side of [1, -1]) {
    for (const [distance, bias, x] of [[.4,.37,1.10],[1.2,-.42,.84],[2.2,.47,1.27]]) {
      await stage(x,0,-1.6+side*distance);
      await aimAt(1.37,-1.6,-.15,bias);
      await prompt("door", "[E] OPEN FIRE DOOR");
      await page.keyboard.press("KeyE");
      await expectOpen(`powered side=${side} distance=${distance} yawBias=${bias}`);
    }
  }

  await stage(2.59,0,4.02);
  await walkTo(3.67,4.02);
  await stage(3.68,2.94,-4.20);
  await walkTo(2.72,-4.20);
  await stage(-2.68,2.94,-2.15);
  await aimAt(-2.12,-2.15);
  await prompt("sealed-door", "UPPER WING · SEALED");
  await page.keyboard.press("KeyE");
  assert((await read()).latched);
  console.log("both stairwell arches traversed; optional upper wing marked sealed");

  await stage(1.32,0,-2.04,true);
  await prompt("locked-door", "RESTORE POWER IN DUTY RECORDS");
  await page.keyboard.press("KeyE");
  await delay(200);
  const cold = await read();
  assert.equal(cold.act,1);
  assert(cold.latched && !cold.events.includes("door-latch"));
  assert.deepEqual(cold.gestures, []);
  console.log("cold vestibule", JSON.stringify(cold));
  assert.equal(cold.backend, compat ? "WebGL 2" : "WebGPU");
  assert.deepEqual(diagnostics, []);
} finally {
  await browser?.close();
  if (host && host.exitCode === null) {
    host.kill();
    await hostExit;
  }
}
