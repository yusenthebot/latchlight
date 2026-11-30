import { audibleStepRange } from "./listener.js";
import { menuFrames } from "./menu-frames.js";
import { lookScale, motionScale } from "./camera-preferences.js";
import { englishHud } from "./hud-english.js";
import { english, copy } from "./locale.js";
import { quartersFireMode, quartersObjective, quartersPrompt, quartersScreen } from "./solo-copy.js";
import { compatibleGraphics, monitorStartupDevice, onSessionDeviceLoss, showSessionDeviceLoss, showStartupFailure } from "./startup.js";
import { applyQuality, ultraDetail } from "./quality.js";
import { quartersResolution } from "./quarters-resolution.js";
import { createLens } from "./lens.js";
import * as T from "three/webgpu";
import { buildSoloWorld } from "./solo-world.js";
import { START, DOOR, RADIO, HURDLE, RISE, jumpClearance, onHurdle, moveHouse, nearHouse, houseArea, prepareHouseRoutes } from "./solo-layout.js";
import { createViewModel } from "./viewmodel.js";
import { createEncounter } from "./encounter.js";
import { HouseAudio, canReachFixture } from "./solo-field.js";
import { LOADOUT } from "./loadout.js";
import { drawHouseMap } from "./solo-map.js";
import { strideLength } from "./audio.js";
import { loadParticles } from "./particles.js";
import { inspectionLamp } from "./inspection-lamp.js";
import { shotLight } from "./lighting.js";
import { spring, kickShot, feelSwipe } from "./kick.js";
import { chestMount } from "./chest-mount.js";
import { createSoloTrigger } from "./solo-trigger.js";
import { createLungeShove } from "./resident-lunge.js";
import { meterExposure } from "./quarters-light.js";
const vest=chestMount();
const trigger = createSoloTrigger();
const contactPush = createLungeShove();
let sensitivityMeter, shotExposure, resolution;
const shoulderSpring = spring(26, 17),
  chestSpring = spring(16, 11),
  rollSpring = spring(25, 17);
let crouch = 0;
const $ = (s) => document.querySelector(s),
  canvas = $("#world"),
  start = $("#start"),
  audio = new HouseAudio();
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(76, 1, 0.055, 65);
const player = { ...START },
  keys = new Set(),
  ray = new T.Raycaster();
let renderer,
  pipeline,
  world,
  rig,
  mode = "boot",
  elapsed = 0,
  shots = 0,
  hits = 0,
  yaw = 0.025,
  pitch = -0.025;
let combat,
  slot = 0,
  rounds = 8,
  reserve = [8, 24],
  refill = 0,
  armor = 100,
  eliminated = 0,
  damageTint = 0,
  mapOpen = false;
let tilt = 0,
  travel = 0,
  kick = 0,
  sway = 0,
  walk = 0,
  stepAt = 0,
  shotAt = -1,
  liveShotAt = -Infinity,
  cameraImpulse = 0,
  burstLift = 0,
  noticeUntil = 0,
  aim = false,
  drag = false,
  lockedFallback = false;
let lockStarted = 0;
let dragged = 0, pressedAt = 0, fallbackUsed = false, pendingPull = false;
let last = performance.now(),
  simTime = 0,
  hitUntil = 0;
const clock = (t) =>
  String(Math.floor(t / 60)).padStart(2, "0") +
  ":" +
  String(Math.floor(t % 60)).padStart(2, "0");
let lampOn = true, doorOpen = false, medTaken = false, radioHeld = false, tuning = 0;
let height = 0, lift = 0, grounded = true;
function surface() {
  return player.y >= RISE-.02 ? "timber" : player.y > .02 ? "stairs" : "concrete";
}
function advanceJump(dt) {
  const support = onHurdle(player) ? HURDLE.h : 0;
  if (grounded && height > support+.015) grounded = false;
  if (!grounded) {
    const clearance = jumpClearance(player,1.6-crouch*.53);
    const next = Math.min(clearance,height + lift*dt - 6.4*dt*dt);
    if (lift > 0 && next === clearance) lift = 0;
    lift -= 12.8*dt;
    if (next <= support && lift <= 0) {
      const effort = Math.min(1,Math.abs(lift)/4);
      height = support; lift = 0; grounded = true;
      chestSpring.impulse(-12*effort);
      audio.touchdown(surface(),effort);
      combat.hear(player,3.8*effort);
    } else height = Math.max(0,next);
  }
}
function closeTo(target) {
  if (!target || !nearHouse(player,target) || !canReachFixture(player,target)) return false;
  const dx = target.x-player.x, dz = target.z-player.z;
  return (-Math.sin(yaw)*dx-Math.cos(yaw)*dz) >= -.08;
}
function actionTarget() {
  if (!doorOpen && closeTo(DOOR)) return "door";
  if (!medTaken && closeTo(world?.medkit)) return "kit";
  if (doorOpen && closeTo(RADIO)) return "radio";
  return "";
}
function interact() {
  const target = actionTarget();
  if (target === "door") {
    doorOpen = audio.doorOpen = true;
    world.setDoor(true);
    audio.doorLatch();
    combat.openDoor(player);
  } else if (target === "kit" && armor < 100) {
    armor = Math.min(100,armor+45);
    medTaken = true;
    world.takeMedkit(true);
    audio.gear();
    message("伤口已包扎", "First aid applied");
  } else if (target === "radio" && !refill) {
    radioHeld = true;
    aim = false;
    audio.latch();
  }
}
const lamp = inspectionLamp(scene,false,true);
const flash = shotLight(scene, false, true),
  worldMuzzle = new T.Vector3(),
  shotDirection = new T.Vector3();
function state(next) {
  mode = next;
  document.body.dataset.mode = next;
  if (next !== "play") {
    trigger.clear();
    pendingPull = false;
  }
}
function message(zh, en, duration = 2) {
  copy($("#transition"), zh, en);
  noticeUntil = performance.now() + duration * 1000;
}
function renderMenu() {
  const screen=quartersScreen(mode, {down:eliminated,total:combat?.units.length,armor,time:clock(elapsed)});
  copy($("#title"), ...screen.title);
  copy($("#subtitle"), ...screen.subtitle);
  copy($("#description"), ...screen.description);
  copy(start, ...screen.action);
}
function updateMission() {
  if (!combat) return;
  copy($("#mission"), ...quartersObjective(doorOpen));
  copy($("#channels"), "护甲 " + armor, "Armor " + armor);
}
function updateRounds() {
  const name=LOADOUT[slot].name, capacity=LOADOUT[slot].capacity;
  const left=refill ? "··" : String(rounds).padStart(2,"0");
  copy($("#rounds"), name+"　"+left+" / "+capacity+"　"+fireModeLabel(false),
    englishHud(name)+"  "+left+" / "+capacity+"  "+fireModeLabel(true));
}
function updatePlace() {
  const place=houseArea(player);
  copy($("#place"),place,englishHud(place));
}
function reset() {
  lampOn = true;
  height = lift = tuning = 0;
  grounded = true;
  medTaken = radioHeld = doorOpen = audio.doorOpen = false;
  world?.setDoor(false);
  world?.takeMedkit(false);
  Object.assign(player, START);
  yaw = 0.025;
  pitch = -0.025;
  vest.reset(player,yaw,pitch);
  if(sensitivityMeter) sensitivityMeter.value=1;
  walk = elapsed = shots = hits = kick = sway = stepAt = 0;
  shotAt = -1;
  liveShotAt = -Infinity;
  cameraImpulse = burstLift = 0;
  trigger.reset();
  contactPush.reset();
  fallbackUsed = pendingPull = false;
  if (shotExposure) shotExposure.value = 1;
  crouch = 0;
  for (const axis of [shoulderSpring, chestSpring, rollSpring]) axis.reset();
  hitUntil = 0;
  aim = drag = false;
  reserve = LOADOUT.map((w) => w.capacity);
  slot = 1;
  rounds = reserve[slot];
  armor = 100;
  eliminated = 0;
  damageTint = 0;
  mapOpen = false;
  $("#mapbox").hidden = true;
  $("#damage").style.opacity = 0;
  refill = 0;
  tilt = travel = 0;
  rig?.reset();
  rig?.equip(slot);
  world?.updateShadows(simTime, true);
  world?.ruin.reset();
  keys.clear();
  flash.reset();
  combat?.reset();
  $("#transition").textContent = "";
  copy($("#prompt"), "", "");
  updateMission();
  updateRounds();
  updatePlace();
}
async function begin() {
  if (!world || mode === "play") return;
  if (mode === "win" || mode === "fail" || mode === "ready") reset();
  state("play");
  lockedFallback = false;
  last = performance.now();
  audio.start().catch(() => message("浏览器未启用声音", "Browser audio unavailable"));
  try {
    if (!canvas.requestPointerLock) throw Error();
    await canvas.requestPointerLock();
  } catch {
    if (mode === "play") {
      lockedFallback = true;
      message("拖动转向，单击射击。连发时可长按，F 也可射击。",
        "Drag to look. Click or press F to fire. Hold in AUTO.", 4);
    }
  }
}
function pause() {
  if (mode !== "play") return;
  state("pause");
  radioHeld = false;
  tuning = 0;
  mapOpen = false;
  $("#mapbox").hidden = true;
  keys.clear();
  aim = drag = false;
  audio.active(false);
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  renderMenu();
  $("#reset").hidden = false;
  $("#transition").textContent = "";
}
function finish() {
  if (actionTarget() !== "radio" || mode !== "play") return;
  audio.tone(820,1020,.09,.08);
  state("win");
  mapOpen = false;
  $("#mapbox").hidden = true;
  keys.clear();
  audio.active(false);
  if (document.pointerLockElement) document.exitPointerLock();
  renderMenu();
  $("#reset").hidden = true;
  $("#transition").textContent = "";
}
function equip(index) {
  if (slot === index || mode !== "play") return;
  inhibitTrigger();
  radioHeld = false;
  tuning = 0;
  reserve[slot] = rounds;
  slot = index;
  rounds = reserve[index];
  refill = 0;
  aim = false;
  drag = false;
  rig.equip(slot);
  message(LOADOUT[slot].name, englishHud(LOADOUT[slot].name), 0.65);
}
function hurt(amount, fromYaw) {
  if (mode !== "play") return;
  const side = feelSwipe($("#damage"), chestSpring, rollSpring, fromYaw, yaw);
  contactPush.hit(fromYaw,Math.min(2.35,amount*.12)*(1-.24*crouch));
  audio.swipeContact(player, side);
  armor = Math.max(0, armor - amount);
  damageTint = 0.85;
  $("#damage").style.opacity = damageTint;
  updateMission();
  if (armor) return;
  state("fail");
  keys.clear();
  drag = aim = false;
  mapOpen = false;
  $("#mapbox").hidden = true;
  audio.active(false, 0.14);
  if (document.pointerLockElement) document.exitPointerLock();
  renderMenu();
  $("#reset").hidden = true;
}
start.onclick = begin;
$("#reset").onclick = () => {
  reset();
  begin();
};
$("#sound").onclick = (e) => {
  const enabled = audio.toggle();
  copy(e.currentTarget, enabled ? "声音 开" : "声音 关", enabled ? "Sound on" : "Sound off");
  e.currentTarget.setAttribute("aria-pressed", enabled);
};
addEventListener("keydown", (e) => {
  if (mode !== "play") return;
  if (e.code === "Escape" || e.code === "KeyP") {
    pause();
    return;
  }
  if (
    ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(
      e.code,
    )
  )
    e.preventDefault();
  keys.add(e.code);
  if (!e.repeat && e.code === "KeyL") lampOn = !lampOn;
  if (!e.repeat && e.code === "Digit1") equip(0);
  if (!e.repeat && e.code === "Digit2") equip(1);
  if (!e.repeat && e.code === "KeyB" && LOADOUT[slot].automatic) {
    inhibitTrigger();
    trigger.toggle();
    message(fireModeLabel(false), fireModeLabel(true), .72);
  }
  if (!e.repeat && e.code === "KeyM") {
    mapOpen = !mapOpen;
    $("#mapbox").hidden = !mapOpen;
  }
  if (e.code === "KeyR" && rounds < LOADOUT[slot].capacity && !refill) {
    inhibitTrigger();
    radioHeld = false;
    tuning = 0;
    refill = LOADOUT[slot].refill;
    audio.gear();
    rig.refill(refill);
    aim = false;
  }
  if (e.code === "KeyE" && !e.repeat) interact();
  if (e.code === "KeyF" && !e.repeat) pullTrigger("key");
  if (e.code === "Space" && !e.repeat && grounded && !keys.has("KeyC")) {
    grounded = false;
    lift = 4.35;
    aim = false;
    chestSpring.impulse(4);
  }
});
addEventListener("keyup", (e) => {
  keys.delete(e.code);
  if (e.code === "KeyF") trigger.release("key");
  if (e.code === "KeyE") radioHeld = false;
});
addEventListener("blur", pause);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pause();
});
document.addEventListener("pointerlockchange", () => {
  if (document.pointerLockElement === canvas) lockStarted = performance.now();
  else if (!lockedFallback) pause();
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
function fireModeLabel(en=english()) {
  return quartersFireMode(LOADOUT[slot].automatic && trigger.automatic)[en ? 1 : 0];
}
function inhibitTrigger() {
  trigger.inhibit();
  pendingPull = false;
  if (drag) fallbackUsed = true;
}
function pullTrigger(source) {
  if (!trigger.press(source)) return;
  if (refill) inhibitTrigger();
  else pendingPull = true;
}
canvas.addEventListener("mousedown", (e) => {
  if (mode !== "play") return;
  if (e.button === 2) aim = true;
  if (e.button === 0) {
    drag = true;
    dragged = 0;
    pressedAt = performance.now();
    fallbackUsed = false;
    if (!lockedFallback) pullTrigger("mouse");
  }
});
addEventListener("mouseup", (e) => {
  if (e.button === 2) aim = false;
  if (e.button === 0) {
    if (mode === "play" && drag && lockedFallback && !fallbackUsed && dragged < 5) pullTrigger("mouse");
    trigger.release("mouse");
    drag = false;
  }
});
document.addEventListener("mousemove", (e) => {
  if (
    mode !== "play" ||
    (!document.pointerLockElement && !(lockedFallback && drag))
  )
    return;
  if (document.pointerLockElement && performance.now() - lockStarted < 120)
    return;
  dragged += Math.abs(e.movementX) + Math.abs(e.movementY);
  const sensitivity = (aim ? 0.0012 : 0.00205) * lookScale();
  yaw -= e.movementX * sensitivity;
  pitch = T.MathUtils.clamp(pitch - e.movementY * sensitivity, -1.36, 1.36);
  sway = T.MathUtils.clamp(sway + e.movementX * 0.14, -12, 12);
  tilt = T.MathUtils.clamp(tilt + e.movementY * 0.12, -10, 10);
});
function cameraPose(dt, moving = false) {
  const damp = 1 - Math.exp(-dt * 9);
  travel = T.MathUtils.lerp(travel, moving ? 1 : 0, damp);
  const motion = motionScale();
  const mount=vest.advance(player,yaw,pitch,dt,aim);
  const age = simTime - liveShotAt;
  // The weapon takes the impulse first. The chest-mounted camera follows a
  // fraction later, then settles independently of the authored bolt cycle.
  const snap = cameraImpulse * (-Math.expm1(-age*78)) * Math.exp(-age*23);
  const liftBack = burstLift * Math.exp(-age*6.8);
  const stride = Math.sin(walk * 2);
  // The footfalls occur at integer half-cycles. The short compression belongs
  // on the contact frame, with a slower lift as weight passes over the foot.
  const heel = Math.pow((Math.cos(walk*2)+1)*.5,5);
  const bob =
    travel * (.017*stride - .025*heel + .005) +
    Math.sin(simTime * 1.35) * 0.005;
  const lateral = (Math.sin(walk)*travel*.030 - mount.side)*motion;
  const sn=Math.sin(yaw), cs=Math.cos(yaw);
  camera.position.set(
    player.x + cs*lateral - sn*mount.forward*motion,
    player.y + height + 1.55 - crouch * 0.51 + motion * (bob-.2*snap),
    player.z - sn*lateral - cs*mount.forward*motion,
  );
  camera.rotation.order = "YXZ";
  camera.rotation.set(
    pitch + motion * (mount.pitch + snap + liftBack + chestSpring.value * .057 + travel * (stride*.005-.004*heel)),
    yaw + motion * (mount.yaw + Math.sin(walk)*travel*.006),
    motion * (mount.roll + Math.sin(walk)*.014*travel - sway*.00045 + rollSpring.value*.018),
  );
  const fov = aim ? 60 : 82;
  if (Math.abs(camera.fov - fov) > 0.02) {
    camera.fov = T.MathUtils.lerp(camera.fov, fov, 1 - Math.exp(-dt * 12));
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
  const light = world.fillAt(camera.position,camera.rotation.y,camera.rotation.x);
  if(sensitivityMeter) sensitivityMeter.value=meterExposure(sensitivityMeter.value,light.exposure,dt);
  if (shotExposure) {
    // The recorder briefly pulls its gain down just after the hot first frame.
    const response = age === Infinity ? 0 : (1-Math.exp(-age*45))*Math.exp(-age*6);
    shotExposure.value = 1 - response * Math.min(.35, .17 + burstLift*3 + cameraImpulse);
  }
  rig?.update({
    dt,
    moving,
    aim,
    phase: walk,
    crouch,
    sprint:
      moving &&
      !aim &&
      crouch < 0.5 &&
      (keys.has("ShiftLeft") || keys.has("ShiftRight")),
    bodyRise: motion * lift,
    vestYaw: motion*mount.yaw,
    vestPitch: motion*mount.pitch,
    operating: radioHeld,
    turn: sway,
    tilt,
    kick,
    yaw,
    light,
    dip: refill ? Math.sin((Math.PI * refill) / LOADOUT[slot].refill) : 0,
  });
}
function shoot() {
  const gun = LOADOUT[slot];
  const now = performance.now()/1000;
  if (mode !== "play" || refill || now - shotAt < gun.interval) return;
  if (radioHeld) { radioHeld = false; tuning = 0; }
  shotAt = now;
  if (!rounds) {
    inhibitTrigger();
    message("R　换弹", "R  Reload", 0.7);
    audio.tone(135, 75, 0.045, 0.07, "triangle");
    return;
  }
  rounds--;
  shots++;
  cameraPose(0);
  const pulse=.80+Math.random()*.37;
  rig.shoot(pulse);
  rig.projectShot(camera, worldMuzzle, shotDirection);
  audio.report(slot, worldMuzzle);
  kickShot(shoulderSpring, chestSpring, rollSpring, slot, aim, true);
  flash.fire(worldMuzzle, slot, shotDirection,pulse);
  rig.eject(camera, world.ruin);
  combat.muzzleSmoke(worldMuzzle, shotDirection, slot ? 1.12 : 0.76);
  ray.setFromCamera(new T.Vector2(), camera);
  combat.launch(
    ray.ray.origin,
    ray.ray.direction,
    gun.speed,
    worldMuzzle,
  );
  burstLift = Math.min(.055, burstLift*Math.exp(-(simTime-liveShotAt)*6.8) + (slot ? .025 : .012)*(aim ? .72 : 1));
  liveShotAt = simTime;
  cameraImpulse = (slot ? .071 : .041) * (aim ? .72 : 1);
}
function resize() {
  applyQuality(renderer, camera, world);
  resolution?.reset();
}
let startupStage = "graphics";
const briefing=quartersScreen("ready");
const credits=$("a.credits"), englishCredits=new URL(credits.href);
englishCredits.searchParams.set("lang","en");
copy(credits, credits.href, englishCredits.href, "href");
copy(document, "夜班宿舍 · Latchlight", "Night Quarters · Latchlight", "title");
copy($("#title"), ...briefing.title);
copy($("#subtitle"), ...briefing.subtitle);
copy($("#description"), ...briefing.description);
async function run() {
  renderer = new T.WebGPURenderer({
    canvas,
    antialias: !compatibleGraphics,
    forceWebGL: compatibleGraphics || new URLSearchParams(location.search).has("webgl"),
  });
  const boot = monitorStartupDevice(renderer);
  await boot.wait(renderer.init());
  renderer.setClearColor(0, 0);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .79;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  resize();
  addEventListener("resize", resize);
  startupStage = "files";
  const particleMaps = loadParticles();
  const [maps, loadedWorld, loadedRig] = await boot.wait(Promise.all([
    particleMaps,
    buildSoloWorld(scene, renderer),
    createViewModel(renderer, particleMaps, true),
    audio.prepare().catch((e) => console.warn("声音预加载", e)),
  ]));
  world = loadedWorld;
  prepareHouseRoutes();
  rig = loadedRig;
  rig.setEnvironment(world.colliders, camera, world.nearbyWalls);
  combat = await boot.wait(createEncounter(scene, world, audio, maps));
  startupStage = "graphics";
  const lens = createLens(renderer, scene, camera, rig, true);
  resolution=quartersResolution(scale=>{
    lens.setWorldScale(scale);
    world.setPlanarReflection(ultraDetail() && scale===1);
  });
  sensitivityMeter=lens.exposure;
  shotExposure=lens.shotExposure;
  pipeline = lens.pipeline;
  const seed = lens.seed;
  const backend = renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL 2";
  $("#backend").textContent = backend + " / r" + T.REVISION;
  $("#quality").addEventListener("change", resize);
  resize();
  reset();
  cameraPose(0);
  // Compile the same draws used by the first indoor firefight before entry.
  rig.shoot();
  rig.projectShot(camera,worldMuzzle,shotDirection);
  lamp.update(camera.position,yaw,pitch,true,0);
  flash.fire(worldMuzzle,slot,shotDirection);
  combat.muzzleSmoke(worldMuzzle,shotDirection,1.12);
  combat.prepareImpactFrames(camera.position);
  rig.eject(camera,world.ruin);
  world.ruin.update(0,0,audio,camera.position);
  await boot.wait(renderer.compileAsync(scene, camera));
  await boot.wait(renderer.compileAsync(rig.scene, rig.camera));
  pipeline.render();
  const queue=renderer.backend.device?.queue;
  if(queue)await boot.wait(queue.onSubmittedWorkDone());
  reset();
  lamp.update(null,yaw,pitch,false,0);
  cameraPose(0);
  pipeline.render();

  boot.finish();
  onSessionDeviceLoss(renderer, () => {
    state("error");
    keys.clear();
    aim = drag = false;
    $("#mapbox").hidden = true;
    audio.active(false);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    removeEventListener("resize", resize);
    $("#quality").removeEventListener("change", resize);
    showSessionDeviceLoss("重新载入后从宿舍门厅开始单人行动。", "Reload to restart the solo mission at the quarters entrance.");
  });
  state("ready");
  document.body.dataset.solo = "";
  start.disabled = false;
  renderMenu();
  copy($("#mapbox header b"), "宿舍平面图", "Quarters floor plan");
  copy($("#plan"), "宿舍平面图", "Quarters floor plan", "ariaLabel");
  copy($("#channels"), "护甲", "Armor", "ariaLabel");
  copy($("#fire-key"), "左键 / F", "LMB / F");
  for (const [key,zh,en] of [["Shift","疾跑","Sprint"],["Space","跳跃","Jump"],["E","交互","Interact"],["B","步枪单发 / 连发","Rifle fire mode"]]) {
    const hint = document.createElement("span"), button = document.createElement("kbd"), label = document.createElement("span");
    button.textContent = key;
    copy(label,zh,en); hint.append(button," ",label); $("#controls").append(hint);
  }
  document.addEventListener("latchlight-language", () => {
    if (mapOpen) drawHouseMap($("#plan"), player, yaw, doorOpen, english());
  });
  const shouldDraw = menuFrames();
  renderer.setAnimationLoop(() => {
    rig.scene.visible = mode === "play";
    const now = performance.now(),
      delta = Math.max(0, (now - last) / 1000),
      dt = Math.min(delta, 0.08);
    last = now;
    simTime += dt;
    if (now > noticeUntil) $("#transition").textContent = "";
    if (mode === "play") {
      elapsed += delta;
      const duck = keys.has("KeyC");
      crouch += (Number(duck) - crouch) * (1 - Math.exp(-dt * 10));
      audio.listener(player.x, player.z, yaw, camera.position.y);
      if (refill) {
        refill = Math.max(0, refill - dt);
        if (!refill) {
          rounds = LOADOUT[slot].capacity;
          audio.latch();
        }
      }
      if (drag && lockedFallback && !fallbackUsed && dragged < 5 && LOADOUT[slot].automatic &&
          trigger.automatic && performance.now()-pressedAt >= 145) {
        fallbackUsed = true;
        pullTrigger("mouse");
      }
      if (pendingPull || trigger.repeating(LOADOUT[slot].automatic)) {
        pendingPull = false;
        shoot();
      }
      updateRounds();
      let dx = Number(keys.has("KeyD")) - Number(keys.has("KeyA")),
        dz = Number(keys.has("KeyS")) - Number(keys.has("KeyW"));
      yaw +=
        (Number(keys.has("ArrowLeft")) - Number(keys.has("ArrowRight"))) *
        dt *
        1.65;
      pitch = T.MathUtils.clamp(
        pitch +
          (Number(keys.has("ArrowUp")) - Number(keys.has("ArrowDown"))) *
            dt *
            1.22,
        -1.36,
        1.36,
      );
      const length = Math.hypot(dx, dz),
        speed =
          crouch > 0.5
            ? 1.02
            : aim
              ? 1.35
              : keys.has("ShiftLeft") || keys.has("ShiftRight")
                ? 3.55
                : 2.28;
      let moved = false;
      advanceJump(dt);
      contactPush.advance(dt,(x,z)=>moveHouse(player,x,z,{doorOpen,jump:height,units:combat.units}));
      if (length) {
        dx /= length;
        dz /= length;
        const x = player.x,
          z = player.z;
        moveHouse(
          player,
          (dx * Math.cos(yaw) + dz * Math.sin(yaw)) * speed * dt,
          (-dx * Math.sin(yaw) + dz * Math.cos(yaw)) * speed * dt,
          {doorOpen,jump:height,units:combat.units},
        );
        const dist = Math.hypot(x - player.x, z - player.z);
        moved = dist > 0.0001;
        const stride = strideLength(speed, crouch > 0.5);
        if (grounded) walk += (Math.PI * dist) / stride;
        if (grounded) stepAt += dist / stride;
        if (stepAt >= 1) {
          stepAt %= 1;
          combat.hear(player, audibleStepRange(dist / dt, crouch > 0.5));
          audio.step(
            crouch > 0.5 ? 0.36 : speed > 3 ? 1.22 : 0.82,
            surface(),
          );
        }
      }
      for (const axis of [shoulderSpring, chestSpring, rollSpring])
        axis.advance(dt);
      kick = shoulderSpring.value;

      audio.motion(dt, moved && speed > 3, player.x, player.z, player.y);
      sway *= Math.exp(-dt * 9);
      tilt *= Math.exp(-dt * 9);

      cameraPose(dt, moved && grounded);
      $("#clock").textContent = clock(elapsed);
      combat.tick(
        dt,
        elapsed,
        camera.position,
        yaw,
        (dead) => {
          hits++;
          hitUntil = simTime + (dead ? 0.14 : 0.09);
          $("#hitmark").dataset.finish = dead ? "1" : "0";

          if (dead) {
            eliminated++;
            updateMission();
          }
        },
        hurt,
        player,
      );
      if (mode === "play") {
        updateMission();
        damageTint = Math.max(0, damageTint - dt * 1.7);
        $("#damage").style.opacity = damageTint;
        updatePlace();
        const target = actionTarget();
        if (target !== "radio") radioHeld = false;
        const receiving = radioHeld && keys.has("KeyE");
        tuning = receiving ? tuning + dt : 0;
        copy($("#prompt"), ...quartersPrompt(target, armor, tuning));
        if (tuning >= 1.8) finish();
        if (mapOpen) drawHouseMap($("#plan"), player, yaw, doorOpen, english());
      }
    } else if (mode === "fail" && damageTint > 0) {
      damageTint = Math.max(0, damageTint - dt * 2.5);
      $("#damage").style.opacity = damageTint;
      chestSpring.advance(dt);
      rollSpring.advance(dt);
      cameraPose(dt);
    } else if (mode === "ready") {
      const motion = motionScale();
      camera.rotation.y = 0.012 + motion * Math.sin(simTime * 0.14) * 0.028;
      camera.rotation.x = -0.04 + motion * Math.sin(simTime * 0.19) * 0.008;
    }
    $("#hitmark").style.opacity = hitUntil > simTime ? "1" : "0";
    if (mode === "play") {
      world.updateShadows(simTime,false,player);
      world.ruin.update(dt, elapsed, audio, camera.position);
    }
    lamp.update(mode === "play" ? camera.position : null, camera.rotation.y, camera.rotation.x-.016, lampOn, simTime);
    flash.update(dt);
    seed.value = Math.floor(simTime * 23) % 300;
    const sceneMoving = mode === "play" || (mode === "fail" && damageTint > 0);
    if (!shouldDraw(now, sceneMoving, document.hidden)) return;
    if(mode==="play") resolution.sample(delta);
    pipeline.render();
  });
}
run().catch(error => {
  state("error");
  showStartupFailure(startupStage, error);
});
