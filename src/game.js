import { menuFrames } from "./menu-frames.js";
import { freeAimEnabled, lookScale, motionScale } from "./camera-preferences.js";
import { englishHud } from "./hud-english.js";
import { english, copy } from "./locale.js";
import { quartersFireMode, quartersObjective, quartersPrompt, quartersScreen } from "./solo-copy.js";
import { compatibleGraphics, monitorStartupDevice, onSessionDeviceLoss, showSessionDeviceLoss, showStartupFailure } from "./startup.js";
import { applyQuality, ultraDetail } from "./quality.js";
import { quartersResolution } from "./quarters-resolution.js";
import { createLens, bodycamVerticalFov } from "./lens.js";
import * as T from "three/webgpu";
import { buildSoloWorld } from "./solo-world.js";
import { START, DOOR, RADIO, HURDLE, RISE, jumpClearance, onHurdle, moveHouse, nearHouse, prepareHouseRoutes } from "./solo-layout.js";
import { createViewModel } from "./viewmodel.js";
import { createEncounter } from "./encounter.js";
import { HouseAudio, canReachFixture } from "./solo-field.js";
import { LOADOUT } from "./loadout.js";
import { drawHouseMap } from "./solo-map.js";
import { strideLength } from "./audio.js";
import { loadParticles } from "./particles.js";
import { bodycamBackendOptions } from "./webgpu-bodycam.js";
import { shotLight, bodycamShoulderLamp } from "./lighting.js";
import { spring, kickShot, feelSwipe } from "./kick.js";
import { aimSensitivity, chestMount, freeAimRig, vestLampPose } from "./chest-mount.js";
import { createSoloTrigger } from "./solo-trigger.js";
import { createLungeShove } from "./resident-lunge.js";
import { meterExposure, focusQuartersShadows } from "./quarters-light.js";
import { leanClearance, muzzleContactQuery } from "./near-wall.js";
import { locomotion, tacticalPace, tacticalStance } from "./stance.js";
import { setBeamDirection } from "./shoulder-beam.js";
import { createInteractionBus } from "./interaction-bus.js";
import { interactionCaption } from "./sound-captions.js";
const vest=chestMount();
const freeAim = freeAimRig();
const trigger = createSoloTrigger();
const contactPush = createLungeShove();
const stance = tacticalStance();
const gait = locomotion();
const clearLean = leanClearance();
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
  aimVector = new T.Vector3(),
  chestAnchor = new T.Vector3(),
  bodyEye = new T.Vector3();
const moveOptions = {doorOpen:false,jump:0,units:null};
const paceOptions = {crouch:false,aim:false,sprint:false,retreat:false,listening:false};
const springs = [shoulderSpring,chestSpring,rollSpring];
const clockHud = $("#clock"), transitionHud = $("#transition"), damageHud = $("#damage"),
  hitHud = $("#hitmark"), promptHud = $("#prompt");
const magHud = document.createElement("span"), exertionHud = document.createElement("div");
magHud.className = "bodycam-mag";
exertionHud.className = "bodycam-exertion";
damageHud.before(exertionHud, magHud);
const navKeys = new Set(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Space"]);
const timedKeys = new Set(["KeyW","KeyA","KeyS","KeyD","KeyQ","KeyE","KeyV","KeyX","KeyZ","KeyI","KeyC",
  "KeyR","KeyF","KeyL","ShiftLeft","ShiftRight", ...navKeys]);
const perf = window.__LATCHLIGHT_PERF__ = {
  frameTimeAvgMs:null, frameTimeP95Ms:null, fps:null, drawCalls:0, rendererBackend:null,
  inputToFrameLatencyMs:null, loadTimeMs:null, samples:0,
};
const frameHistory = new Float32Array(120), frameSort = new Float32Array(frameHistory.length);
let frameCursor = 0, frameCount = 0, frameSum = 0, nextPerfUpdate = 0, inputAt = null;
function noteInput(e) {
  const now = performance.now();
  const time = e.timeStamp > 0 && e.timeStamp <= now ? e.timeStamp : now;
  inputAt = inputAt === null ? time : Math.min(inputAt,time);
}
function samplePerf(delta, drawCalls) {
  const now = performance.now();
  if (inputAt !== null) {
    perf.inputToFrameLatencyMs = now - inputAt;
    inputAt = null;
  }
  perf.drawCalls = drawCalls;
  if (delta <= 0) return;
  frameSum += delta - frameHistory[frameCursor];
  frameHistory[frameCursor] = delta;
  frameCursor = (frameCursor + 1) % frameHistory.length;
  frameCount = Math.min(frameHistory.length,frameCount + 1);
  if (now < nextPerfUpdate && frameCount > 1) return;
  nextPerfUpdate = now + 250;
  const sorted = frameSort.subarray(0,frameCount);
  sorted.set(frameHistory.subarray(0,frameCount));
  sorted.sort();
  perf.samples = frameCount;
  perf.frameTimeAvgMs = frameSum / frameCount;
  perf.frameTimeP95Ms = sorted[Math.ceil(frameCount*.95)-1];
  perf.fps = 1000 / perf.frameTimeAvgMs;
}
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
  liveShotAt = -Infinity,
  cameraImpulse = 0,
  burstLift = 0,
  noticeUntil = 0,
  aim = false,
  drag = false,
  lockedFallback = false;
let lockPending = false;
let dragged = 0, pressedAt = 0, fallbackUsed = false;
let lampPose, acceptedShot = null;
let last = performance.now(),
  simTime = 0,
  weaponTime = 0,
  hitUntil = 0;
const clock = (t) =>
  String(Math.floor(t / 60)).padStart(2, "0") +
  ":" +
  String(Math.floor(t % 60)).padStart(2, "0");
let lampOn = true, doorOpen = false, doorUnbolted = false, medTaken = false, radioHeld = false, tuning = 0;
let height = 0, lift = 0, grounded = true;
let actualLean = 0, eInteracting = false, nextHUD = 0;
let magUntil = 0, exertion = 0;
let cracked = false;
const interactions = createInteractionBus({ route: (ear, event) => audio.indoorRoute(ear, event) });
const captionOption = $("#caption-option"), captionToggle = captionOption.querySelector("input");
const captionHud = $("#creature-caption");
const captionPreference = "latchlight-solo-sound-captions";
let captionUntil = 0, upstairsAt = 3.4, upstairsTake = 0, ballastLevel = 1;
let upstairsLast = -Infinity, upstairsListening = false;
captionOption.hidden = false;
try { captionToggle.checked = localStorage.getItem(captionPreference) === "1"; }
catch { /* Captions still work for the session. */ }
captionToggle.addEventListener("change", () => {
  captionHud.textContent = "";
  try { localStorage.setItem(captionPreference, captionToggle.checked ? "1" : "0"); }
  catch { /* Keep the current choice in the checkbox. */ }
});
const closeDoorCopy = ["E  合上防火门", "E  Pull fire door shut"];
const crackDoorCopy = ["防火门 · I + E  推开门缝 / 合上", "Fire door · I + E  Crack / shut"];
const openCrackedCopy = ["E  推开防火门", "E  Push fire door open"];
const inspectCopy = {
  door:["防火门 · 还能从两侧拉合","Fire door · Can be pulled shut from either side"],
  "close-door":["防火门 · 门闩已松开","Fire door · Latch released"],
  kit:["急救包 · 补充受损护甲","First aid · Restores damaged armor"],
  radio:["值班电台 · 接应频道","Duty radio · Extraction frequency"],
};
function movePlayer(x,z,dt) {
  moveOptions.doorOpen = world.doorPassable;
  moveOptions.doorAngle = world.doorAngle;
  moveOptions.jump = height;
  const travel = world.physics.playerMove(player,x,z,dt,{ jump: height });
  moveHouse(player,travel.x,travel.z,moveOptions);
}
function playerFootstep(intensity, mountLoad = intensity, landing = false) {
  const floorY = player.y + height;
  const surface = height >= HURDLE.h && onHurdle(player) ? "wood" : world.surfaceAt(player).surface;
  vest.step(mountLoad, landing);
  interactions.emitInteraction({
    ...world.stepContact({ x: player.x, y: floorY, z: player.z }, surface),
    local: true, actorId: "player", intensity, floorY: player.y,
    position: { x: player.x, y: floorY + .065, z: player.z },
  });
}

function fireDoorContact(type, intensity) {
  interactions.emitInteraction({
    type, surface: "metal", actorId: "player", floorY: DOOR.y, intensity,
    position: { x: DOOR.x - DOOR.w * .34, y: DOOR.y + 1.02, z: DOOR.z },
  });
}

function upstairsAmbience(listening) {
  if (listening && !upstairsListening)
    upstairsAt = Math.min(upstairsAt, Math.max(elapsed + .48, upstairsLast + 1.7));
  upstairsListening = listening;
  if (!world.isUnderUpstairsThreat(player) || elapsed < upstairsAt) return;
  const { hotspots, surface, floorY } = world.upstairsThreatZone;
  const nearby = [...hotspots].sort((a, b) =>
    Math.hypot(a.x - player.x, a.z - player.z) - Math.hypot(b.x - player.x, b.z - player.z));
  const cue = nearby[!listening && upstairsTake % 3 === 1 ? 1 : 0];
  const type = cue.cue === "locked_door_rattle" ? "door-rattle" :
    cue.cue === "pipe_creak" || cue.cue === "stair_scrape" ? "ceiling-drag" : "ceiling-thud";
  interactions.emitInteraction({
    type, surface: cue.cue === "stair_scrape" ? "metal" : surface,
    position: { x: cue.x, y: cue.y + .065, z: cue.z }, floorY,
    intensity: listening ? .78 : .59, actorId: "upstairs-ambience",
  });
  upstairsLast = elapsed;
  upstairsAt = elapsed + (listening ? 2.6 : 5.3) + (upstairsTake % 3) * .91;
  upstairsTake++;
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
      playerFootstep(.62 * effort, effort, true);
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
  if (doorUnbolted && closeTo(RADIO)) return "radio";
  if (!medTaken && closeTo(world?.medkit)) return "kit";
  if (doorOpen && closeTo(DOOR) && clearDoorSwing()) return "close-door";
  return "";
}
function clearDoorSwing() {
  if (Math.abs(player.z-DOOR.z) < DOOR.d/2+.28) return false;
  for (const unit of combat.units) {
    const p = unit.root.position;
    if (unit.hp && Math.abs(p.y-DOOR.y) < .75 && Math.abs(p.z-DOOR.z) < DOOR.d/2+.28 &&
        Math.abs(p.x-DOOR.x) < DOOR.w/2+.23) return false;
  }
  return true;
}
function interact(target) {
  if (target === "door") {
    if (keys.has("KeyI")) {
      if (!clearDoorSwing()) return;
      cracked = !cracked;
      if (cracked) {
        world.setDoorAjar();
        combat.crackDoor();
        fireDoorContact("door-latch", .72);
      } else {
        world.setDoor(false);
        combat.closeDoor();
      }
      return;
    }
    if (!clearDoorSwing()) return;
    cracked = false;
    doorUnbolted = doorOpen = audio.doorOpen = true;
    world.setDoor(true);
    combat.openDoor(player);
    fireDoorContact("door-latch", .84);
    updateMission();
  } else if (target === "close-door") {
    doorOpen = audio.doorOpen = false;
    world.setDoor(false);
    combat.closeDoor();
  } else if (target === "kit" && armor < 100) {
    armor = Math.min(100,armor+45);
    medTaken = true;
    world.takeMedkit(true);
    audio.gear();
    message("伤口已包扎", "First aid applied");
  } else if (target === "radio" && trigger.state === "ready") {
    radioHeld = true;
    trigger.transition("radio",weaponTime);
    aim = false;
    audio.latch();
  }
}
const lamp = bodycamShoulderLamp(scene);
const flash = shotLight(scene, false, true),
  worldMuzzle = new T.Vector3(),
  shotDirection = new T.Vector3();
function state(next) {
  mode = next;
  document.body.dataset.mode = next;
  if (next !== "play") {
    inputAt = null;
    eInteracting = false;
    captionHud.textContent = "";
    captionUntil = 0;
    trigger.clear();
    gait.reset();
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
  copy($("#mission"), ...quartersObjective(doorUnbolted));
  const tired = Math.floor(stance.stamina * 10) * 10;
  copy($("#channels"), "护甲 " + armor + (tired < 100 ? " · 体力 " + tired + "%" : ""),
    "Armor " + armor + (tired < 100 ? " · Stamina " + tired + "%" : ""));
}
function updateRounds() {
  const name=LOADOUT[slot].name, capacity=LOADOUT[slot].capacity;
  const left=refill ? "··" : String(rounds).padStart(2,"0");
  copy($("#rounds"), name+"　"+left+" / "+capacity+"　"+fireModeLabel(false),
    englishHud(name)+"  "+left+" / "+capacity+"  "+fireModeLabel(true));
}
function magazineStatus(duration) {
  magUntil = simTime + duration;
  magHud.dataset.show = "";
  const left = String(rounds).padStart(2,"0");
  copy(magHud, refill ? "正在换弹" : "弹匣 " + left, refill ? "MAG CHANGE" : "MAG " + left);
  magHud.style.setProperty("--mag", refill ? 0 : rounds / LOADOUT[slot].capacity);
}
function updatePlace() {
  const place = world.roomZoneAt(player);
  copy($("#place"), place.labelZh, place.label);
}
function reset() {
  lampOn = true;
  height = lift = tuning = 0;
  grounded = true;
  medTaken = radioHeld = doorUnbolted = doorOpen = audio.doorOpen = eInteracting = false;
  cracked = false;
  upstairsAt = 3.4;
  upstairsTake = 0;
  upstairsLast = -Infinity;
  upstairsListening = false;
  ballastLevel = 1;
  world?.setDoor(false, true);
  if (world) interactions.emitInteraction({
    type: "ballast-hum", surface: "metal", position: world.ballast, floorY: world.ballast.floorY, intensity: 1,
  });
  world?.takeMedkit(false);
  Object.assign(player, START);
  yaw = 0.025;
  pitch = -0.025;
  vest.reset(player,yaw,pitch);
  freeAim.reset(yaw,pitch);
  gait.reset();
  if(sensitivityMeter) sensitivityMeter.value=1;
  walk = elapsed = shots = hits = kick = sway = stepAt = 0;
  liveShotAt = -Infinity;
  cameraImpulse = burstLift = 0;
  trigger.reset();
  weaponTime = 0;
  contactPush.reset();
  stance.reset();
  actualLean = 0;
  nextHUD = noticeUntil = 0;
  magUntil = exertion = 0;
  delete magHud.dataset.show;
  delete damageHud.dataset.swipe;
  exertionHud.style.opacity = 0;
  fallbackUsed = false;
  acceptedShot = null;
  if (shotExposure) shotExposure.value = 1;
  crouch = 0;
  for (const axis of springs) axis.reset();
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
  trigger.transition("draw",weaponTime,.38);
  world?.updateShadows(simTime, true, player);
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
  frameHistory.fill(0);
  frameCursor = frameCount = frameSum = nextPerfUpdate = 0;
  perf.samples = 0;
  perf.inputToFrameLatencyMs = null;
  lockedFallback = false;
  lockPending = true;
  last = performance.now();
  audio.start().catch(() => message("浏览器未启用声音", "Browser audio unavailable"));
  try {
    if (!canvas.requestPointerLock) throw Error();
    await canvas.requestPointerLock();
  } catch {
    useDragControls();
  }
}
function useDragControls() {
  if (mode !== "play" || !lockPending) return;
  lockPending = false;
  lockedFallback = true;
  message("拖动转向，单击射击。连发时可长按，F 也可射击。",
    "Drag to look. Click or press F to fire. Hold in AUTO.", 4);
}
function releaseRadio() {
  if (!radioHeld && trigger.state !== "radio") return;
  radioHeld = false;
  tuning = 0;
  trigger.transition("draw",weaponTime,.18);
}
function pause() {
  if (mode !== "play") return;
  state("pause");
  releaseRadio();
  lockPending = false;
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
  trigger.transition("draw",weaponTime,slot ? .38 : .18);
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
  if (e.code === "Enter" && !e.repeat && (mode === "win" || mode === "fail") &&
      !e.target.closest?.("button,input,select,a")) {
    e.preventDefault();
    begin();
    return;
  }
  if (mode !== "play") return;
  if (e.code === "Escape" || e.code === "KeyP") {
    pause();
    return;
  }
  if (navKeys.has(e.code)) e.preventDefault();
  if (!e.repeat && timedKeys.has(e.code)) noteInput(e);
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
  if (e.code === "KeyR" && !e.repeat) {
    if (rounds < LOADOUT[slot].capacity && ["ready","fire"].includes(trigger.state)) {
      inhibitTrigger();
      radioHeld = false;
      tuning = 0;
      refill = LOADOUT[slot].refill;
      trigger.transition("reload",weaponTime,refill);
      audio.gear();
      rig.refill(refill);
      aim = false;
    }
    magazineStatus(refill ? refill+.1 : .95);
  }
  if (e.code === "KeyE" && !e.repeat) {
    const target = actionTarget();
    eInteracting = !!target;
    interact(target);
  }
  if (e.code === "KeyZ" && !e.repeat) {
    const side = keys.has("KeyA") || keys.has("KeyQ") ? -1 : 1;
    if (stance.evade(side,grounded,keys.has("KeyX") || radioHeld || !!refill)) {
      playerFootstep(.92);
      rollSpring.impulse(-side * 2.8);
    }
  }
  if (e.code === "KeyF" && !e.repeat) pullTrigger("key");
  if (e.code === "Space" && !e.repeat && grounded && !keys.has("KeyC") && !keys.has("KeyX") && !stance.dodge) {
    grounded = false;
    lift = 4.35;
    aim = false;
    chestSpring.impulse(4);
  }
});
addEventListener("keyup", (e) => {
  keys.delete(e.code);
  if (e.code === "KeyF") trigger.release("key");
  if (e.code === "KeyE") {
    eInteracting = false;
    releaseRadio();
  }
});
addEventListener("blur", pause);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pause();
});
document.addEventListener("pointerlockchange", () => {
  if (document.pointerLockElement === canvas) {
    lockPending = lockedFallback = false;
  } else if (!lockedFallback && !lockPending) pause();
});
document.addEventListener("pointerlockerror", useDragControls);
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
function fireModeLabel(en=english()) {
  return quartersFireMode(LOADOUT[slot].automatic && trigger.automatic)[en ? 1 : 0];
}
function inhibitTrigger() {
  trigger.inhibit();
  if (drag) fallbackUsed = true;
}
function pullTrigger(source) {
  trigger.press(source,weaponTime);
}
canvas.addEventListener("mousedown", (e) => {
  if (mode !== "play") return;
  noteInput(e);
  if (e.button === 2) aim = true;
  if (e.button === 0) {
    drag = true;
    dragged = 0;
    pressedAt = weaponTime;
    fallbackUsed = false;
    if (document.pointerLockElement === canvas) pullTrigger("mouse");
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
    (document.pointerLockElement !== canvas && !(lockedFallback && (drag || aim)))
  )
    return;
  if (e.movementX || e.movementY) noteInput(e);
  dragged += Math.abs(e.movementX) + Math.abs(e.movementY);
  if (lockedFallback && drag && fallbackUsed && dragged >= 5) trigger.release("mouse");
  const sensitivity = aimSensitivity(freeAim.ads) * lookScale();
  yaw -= e.movementX * sensitivity;
  pitch = T.MathUtils.clamp(pitch - e.movementY * sensitivity, -1.36, 1.36);
  sway = T.MathUtils.clamp(sway + e.movementX * 0.14, -12, 12);
  tilt = T.MathUtils.clamp(tilt + e.movementY * 0.12, -10, 10);
});
const rigPose = {};
function cameraPose(dt, moving = false) {
  const damp = 1 - Math.exp(-dt * 9);
  travel = T.MathUtils.lerp(travel, moving ? 1 : 0, damp);
  const motion = motionScale();
  const aiming = aim && (trigger.state === "ready" || trigger.state === "fire");
  const recorder = freeAim.follow(yaw, pitch, dt, aiming, freeAimEnabled());
  yaw = recorder.aimYaw;
  pitch = recorder.aimPitch;
  const mount=vest.advance(player,recorder.yaw,recorder.pitch,dt,recorder.ads);
  const age = simTime - liveShotAt;
  // The weapon takes the impulse first. The chest-mounted camera follows a
  // fraction later, then settles independently of the authored bolt cycle.
  const snap = cameraImpulse * (-Math.expm1(-age*78)) * Math.exp(-age*23);
  const liftBack = burstLift * Math.exp(-age*6.8);
  const stride = Math.sin(walk * 2);
  // The footfalls occur at integer half-cycles. The short compression belongs
  // on the contact frame, with a slower lift as weight passes over the foot.
  const heel = Math.pow((Math.cos(walk*2)+1)*.5,5);
  const bob = (1-.92*stance.focus) * (
    travel * (.015*stride - .010*heel + .005) - vest.drop +
    Math.sin(simTime * 1.35) * 0.005);
  const lateral = (Math.sin(walk)*travel*.030 - mount.side)*motion;
  const sn=Math.sin(recorder.yaw), cs=Math.cos(recorder.yaw);
  bodyEye.set(
    player.x + cs*lateral - sn*mount.forward*motion,
    player.y + height + 1.55 - crouch * 0.51 + motion * (bob-.2*snap),
    player.z - sn*lateral - cs*mount.forward*motion,
  );
  actualLean = Math.abs(stance.lean) > .002 ? clearLean(bodyEye,recorder.yaw,stance.lean*.34,world) : 0;
  chestAnchor.copy(bodyEye);
  chestAnchor.y += motion*.2*snap;
  lampPose = vestLampPose(chestAnchor,recorder,mount,recorder.pitch);
  camera.position.copy(bodyEye);
  camera.position.x += cs * actualLean;
  camera.position.z -= sn * actualLean;
  // Combat uses the physical stance, independent of camera-only movement.
  bodyEye.set(player.x,bodyEye.y,player.z);
  camera.rotation.order = "YXZ";
  camera.rotation.set(
    recorder.pitch + motion * (.46*mount.pitch*(1-recorder.ads) + snap + liftBack + chestSpring.value * .057 + travel * (stride*.005-.004*heel)),
    recorder.yaw + motion * Math.sin(walk)*travel*.006,
    motion * (mount.roll + Math.sin(walk)*.011*travel - sway*.00045 + rollSpring.value*.018 - actualLean*.20 - .033*recorder.ads),
  );
  const inspect = keys.has("KeyI") && actionTarget();
  const fov = bodycamVerticalFov(false, camera.aspect) * (inspect && !aiming ? .94 : 1)*(1-.07*recorder.ads);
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
  rigPose.dt = dt;
  rigPose.moving = moving;
  rigPose.aim = aiming;
  rigPose.ads = recorder.ads;
  rigPose.phase = walk;
  rigPose.crouch = crouch;
  rigPose.sprint = moving && !aiming && crouch < .5 && paceOptions.sprint && !paceOptions.retreat;
  rigPose.bodyRise = motion * lift;
  rigPose.vestYaw = motion*mount.yaw;
  rigPose.vestPitch = motion*mount.pitch;
  rigPose.operating = radioHeld;
  rigPose.turn = sway;
  rigPose.tilt = tilt;
  rigPose.kick = kick;
  rigPose.yaw = recorder.yaw;
  rigPose.aimVector = setBeamDirection(aimVector, yaw, pitch);
  rigPose.torque = rollSpring.value;
  rigPose.focus = stance.focus;
  rigPose.strain = Math.max(1-stance.stamina, (100-armor)/100);
  rigPose.inspect = keys.has("KeyI");
  rigPose.cameraMotion = motion;
  rigPose.light = light;
  rigPose.dip = refill ? Math.sin(Math.PI * refill / LOADOUT[slot].refill) : 0;
  rig?.update(rigPose);
}
const muzzleContact = muzzleContactQuery();
const coverNormal = new T.Vector3(), coverThrough = new T.Vector3();
const reticleOrigin = new T.Vector3(), reticleBore = new T.Vector3(), reticlePoint = new T.Vector3();
const reticleCast = new T.Raycaster(), reticleHits = [], reticle = $(".cross");
function placeClassicReticle() {
  if (document.body.dataset.bodycamHud !== "1") return;
  const available = trigger.state === "ready" || trigger.state === "fire";
  reticle.style.opacity = available ? "1" : "0";
  if (!available) return;
  rig.projectShot(camera,reticleOrigin,reticleBore);
  let hit=muzzleContact(reticleOrigin,reticleBore,rig.barrelLength(),combatSurfaces);
  if (!hit) {
    reticleCast.set(reticleOrigin,reticleBore);
    reticleCast.near = .019;
    reticleCast.far = 12;
    reticleHits.length = 0;
    hit = reticleCast.intersectObjects(combatSurfaces(reticleCast),false,reticleHits)[0];
  }
  if (hit) reticlePoint.copy(hit.point);
  else reticlePoint.copy(reticleOrigin).addScaledVector(reticleBore,12);
  reticlePoint.project(camera);
  reticle.style.left = ((reticlePoint.x + 1)*50).toFixed(2)+"%";
  reticle.style.top = ((1 - reticlePoint.y)*50).toFixed(2)+"%";
}

const combatSurfaces = cast => world.nearbyWalls(cast);
function shoot() {
  const gun = LOADOUT[slot];
  if (!rounds) {
    inhibitTrigger();
    magazineStatus(.9);
    if (document.body.dataset.bodycamHud === "1") message("R　换弹", "R  Reload", 0.7);
    audio.tone(135, 75, 0.045, 0.07, "triangle");
    return;
  }
  rounds--;
  shots++;
  if (rounds <= 3) magazineStatus(.68);
  const shot = acceptedShot = rig.captureShot(camera,shots,simTime);
  const pulse=.80+Math.random()*.37;
  const contact = muzzleContact(shot.muzzle,shot.bore,rig.barrelLength(),combatSurfaces);
  shotDirection.copy(shot.bore);
  rig.shoot(pulse,shot);
  world.physics.shot(shot.muzzle, slot ? 1.45 : 1.08);
  audio.report(slot, shot.muzzle);
  kickShot(shoulderSpring, chestSpring, rollSpring, slot, rigPose.ads, true);
  flash.fire(shot.muzzle, slot, shot.bore,pulse);
  rig.eject(camera, world.ruin,shot);
  combat.muzzleSmoke(shot.muzzle,shot.bore,slot ? 1.12 : 0.76,contact);
  if (combat.resolveShot) combat.resolveShot(shot,gun,contact);
  else if (contact?.face) {
    coverNormal.copy(contact.face.normal).transformDirection(contact.object.matrixWorld);
    const surface = contact.object.userData.surface ?? "stone";
    world.physics.hit(contact.object,contact.point,shot.bore,1);
    world.ruin.trace(coverThrough.copy(contact.point).addScaledVector(shot.bore,-.025),
      contact.point.clone().addScaledVector(shot.bore,.005),audio);
    lamp.contactDebris(contact.point,coverNormal,surface);
    audio.surface(surface,contact.point);
  } else combat.launch(shot.muzzle,shot.bore,gun.speed);
  burstLift = Math.min(.055, burstLift*Math.exp(-(simTime-liveShotAt)*6.8) + (slot ? .025 : .012)*(1-.28*rigPose.ads));
  liveShotAt = shot.time;
  cameraImpulse = (slot ? .050 : .034) * (1-.28*rigPose.ads);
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
    ...bodycamBackendOptions(compatibleGraphics, new URLSearchParams(location.search)),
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
    buildSoloWorld(scene, renderer, interactions),
    createViewModel(renderer, particleMaps, true),
    audio.prepare().catch((e) => console.warn("声音预加载", e)),
  ]));
  world = loadedWorld;
  lamp.bindScene(world.nearbyWalls, maps);
  focusQuartersShadows(scene, world.playableShellBounds);
  audio.useIndoorAcoustics({
    doorOpening: () => world.doorOpening,
    ballast: world.ballast,
    zoneAt: ({ x, z, floorY }) => {
      const id = world.roomZoneAt({ x, y: floorY, z }).id;
      if (id === "duty_records_room") return "side-room";
      return ["stairwell_return", "stairwell", "upper_landing", "upper_duty_gallery"].includes(id)
        ? "stairwell" : "corridor";
    },
  });
  audio.bindInteractions(interactions, (event, mix) => {
    if (!captionToggle.checked || mode !== "play") return;
    const caption = interactionCaption(event, mix, english() ? "en" : "zh");
    if (!caption) return;
    captionHud.textContent = caption;
    captionUntil = performance.now() + Math.max(.85, mix.duration) * 1000;
  });
  const normal = new T.Vector3(), impactPoint = new T.Vector3();
  interactions.subscribe(event => {
    const { type, position, surface, intensity } = event;
    if (intensity > 0) {
      impactPoint.copy(position);
      if (type === "door-latch" || type === "door-slam") {
        const side = Math.sign(player.z - DOOR.z) || 1;
        impactPoint.z += side * DOOR.d * .5;
        lamp.contactDebris(impactPoint, normal.set(0, 0, side), surface);
      } else if (type === "ballast-arc" || (event.fx === "foot-contact" && intensity >= .76) ||
          (event.local && (event.fx === "splash" || event.fx === "dust"))) {
        lamp.contactDebris(impactPoint, normal.set(0, type === "ballast-arc" ? -1 : 1, 0), surface);
      }
    }
    combat?.hearInteraction(event, interactions);
  });
  prepareHouseRoutes();
  rig = loadedRig;
  combat = await boot.wait(createEncounter(scene, world, audio, maps, interactions));
  rig.setEnvironment(world.colliders, camera, world.nearbyWalls);
  // Compatibility with the Round 2 encounter during the hero runtime handoff.
  // The legacy presentation mutates head topology and spawns solid fragments.
  for (const actor of combat.units) {
    if (actor.damageArt) actor.damageArt.strike = () => {};
  }
  moveOptions.units = combat.units;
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
  perf.rendererBackend = backend;
  $("#backend").textContent = backend + " / r" + T.REVISION;
  $("#quality").addEventListener("change", resize);
  resize();
  reset();
  cameraPose(0);
  // Compile the same draws used by the first indoor firefight before entry.
  rig.projectShot(camera,worldMuzzle,shotDirection);
  rig.shoot(1,rig.captureShot(camera,0,simTime));
  lamp.update(lampPose.position,lampPose.yaw,lampPose.pitch,true,0);
  flash.fire(worldMuzzle,slot,shotDirection);
  combat.muzzleSmoke(worldMuzzle,shotDirection,1.12);
  combat.prepareImpactFrames(camera.position);
  scene.userData.warmBlood?.(camera);
  rig.eject(camera,world.ruin);
  world.ruin.update(0,0,audio,camera.position);
  await boot.wait(lens.compileWorld());
  await boot.wait(lens.compileForeground());
  pipeline.render();
  scene.userData.resetBlood?.();
  canvas.style.visibility = "hidden";
  // Compile the upper views with their gameplay visibility and render targets.
  // Draw each once so the first trip upstairs has live textures and shadow maps.
  const upperViews = [
    [[4.1, 1.5, 0], [4.1, RISE + 1.2, -4.4]],
    [[3.65, RISE - .2, -2.63], [3.9, RISE + 1.1, -4.6]],
    [[3.6, RISE, -3.72], [-2, RISE + 1.15, -4.18]],
    [[-3.28, RISE, -3.9], [-3.55, RISE + 1.15, 4]],
    [[RADIO.x + .55, RISE, RADIO.z], [-3.1, RISE + 1.2, -3]],
  ];
  for (const [[x, y, z], target] of upperViews) {
    camera.position.set(x, y + 1.55, z);
    camera.lookAt(...target);
    camera.updateMatrixWorld();
    world.updateShadows(simTime, true, { x, y, z });
    lamp.update(camera.position, camera.rotation.y, camera.rotation.x - .016, true, 0);
    await boot.wait(lens.compileWorld());
    pipeline.render();
  }
  const queue = renderer.backend.device?.queue;
  if (queue) await boot.wait(queue.onSubmittedWorkDone());
  else renderer.getContext().finish();
  reset();
  lamp.update(null,yaw,pitch,false,0);
  cameraPose(0);
  pipeline.render();
  canvas.style.removeProperty("visibility");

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
  perf.loadTimeMs = performance.now();
  document.body.dataset.solo = "";
  start.disabled = false;
  renderMenu();
  copy($("#mapbox header b"), "宿舍平面图", "Quarters floor plan");
  copy($("#plan"), "宿舍平面图", "Quarters floor plan", "ariaLabel");
  copy($("#channels"), "护甲", "Armor", "ariaLabel");
  copy($("#fire-key"), "左键 / F", "LMB / F");
  for (const [key,zh,en] of [["Shift","疾跑","Sprint"],["Space","跳跃","Jump"],["E","交互","Interact"],
    ["X","屏息听声","Hold breath"],["Q / E / V","侧探（V 在交互处向右）","Lean (V also leans right)"],
    ["Z + A / D","侧闪","Sidestep"],["I","近看","Inspect"],["B","步枪单发 / 连发","Rifle fire mode"]]) {
    const hint = document.createElement("span"), button = document.createElement("kbd"), label = document.createElement("span");
    button.textContent = key;
    copy(label,zh,en); hint.append(button," ",label); $("#controls").append(hint);
  }
  document.addEventListener("latchlight-language", () => {
    if (mapOpen) drawHouseMap($("#plan"), player, yaw, doorOpen, english());
  });
  const shouldDraw = menuFrames();
  function confirmHit(dead) {
    hits++;
    hitUntil = simTime + (dead ? .14 : .09);
    hitHud.dataset.finish = dead ? "1" : "0";
    if (dead) {
      eliminated++;
      updateMission();
    }
  }
  renderer.setAnimationLoop(() => {
    rig.scene.visible = mode === "play";
    const now = performance.now(),
      delta = Math.max(0, (now - last) / 1000),
      dt = Math.min(delta, 0.08);
    last = now;
    simTime += dt;
    if (noticeUntil && now > noticeUntil) {
      transitionHud.textContent = "";
      noticeUntil = 0;
    }
    if (mode === "play") {
      weaponTime += dt;
      elapsed += delta;
      const doorActors = [player];
      for (const unit of combat.units) {
        if (unit.hp > 0 && unit.root.visible) doorActors.push(unit.root.position);
      }
      world.updateDoor(dt, doorActors);
      if (cracked && world.physics.door.latched) {
        cracked = false;
        combat.closeDoor();
      }
      if (captionUntil && now > captionUntil) {
        captionHud.textContent = "";
        captionUntil = 0;
      }
      const duck = keys.has("KeyC");
      crouch += (Number(duck) - crouch) * (1 - Math.exp(-dt * 10));
      const completed = trigger.advance(weaponTime);
      if (trigger.state === "reload") refill = trigger.remainingUntil - weaponTime;
      else if (completed === "reload") {
        refill = 0;
        rounds = LOADOUT[slot].capacity;
        audio.latch();
        magazineStatus(.55);
      }
      if (drag && lockedFallback && !fallbackUsed && dragged < 5 && LOADOUT[slot].automatic &&
          trigger.automatic && weaponTime-pressedAt >= .145) {
        fallbackUsed = true;
        pullTrigger("mouse");
      }
      const listening = keys.has("KeyX") && grounded;
      const peek = Number(keys.has("KeyV") || (keys.has("KeyE") && !eInteracting)) - Number(keys.has("KeyQ"));
      const step = stance.advance(dt,listening,peek);
      const dx = Number(keys.has("KeyD")) - Number(keys.has("KeyA")),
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
      const length = Math.hypot(dx,dz) || 1;
      paceOptions.crouch = crouch > .5;
      paceOptions.aim = freeAim.ads > .5;
      paceOptions.sprint = keys.has("ShiftLeft") || keys.has("ShiftRight");
      paceOptions.retreat = dz > 0;
      paceOptions.listening = listening;
      const targetPace = tacticalPace(paceOptions);
      const speed = targetPace > 3 ? targetPace*(.74+.26*stance.stamina) : targetPace;
      const sin = Math.sin(yaw), cos = Math.cos(yaw);
      let moved = false;
      advanceJump(dt);
      contactPush.advance(dt,(x,z) => movePlayer(x,z,dt));
      if (step) movePlayer(step*cos,-step*sin,dt);
      const target = step ? 0 : speed/length;
      const displacement = gait.advance((dx*cos+dz*sin)*target,(-dx*sin+dz*cos)*target,
        dt, world.frictionAt?.(player), grounded, listening || !!step);
      const pace = Math.hypot(gait.velocity.x,gait.velocity.z);
      if (Math.abs(displacement.x)+Math.abs(displacement.z) > .00005) {
        const x = player.x, z = player.z;
        movePlayer(displacement.x,displacement.z,dt);
        gait.constrain(player.x-x,player.z-z);
        const dist = Math.hypot(player.x-x,player.z-z);
        moved = dist > 0.0001;
        const stride = strideLength(pace, crouch > 0.5);
        if (grounded) walk += (Math.PI * dist) / stride;
        if (grounded) stepAt += dist / stride;
        if (stepAt >= 1) {
          stepAt %= 1;
          playerFootstep(crouch > .5 ? .36 : pace > 3 ? 1.22 : .82,
            crouch > .5 ? .45 : pace > 3 ? 1.25 : .8);
        }
      }
      if (moved && grounded && paceOptions.sprint && speed > 2.5)
        stance.stamina = Math.max(0,stance.stamina-dt*.55);
      for (const axis of springs) axis.advance(dt);
      kick = shoulderSpring.value;

      sway *= Math.exp(-dt * 9);
      tilt *= Math.exp(-dt * 9);

      cameraPose(dt, moved && grounded);
      placeClassicReticle();
      if (trigger.take(weaponTime,LOADOUT[slot].interval,LOADOUT[slot].automatic)) shoot();
      audio.listener(camera.position.x, camera.position.z, camera.rotation.y, camera.position.y, {
        pitch: camera.rotation.x, roll: camera.rotation.z, floorY: player.y,
      });
      audio.setListenMode(listening);
      audio.setListenFocus(stance.focus);
      audio.motion(dt, moved && pace > 3, player.x, player.z, player.y);
      upstairsAmbience(audio.listening);
      combat.tick(dt,elapsed,camera.position,yaw,confirmHit,hurt,player,bodyEye);
      if (mode === "play") {
        damageTint = Math.max(0, damageTint - dt * 1.7);
        if (damageHud.style.opacity !== String(damageTint)) damageHud.style.opacity = damageTint;
        const stress = Math.max((1-stance.stamina)*.54, (100-armor)*.0045);
        exertion = T.MathUtils.damp(exertion, stress, 3, dt);
        const peripheral = String(Math.round(exertion*(.69+.22*Math.sin(simTime*(pace>3 ? 9 : 6)))*1000)/1000);
        if (exertionHud.style.opacity !== peripheral) exertionHud.style.opacity = peripheral;
        if (magUntil && simTime >= magUntil) {
          magUntil = 0;
          delete magHud.dataset.show;
        }
        if (radioHeld && actionTarget() !== "radio") releaseRadio();
        const receiving = radioHeld && keys.has("KeyE");
        tuning = receiving ? tuning + dt : 0;
        if (now >= nextHUD) {
          nextHUD = now + 90;
          clockHud.textContent = clock(elapsed);
          updateRounds();
          updateMission();
          updatePlace();
          const target = actionTarget();
          const prompt = keys.has("KeyI") && target === "door" ? crackDoorCopy :
            keys.has("KeyI") && inspectCopy[target] ? inspectCopy[target] :
            target === "close-door" ? closeDoorCopy : target === "door" && cracked ? openCrackedCopy :
              quartersPrompt(target, armor, tuning);
          copy(promptHud,...prompt);
          if (mapOpen) drawHouseMap($("#plan"), player, yaw, doorOpen, english());
        }
        if (tuning >= 1.8) finish();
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
    hitHud.style.opacity = hitUntil > simTime ? "1" : "0";
    if (mode === "play") {
      world.updateShadows(simTime,false,player);
      world.ruin.update(dt, elapsed, audio, camera.position);
      const level = world.ballastLevel();
      if (level !== ballastLevel) {
        ballastLevel = level;
        interactions.emitInteraction({
          type: "ballast-hum", surface: "metal", position: world.ballast,
          floorY: world.ballast.floorY, intensity: level,
        });
      }
    }
    lamp.update(mode === "play" ? lampPose.position : null,lampPose.yaw,lampPose.pitch,lampOn,simTime);
    flash.update(dt);
    seed.value = Math.floor(simTime * 23) % 300;
    const sceneMoving = mode === "play" || (mode === "fail" && damageTint > 0);
    if (!shouldDraw(now, sceneMoving, document.hidden)) return;
    if(mode==="play") resolution.sample(delta);
    const renderStart = perf.frameObserver ? performance.now() : 0;
    pipeline.render();
    if (mode === "play") {
      const render = renderer.info?.render;
      samplePerf(delta*1000,render?.drawCalls ?? 0);
      perf.frameObserver?.({ deltaMs:delta*1000, submitMs:performance.now()-renderStart,
        updateMs:renderStart-now, drawCalls:render?.drawCalls, triangles:render?.triangles,
        width:canvas.width, height:canvas.height, shots, hits, weaponState:trigger.state });
    }
  });
}
run().catch(error => {
  state("error");
  showStartupFailure(startupStage, error);
});
