import { roomArrival } from "./arrival-presence.js";
import { endRoomLoading, roomLoadingStage, loadRoomAssetBatch } from "./room-loading.js";
import { canOrderPartner } from "./partner-order.js";
import { railPhoneRole } from "./yard-line-prompt.js";
import { YARD_PHONES } from "./yard.js";
import { bindRunJournal } from "./run-journal.js";
import { menuFrames } from "./menu-frames.js";
import { lookScale, motionScale } from "./camera-preferences.js";
import { englishHud } from "./hud-english.js";
import { roomEnglish } from "./room-english.js";
import { english, copy } from "./locale.js";
import { bindSoundCaptions } from "./sound-captions.js";
import { shiftNotes, supplyRoute } from "./shift-log.js";
import { compatibleGraphics, monitorStartupDevice, onSessionDeviceLoss, showSessionDeviceLoss, showStartupFailure } from "./startup.js";
import { shotCadence } from "./remote-fire.js";
import { vestContact } from "./field-repair.js";
import { assignedPress } from "./dispatch.js";
import { rescueContact, rescueLift, rescuePercent } from "./rescue.js";
import { trialRecord, downloadTrial } from "./trial-record.js";
import { applyQuality, qualityUrl } from "./quality.js";
import { GENERATOR, drawerBeat } from "./chapter.js";
import { landingSeat } from "./landing-register.js";
import { TERMINAL } from "./route.js";
import { handoffCount, repairedArmor } from "./safehouse.js";
import { powerAge } from "./factory-power.js";
import { prepareRoomGraphics } from "./room-graphics.js";
import { inspectionLamp } from "./inspection-lamp.js";
import { eyeHeight } from "./stance.js";
import * as T from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { buildWorld } from "./world.js";
import { createViewModel } from "./viewmodel.js";
import { createAvatar } from "./avatar.js";
import { createParticles, loadParticles } from "./particles.js";
import { createLens } from "./lens.js";
import { pendingExit } from "./seat-exit.js";
import { FieldAudio, strideLength } from "./audio.js";
import { LOADOUT } from "./loadout.js";
import { areaName } from "./annex.js";
import { renderMap } from "./map.js";
import { callText, callTarget } from "./squad-radio.js";
import { mapGuide, mapArea, taskMarker, guideFocus, reportedGate } from "./wayfinding.js";
import { createImpactMarks } from "./impact-marks.js";
import { shotLight, fillAt } from "./lighting.js";
import { spring, presentShot, feelSwipe } from "./kick.js";

const coop = new URLSearchParams(location.search).has("coop");
const roomTitle = coop ? "断电厂区 · 合作战役" : "局域网双人对战";
const hudText = value => english() ? englishHud(value) : value;
const roomText = value => english() ? roomEnglish(value) : value;
let campaign;
const $ = (s) => document.querySelector(s),
  canvas = $("#world"),
  start = $("#start"),
  leave = $("#lan-entry");
const captions = coop ? bindSoundCaptions($("#caption-option"), $("#creature-caption"), $("#locator-caption"), hudText) : null;
let trial = null, sceneReadyMs = 0;
if (coop) {
  let storage;
  try { storage = window.sessionStorage; } catch { /* Memory-only recording is available. */ }
  trial = trialRecord(storage);
  const button = $("#export-trial");
  button.hidden = !trial.available;
  button.onclick = () => downloadTrial(trial);
}
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(76, 1, 0.055, 70),
  audio = new FieldAudio();
const rescueMeter = $("#rescue-meter");
const pullPoint = new T.Vector3();
const stockPoints = [new T.Vector3(), new T.Vector3()];
function captionTake(event, point) {
  return (seconds, delay) => captions.follow(event, () => audio.voicePlacement(point, event.kind), seconds, delay);
}
function crewWorkHeading(player, pumpWork, phoneRole) {
  const point = stockPoints[player.id];
  const handle = phoneRole ? campaign.lineHandPoint(phoneRole, point) : pumpWork ? campaign.pumpHandPoint(pumpWork, point) : campaign.stockHandle(player.id, point);
  return Math.atan2(handle.x-player.x,handle.z-player.z);
}
function drawerSound(previous, player) {
  const beat = drawerBeat(previous, player);
  if (beat) audio.drawerContact(campaign.stockHandle(player.id,stockPoints[player.id]),beat);
}
const shoulder = spring(20, 13),
  chest = spring(15, 9),
  roll = spring(22, 13);
const ownLamp = inspectionLamp(scene),
  partnerLamp = inspectionLamp(scene, true),
  partnerMount = new T.Vector3();
const flash = shotLight(scene),
  remoteFlash = shotLight(scene),
  worldMuzzle = new T.Vector3(),
  shotDirection = new T.Vector3();
const settleDroppedFilter = shot => {
  if (shot.event.gear) campaign?.settleFilter(shot.event.gear);
};
const remoteFire = shotCadence(settleDroppedFilter);
const localFire = shotCadence(settleDroppedFilter);
function queuedFilter(id) {
  const matching = shot => shot.event.gear?.material === "glass" && shot.event.gear.infectedId === id;
  return remoteFire.contains(matching) || localFire.contains(matching);
}
let presentedShots = 0;
const keys = new Set(),
  eye = new T.Vector3(-0.25, 1.6, 3.9),
  peerPos = new T.Vector3(),
  temp = new T.Vector3();
let socket,
  renderer,
  world,
  rig,
  avatar,
  workSleeve,
  fx,
  marks,
  lens,
  seat = null,
  self = null,
  peer = null,
  arrivingPartner = null,
  connected = false,
  paused = false,
  ready = false;
let seq = 0,
  serverTime = 0,
  snapshotArrival = 0,
  controlsHeldForLink = false,
  nextViewProbe = 0,
  pendingViewProbe = 0,
  startTime = 0,
  yaw = 0,
  pitch = 0,
  trigger = false,
  aim = false,
  mapOpen = false,
  phase = 0,
  rising = 0,
  riseFrom = 0.34,
  steps = 0,
  remoteSteps = 0,
  remoteFoot = 0,
  last = 0,
  clock = 0,
  hit = 0,
  tint = 0,
  sway = 0,
  notice = "",
  noticeUntil = 0,
  shiftNotice = false,
  rescueInterruptedUntil = 0,
  pose = null;
let following = null;
const followControl = $("#map-follow"), followLabel = followControl.querySelector("span");
let mapFocus = "auto",
  guideKey = "",
  guide = null;
const notes = $("#map-notes");
const shiftCopy = $("#map-shift-copy"), drawerNumber = $("#map-drawer");
copy($("#map-shift-stores"), shiftNotes.stores, "Spares are on the receiving cart. Use the drawer with your worker number.");
copy($("#map-shift-bell"), shiftNotes.bell, "Ring the bell and the footsteps in Receiving head for the door.");
let unreadShiftRoute = false;
let incomingCall = null, ownCall = null, routeCall = null, hazard = null;
function showCalls(calls) {
  incomingCall = calls.find((c) => c.sender !== seat) ?? null;
  ownCall = calls.find((c) => c.sender === seat) ?? null;
  routeCall = incomingCall?.type === "response" ? null : incomingCall;
  const reported = reportedGate(calls);
  hazard = callTarget(reported);
  const plan = $("#plan");
  if (reported) {
    plan.dataset.hazardGate = String(reported.gate);
    plan.setAttribute("aria-description", hudText(hazard.label));
  } else if (plan.hasAttribute("data-hazard-gate")) {
    delete plan.dataset.hazardGate;
    plan.removeAttribute("aria-description");
  }
  const ticketCall = incomingCall?.type === "ticket";
  const response = incomingCall?.ack
    ? (ticketCall ? "　已接单" : "　已回应")
    : self.hp ? (ticketCall ? "　F 接单" : "　F 回应") : "";
  const incoming = incomingCall
    ? "搭档 · " +
      (incomingCall.type === "response" ? "" : mapArea(incomingCall) + "　") +
      (incomingCall.automatic ? "倒地报警 · 需要救援" : callText(incomingCall.type, incomingCall.gate, incomingCall.ticket)) +
      response
    : "";
  const outgoing = ownCall
    ? (ownCall.automatic ? "倒地信标已启动" : "你 · " + callText(ownCall.type, ownCall.gate, ownCall.ticket)) + (ownCall.ack ? "　搭档已回应" : ownCall.automatic ? "" : "　已呼叫")
    : "";
  for (const [id, value] of [
    ["#radio-in", incoming],
    ["#radio-out", outgoing],
  ]) {
    const line = $(id);
    showText(line, value);
  }
  const supply = supplyRoute(campaign.state, self);
  if (!supply) {
    unreadShiftRoute = false;
    if (mapFocus === "supplies") mapFocus = "auto";
    if (following === "supplies") following = null;
  }
  const choices = "切换任务 / 搭档" + (routeCall ? " / 呼叫" : "") + (supply ? " / 补给" : "");
  showText($("#map-choices"), choices);
  if (!routeCall && mapFocus === "radio") mapFocus = "auto";
}
copy($("#menu-key-action"), "菜单", "Menu");
if (coop) {
  const help = document.createElement("span");
  for (const [key, zh, en] of [["E","互动 / 按住救援","Interact / hold to revive"],["Q","呼叫搭档","Call partner"],["F","回应","Answer"],["B","递步枪备弹","Share rifle ammo"]]) {
    const kbd = document.createElement("kbd"), label = document.createElement("span");
    kbd.textContent = key;
    help.append(kbd, " ", label, "　");
    copy(label, zh, en);
  }
  $("#controls").append(help);
}
notes.hidden = !coop;
if (coop) $("#mapbox").classList.add("coop-plan");
const invites = $("#room-invite");
copy(document, "局域网双人 · Latchlight", "LAN Multiplayer · Latchlight", "title");
$("#subtitle").textContent = coop ? "BLACKOUT / CO-OP" : "LAN DUEL";
copy($("#title"), roomTitle, coop ? "Blackout Campaign" : "LAN Versus");
leave.hidden = true;
copy($("#description"), coop
  ? "与搭档在断电厂区会合。打开地图可查看本章目标。"
  : "两人进入房间后开局。倒地 3 秒后复活。",
  coop ? "Meet your partner in the darkened factory. The map shows your chapter objective."
    : "The match starts when both players join. Respawn takes three seconds.");
$("#reset").hidden = false;
copy($("#reset"), "模式选择", "Choose mode");
$("#reset").onclick = () => location.assign(qualityUrl("/?menu=1"));
$("#controls").hidden = false;
$("#sound").hidden = false;
$("#sound").onclick = (e) => {
  const on = audio.toggle();
  copy(e.currentTarget, on ? "声音 开" : "声音 关", on ? "Sound on" : "Sound off");
  e.currentTarget.setAttribute("aria-pressed", String(on));
};
function tell(s, duration = 1, aboutShiftLog = false) {
  notice = s;
  shiftNotice = aboutShiftLog;
  noticeUntil = performance.now() + duration * 1000;
}
// The first press belongs to camera capture, including when the browser declines it.
let mouseMode = "idle",
  captureAttempt = 0,
  showMouseHint = true;
function resetMouse() {
  captureAttempt++;
  showMouseHint = true;
  mouseMode = "idle";
}
function useDrag(attempt) {
  if (attempt !== captureAttempt || mouseMode !== "pending") return;
  if (!active()) {
    resetMouse();
    return;
  }
  mouseMode = "drag";
  tell("按住右键拖动转向 · 左键射击", 5);
}
function takeCamera() {
  if (mouseMode !== "idle" || !active()) return;
  const attempt = ++captureAttempt;
  mouseMode = "pending";
  try {
    if (!canvas.requestPointerLock) useDrag(attempt);
    else canvas.requestPointerLock()?.catch(() => useDrag(attempt));
  } catch {
    useDrag(attempt);
  }
}
// A working uplink can otherwise keep sending held keys after this player's view has frozen.
const lateRoomFrameMs = 400;
function holdForLateFrame(now = performance.now()) {
  if (!controlsHeldForLink && coop && connected && peer && !paused && !waiting &&
      !document.hidden && !campaign?.finished && now - snapshotArrival > lateRoomFrameMs) {
    controlsHeldForLink = true;
    keys.clear();
    aim = trigger = false;
    localFire.clear();
    remoteFire.clear();
  }
  return controlsHeldForLink;
}
function send(kind, extra = {}) {
  if (socket?.readyState !== WebSocket.OPEN || !self) return;
  if (holdForLateFrame()) {
    if (kind !== "input") return;
    extra = { dx: 0, dz: 0, yaw, pitch };
  }
  socket.send(JSON.stringify({
    kind,
    life: self.life,
    seq: ++seq,
    ...(coop && (kind === "shot" || kind === "input") ? { viewTime: campaign?.viewTime } : {}),
    ...extra,
  }));
}
const roomSocketUrl =
  (location.protocol === "https:" ? "wss://" : "ws://") +
  location.host +
  (coop ? "/coop" : "/duel");
const cancelSeat = coop ? pendingExit(roomSocketUrl) : null;
const sessionKey = "latchlight-squad-seat";
let token = null,
  binding = 0,
  attempt = null,
  retryTimer = null,
  retryUntil = 0,
  onlineDuringJoin = false,
  graceMs = 60000,
  pageAway = false,
  waiting = null,
  companion = null,
  partnerHold = null,
  partnerSessionEnded = false;
if (coop) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(sessionKey));
    token = saved?.token ?? null;
    binding = saved?.binding ?? 0;
    attempt = saved?.attempt ?? null;
    if (token && Number.isFinite(saved.retryUntil)) retryUntil = saved.retryUntil;
    if (token && Number.isFinite(saved.graceMs) && saved.graceMs > 0) graceMs = saved.graceMs;
  } catch {
    /* In-memory reconnect is still available. */
  }
}
function remember(value, revision = 0, pending = null) {
  attempt = pending;
  binding = revision;
  token = value;
  if (!value) retryUntil = 0;
  try {
    if (value)
      sessionStorage.setItem(
        sessionKey,
        JSON.stringify({ token: value, binding, attempt, retryUntil, graceMs }),
      );
    else sessionStorage.removeItem(sessionKey);
  } catch {
    /* Storage can be unavailable in private sessions. */
  }
}
function beginResumeWindow() {
  if (!token || retryUntil) return;
  retryUntil = Date.now() + graceMs;
  remember(token, binding, attempt);
}
function recoveryNotice() {
  const seconds = Math.max(0, Math.ceil((retryUntil - Date.now()) / 1000));
  const stopped = retryUntil && !seconds;
  showText($("#title"), stopped ? "暂时连不上房主" : "正在恢复原席位");
  showText($("#description"), (stopped
    ? "本机自动重试已结束。回到房主所在的局域网后，按「重试原席位」向房主核对。"
    : (seconds ? "本机还会自动重试 " + seconds + " 秒。" : "正在向房主核对原席位。") +
      "恢复网络后回到此标签页。房主仍保留席位时会回到当前任务。"));
}
function scheduleResume() {
  clearTimeout(retryTimer);
  if (!token || pageAway || Date.now() >= retryUntil) return;
  retryTimer = setTimeout(() => {
    if (!connected && !socket && token && !pageAway && Date.now() < retryUntil) connect();
  }, 850);
}
function active() {
  return !!(
    connected &&
    !waiting &&
    !paused &&
    !campaign?.finished &&
    self &&
    (self.hp || coop) &&
    peer
  );
}
function input() {
  const on = active();
  const standing = on && !!self.hp;
  send("input", {
    dx: on ? +keys.has("KeyD") - +keys.has("KeyA") : 0,
    dz: on ? +keys.has("KeyS") - +keys.has("KeyW") : 0,
    crouch: standing && keys.has("KeyC"),
    sprint: standing && (keys.has("ShiftLeft") || keys.has("ShiftRight")),
    aim: standing && aim,
    trigger: standing && trigger,
    use: standing && keys.has("KeyE"),
    patch: standing && keys.has("KeyH"),
    patchOther: standing && keys.has("KeyX"),
    yaw,
    pitch,
  });
}
function clearInput() {
  keys.clear();
  aim = trigger = mapOpen = false;
  $("#mapbox").hidden = true;
  input();
}
for (const button of document.querySelectorAll("[data-kit]"))
  button.onclick = () =>
    send("choose-start", {
      pick: Number(button.dataset.kit),
      epoch: campaign.state.epoch,
    });
$("#yard-continue").onclick = () => {
  const state = campaign?.state;
  if (state?.chapter === 2 && state.stage === "won" && !waiting)
    send(state.yardVotes?.includes(seat) ? "cancel-ready" : "yard-vote", {epoch:state.epoch});
};
$("#save-again").onclick = () =>
  send("save-again", { epoch: campaign.state.epoch });
const updateRunJournal = bindRunJournal($("#run-journal"));
function showReport(report) {
  const currentPage = updateRunJournal(report ? campaign.state : null, seat, english(), !!waiting);
  const panel = $("#chapter-report");
  panel.hidden = !report;
  const log = $("#recorder-log");
  log.hidden = report?.chapter !== 2 || !report.crew.some((p) => p.role);
  if (log.hidden && !(waiting && campaign?.state?.stage === "won")) log.open = false;
  if (!report) return;
  $("#chapter-report-title").textContent = currentPage.title;
  $("#chapter-elapsed").textContent = currentPage.elapsed;
  const heads = panel.querySelectorAll("thead th");
  currentPage.headers.forEach((text, i) => { heads[i].textContent = text; });
  const body = panel.querySelector("tbody");
  body.replaceChildren();
  for (const [label, ...values] of currentPage.rows) {
    const row = body.insertRow(),
      head = document.createElement("th");
    head.scope = "row";
    head.textContent = label;
    row.append(head);
    for (const value of values) row.insertCell().textContent = value;
  }
}
for (const button of document.querySelectorAll("[data-give]"))
  button.onclick = () =>
    send("handoff", {
      epoch: campaign.state.epoch,
      amount: Number(button.dataset.amount),
      item: button.dataset.give,
    });
const benchButtons = [...document.querySelectorAll("[data-repair]")];
for (const button of benchButtons) {
  button.onclick = () => send("bench-repair", {
    epoch: campaign.state.epoch,
    target: Number(button.dataset.target),
    armor: Number(button.dataset.armor),
    packs: Number(button.dataset.packs),
  });
}
function showBench(state) {
  const receipt = state.benchRepair;
  const damaged = self.hp < 100 || peer.hp < 100;
  const panel = $("#bench-repair");
  panel.hidden = !damaged && !receipt;
  if (panel.hidden) return;
  const cost = $("#bench-cost");
  cost.hidden = !damaged;
  cost.textContent = roomText(state.votes.length
    ? "已准备的队员撤回准备后，可继续修补。"
    : self.patches ? "每次修补消耗你的 1 个修补包。" : "你的修补包已用完。");
  for (const button of benchButtons) {
    const mine = button.dataset.repair === "self";
    const target = mine ? self : peer;
    button.hidden = target.hp >= 100;
    button.disabled = !!state.votes.length || self.patches < 1 || button.hidden;
    button.dataset.target = String(target.id);
    button.dataset.armor = String(target.hp);
    button.dataset.packs = String(self.patches);
    button.textContent = roomText((mine ? "修自己的护甲" : "修搭档的护甲") + "　" + target.hp + " → " + repairedArmor(target.hp));
  }
  const action = receipt?.donor === seat
    ? receipt.target === seat ? "你修补了自己的护甲" : "你为搭档修补了护甲"
    : receipt?.target === seat ? "搭档为你修补了护甲" : "搭档修补了自己的护甲";
  $("#bench-receipt").textContent = roomText(receipt ? action + "　" + receipt.before + " → " + receipt.after : "");
}
function showStock(state) {
  const panel = $("#crew-stock");
  panel.hidden = !(
    connected &&
    peer &&
    !waiting &&
    state?.stage === "safehouse"
  );
  if (panel.hidden) return;
  showBench(state);
  const body = panel.querySelector("tbody");
  body.replaceChildren();
  for (const p of [self, peer]) {
    const row = body.insertRow(),
      head = document.createElement("th");
    head.scope = "row";
    head.textContent = roomText(p === self ? "你" : "搭档");
    row.append(head);
    for (const value of [
      p.hp,
      p.reserve[1],
      p.patches,
      state.votes.includes(p.id) ? "已准备" : "整备中",
    ])
      row.insertCell().textContent = roomText(value);
  }
  for (const button of panel.querySelectorAll("[data-give]")) {
    const item = button.dataset.give,
      n = handoffCount(item, self, peer);
    button.dataset.amount = String(n);
    button.disabled = state.votes.length > 0 || !n;
    button.textContent =
      roomText(item === "patch"
        ? "递给搭档 1 个修补包"
        : n
          ? "递给搭档 " + n + " 发备弹"
          : "递给搭档备弹");
  }
  $("#stock-status").textContent = roomText(state.votes.includes(seat)
    ? "等待搭档准备"
    : state.votes.length
      ? "搭档已准备"
      : "");
}
function savedView() {
  const state = campaign?.state,
    picking = !!(connected && peer && !waiting && state?.stage === "departure");
  showStock(state);
  $("#saved-crew").hidden = !picking;
  const report = connected && peer && !waiting ? state?.report : null;
  showReport(report);
  const yardButton = $("#yard-continue");
  yardButton.hidden = !(report && state.chapter === 2 && state.stage === "won");
  if (!yardButton.hidden) {
    const voted = state.yardVotes?.includes(seat) ?? false;
    yardButton.textContent = roomText(voted ? "撤回编组场选择" : "继续去编组场");
    yardButton.setAttribute("aria-pressed",String(voted));
  }
  const rematch = $("#rematch-status");
  const ending = report && (state.stage === "won" || state.stage === "lost");
  rematch.hidden = !ending;
  showText(rematch, !ending ? "" :
    state.yardVotes?.includes(seat) ? (state.votes.length ? "你要去编组场，搭档选择了重开。请统一选择。" : "已选择编组场，等待搭档。") :
    state.yardVotes?.length ? (state.votes.includes(seat) ? "你选择了重开，搭档要去编组场。请统一选择。" : "搭档想去编组场，等你确认。") :
    state.chapter === 3 && state.stage === "lost" && !state.votes.length ? "两人确认后从编组场货梯重试。" : state.votes.includes(seat) ? "你已准备，等待搭档。"
    : state.votes.length ? "搭档已准备，等你确认。" : "两人确认后" +
      (state.stage === "lost" && state.chapter === 2 ? "从安全屋重试。" : "从第一章重新出发。"));
  $("#controls").hidden = picking || !!report || !!waiting || (!connected && !!token);
  if (report) invites.hidden = true;
  const yardCheckpoint = state?.chapter === 3;
  const checkpoint = state?.stage === "safehouse" || yardCheckpoint;
  const failed = connected && !waiting && checkpoint && state.saveResult === "failed";
  $("#save-again").hidden = !failed;
  const saved = checkpoint && state.saveResult === "saved";
  const success = yardCheckpoint ? "已保存到房主电脑。下次开房可以从编组场货梯继续。"
    : "已保存到房主电脑。下次开房可以从安全屋继续。";
  const warning = yardCheckpoint && failed && state.saveWarning === "安全屋仅保存在本场。请检查房主磁盘空间和写入权限。"
    ? "编组场入口存档未写入。请检查房主磁盘空间和写入权限，再重试保存。"
    : state?.saveWarning;
  const note = connected && !waiting && (warning || (saved ? success : ""));
  $("#save-note").textContent = roomText(note || "");
  $("#save-note").hidden = !note;
  if (!picking) return;
  invites.hidden = true;
  const { crew, choices, savedAt, recovered } = state.departure;
  const mine = choices[seat],
    other = choices[1 - seat];
  $("#title").textContent = roomText("从哪里出发？");
  const date = new Date(savedAt).toLocaleString(english() ? "en-US" : "zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  $("#description").textContent =
    roomText((recovered ? "主存档无法读取，已恢复备用存档。" : "") +
    "二层安全屋保存于 " + date + "。各选一套装备，一起进入第二章。");
  if (state.departure.chapter === 3) {
    const fallback = recovered ? roomText("已恢复备用存档。") + " " : "";
    $("#description").textContent = fallback + (english()
      ? "Freight lift checkpoint saved " + date + ". Choose separate kits to enter the marshalling yard."
      : "货梯存档保存于 " + date + "。各选一套装备，进入夜班编组场。");
  }
  for (const button of document.querySelectorAll("[data-kit]")) {
    const id = Number(button.dataset.kit),
      kit = crew[id];
    button.setAttribute("aria-pressed", String(mine === id));
    button.replaceChildren();
    const title = document.createElement("strong"),
      detail = document.createElement("span");
    title.textContent =
      roomText("上次的 " +
      (id + 1) +
      " 号装备" +
      (mine === id ? " · 你已选" : "") +
      (other === id ? " · 搭档已选" : ""));
    detail.textContent =
      roomText("护甲 " +
      kit.hp +
      "　击倒 " +
      kit.kills +
      "　" +
      LOADOUT[kit.slot].name +
      "　弹匣 " +
      kit.ammo[kit.slot] +
      " / 备弹 " +
      kit.reserve[kit.slot] +
      "　修补包 " +
      kit.patches +
      (kit.lamp ? "　肩灯开" : "　肩灯关"));
    button.append(title, detail);
  }
  const label = (v) => (v === "new" ? "从第一章开始" : v + 1 + " 号装备");
  $("#save-note").hidden = false;
  $("#save-note").textContent =
    roomText(mine === null && other === null
      ? "也可以两人都选从第一章开始，旧档会保留至下次保存。"
      : mine === other
        ? "两人选中了同一套装备，其中一人可改选。"
        : mine !== null && other !== null
          ? "你选了" +
            label(mine) +
            "，搭档选了" +
            label(other) +
            "。可以改选。"
          : mine !== null
            ? "你选了" + label(mine) + "，正在等搭档选择。"
            : "搭档选了" + label(other) + "，请作选择。");
  start.textContent = roomText(mine === "new" ? "已选从第一章开始" : "从第一章开始");
  start.disabled = false;
}
$("#companion-start").onclick = () => {
  if (coop && self && connected && !peer && !waiting) send("add-partner");
};
function partnerOrderAvailable() {
  return coop && connected && !waiting && !!peer && companion === peer.id &&
    canOrderPartner(campaign?.state, self, peer);
}
function view() {
  if (trial) $("#export-trial").hidden = !trial.available;
  const playing = !!(
    peer &&
    connected &&
    !waiting &&
    !paused &&
    !campaign?.finished
  );
  if (!playing) {
    captions?.clear();
    renderRescueMeter(0);
  }
  document.body.dataset.mode = playing ? "play" : ready ? "ready" : "boot";
  const recovering = !!waiting || (!connected && !!token);
  $("#card").toggleAttribute("data-recovery", recovering);
  if (recovering) $("#transition").textContent = roomText("");
  invites.hidden = playing;
  $("#companion-start").hidden = !(coop && connected && self && !peer && !waiting);
  start.hidden = connected && !peer;
  start.disabled = !ready || socket?.readyState === WebSocket.CONNECTING;
  leave.hidden = !connected && !token;
  copy(leave, "离开房间", "Leave room");
  $("#reset").hidden = connected || recovering;
  if (connected) {
    copy($("#title"), peer ? "对战进行中" : "等待第二位玩家", peer ? "Match in progress" : "Waiting for a partner");
    copy($("#description"), peer
      ? "菜单打开时，对局仍在继续。"
      : partnerSessionEnded
        ? "上一场双人战役已经结束。让搭档用下方地址重新加入，两人可以再次组队。"
        : "让对方用同一局域网的电脑打开下方地址，再点「进入房间」。", peer ? "The match continues while the menu is open." : partnerSessionEnded ? "The previous session has ended. Share the address below to team up again." : "Ask your partner to open the address below on the same local network and choose Join room.");
    if (coop && !peer && !waiting) copy($("#description"),
      "邀请朋友打开下方地址，或先与电脑搭档出发。朋友稍后可以从搭档所在的位置接手。",
      "Invite a friend using the address below, or start with an AI partner. A friend can take over the partner’s place during play.");
    if (!peer && !waiting && arrivingPartner === "loading")
      copy($("#description"), "搭档已打开房间，正在载入场景。", "Your partner opened the room and is loading the scene.");
    if (!peer && !waiting && arrivingPartner === "ready")
      copy($("#description"), "搭档已载入场景，等待对方点击「进入房间」。", "Your partner has loaded the scene. Waiting for them to choose Join room.");
    if (coop && peer && companion === peer.id && !campaign.finished) copy($("#description"),
      "电脑搭档会随你行动。朋友打开下方地址即可接手，菜单打开时战役继续。",
      "Your AI partner follows you. A friend can take over using the address below. The campaign continues while this menu is open.");
    if (partnerOrderAvailable()) copy($("#description"),
      partnerHold ? "电脑搭档正在原地守候。回到战役按 T 让它跟上。" : "第一章搜寻期间，回到战役按 T 让电脑搭档原地守候，再按 T 让它跟上。搭档会优先救援。",
      partnerHold ? "Your AI partner is holding position. Resume and press T to call them back." : "During the Chapter 1 search, resume and press T to have your AI partner hold position. Press T again to regroup. Reviving you takes priority.");
    copy(start, coop ? "返回战役" : "返回对战", coop ? "Resume campaign" : "Resume match");
    if (coop && peer) {
      $("#title").textContent =
        roomText(campaign.state.stage === "safehouse"
          ? "第一章完成 · 安全屋"
          : campaign.finished
            ? campaign.state.stage === "won"
              ? "小队撤离成功"
              : "小队失联"
            : "战役进行中");
      if (campaign.finished) {
        const voted = campaign.state.votes.includes(seat);
        $("#description").textContent = roomText("两位玩家均准备后，重新进入厂区。");
        start.textContent = roomText(voted ? "撤回准备" : "准备再来一局");
        if (campaign.state.stage === "safehouse") {
          $("#description").textContent =
            roomText("两人准备后前往备件库取回记录箱，再到转运厅交接。出发前可以分配随身物资。");
          start.textContent = roomText(voted ? "撤回准备" : "出发 · 第二章");
        } else if (
          campaign.state.stage === "lost" &&
          campaign.state.chapter === 2
        ) {
          $("#description").textContent =
            roomText("小队失联。两人确认后，从二层安全屋恢复本章出发时的物资。");
          if (!voted) start.textContent = roomText("从安全屋重试");
        }
        if (campaign.state.stage === "won") {
          $("#description").textContent = roomText(campaign.state.chapter === 3
            ? "两人已在厂门外会合，夜班行动结束。"
            : "记录箱已移交。货梯到站，下一段要穿过露天编组场。");
          if (campaign.state.chapter === 3) $("#title").textContent = roomText("全队抵达集合门");
        }
        if (campaign.state.chapter === 3 && campaign.state.stage === "lost" && !voted)
          start.textContent = roomText("从编组场货梯重试");
        if (campaign.state.stage === "lost" && campaign.state.report) {
          const phase = {
            yard: "前往编组场集合门途中",
            search: "维修车间启动前",
            hold: "发电机守点期间",
            extract: "前往安全屋途中",
            recover: "寻找记录箱时",
            deliver: "运送记录箱途中",
            egress: "前往货梯途中",
          }[campaign.state.report.lastStage];
          $("#description").textContent =
            roomText((phase ?? "行动中") +
            "两人均已倒地。");
        }
      }
    }
    if (waiting) {
      copy($("#title"), "等待搭档重连", "Waiting for your partner to reconnect");
      $("#description").textContent =
        roomText("战役已暂停，原席位还保留 " + waiting.seconds + " 秒。请搭档恢复网络后回到原来的游戏标签页。");
      start.hidden = true;
      invites.hidden = true;
    }
  } else {
    if (coop && token) {
      invites.hidden = true;
      recoveryNotice();
      copy(start, "重试原席位", "Rejoin my seat");
      savedView();
      return;
    }
    copy(start, "进入房间", "Join room");
    copy($("#title"), roomTitle, coop ? "Blackout Campaign" : "LAN Versus");
  }
  savedView();
}
document.addEventListener("latchlight-language", () => {
  if (ready || connected) { guideKey = ""; view(); }
});
function pause() {
  if (!peer || !connected || paused || waiting || campaign?.finished) return;
  paused = true;
  remoteFire.clear();
  localFire.clear();
  trial?.event("打开菜单");
  resetMouse();
  clearInput();
  if (document.pointerLockElement) document.exitPointerLock();
  audio.active(false);
  view();
}
function detach(reason) {
  arrivingPartner = null;
  unreadShiftRoute = false;
  shiftCopy.hidden = true;
  remoteFire.clear();
  localFire.clear();
  following = null;
  resetMouse();
  waiting = null;
  companion = null;
  partnerHold = null;
  $("#partner-order-state").textContent = "";
  partnerSessionEnded = false;
  campaign?.clear();
  controlsHeldForLink = false;
  pendingViewProbe = 0;
  connected = paused = false;
  self = peer = pose = null;
  seat = null;
  keys.clear();
  trigger = aim = mapOpen = false;
  $("#mapbox").hidden = true;
  if (avatar) avatar.root.visible = false;
  if (workSleeve) workSleeve.root.visible = false;
  world?.updateShadows(clock, true);
  if (rig) rig.scene.visible = false;
  fx?.reset();
  marks?.reset();
  world?.ruin.reset();
  if (document.pointerLockElement) document.exitPointerLock();
  audio.active(false);
  copy($("#description"), reason, roomEnglish(reason));
  view();
}
leave.onclick = () => {
  trial?.leave();
  const old = socket;
  socket = null;
  clearTimeout(retryTimer);
  if (coop) {
    cancelSeat(token, binding, attempt, graceMs);
    remember(null);
  }
  old?.close(4001, "leave");
  detach(
    coop && !navigator.onLine
      ? "已在本机离开。恢复网络后会通知搭档；席位最多保留 60 秒。"
      : "已离开房间，可以重新加入。",
  );
};
function resetLife(p, revived) {
  remoteFire.clear();
  localFire.clear();
  yaw = p.yaw;
  pitch = p.pitch;
  rising = revived ? 0.55 : 0;
  riseFrom = revived ? T.MathUtils.clamp(eye.y - p.y, 0.34, 0.51) : 0.34;
  eye.set(p.x, p.y + (revived || !p.hp ? riseFrom : eyeHeight(p.crouch)), p.z);
  shoulder.reset();
  chest.reset();
  roll.reset();
  rig.reset();
  rig.equip(p.slot);
  flash.reset();
  remoteFlash.reset();
  tint = hit = phase = steps = 0;
  clearInput();
  fx.reset();
}
function presentRemoteShot(shot) {
  const { event: e, contacts } = shot;
  const dir = new T.Vector3().fromArray(e.dir);
  const muzzle = avatar.muzzle(new T.Vector3());
  fx.muzzle(muzzle, dir, e.slot ? 1.12 : 0.76);
  remoteFlash.fire(muzzle, e.slot);
  const right = new T.Vector3(Math.cos(peer.yaw), 0, -Math.sin(peer.yaw));
  world.ruin.eject(muzzle.clone().addScaledVector(dir, -0.22), right);
  audio.listener(self.x, self.z, yaw, eye.y);
  audio.enemy(e.origin ? { x: e.origin[0], z: e.origin[2], earY: e.origin[1] } : {x:peer.x, z:peer.z, earY:muzzle.y}, e.slot);
  for (const contact of contacts) contact();
  presentImpact(e, shot.point, shot.normal, shot.wear);
}
function playLocalShot(now) {
  const shot = localFire.take(now, serverTime);
  if (!shot) return;
  const e = shot.event;
  presentShot(audio, rig, shoulder, chest, roll, e.slot, shot.aim,
    e.origin ? {x:e.origin[0], z:e.origin[2], earY:e.origin[1]} : self);
  rig.projectShot(camera, worldMuzzle, shotDirection);
  flash.fire(worldMuzzle, e.slot);
  rig.eject(camera, world.ruin);
  fx.muzzleSmoke(worldMuzzle, shotDirection, e.slot ? 1.12 : 0.76);
  if (e.target !== null || e.infectedId !== undefined) {
    hit = 0.19;
    $("#hitmark").dataset.finish = shot.finish ? "1" : "0";
  }
  for (const contact of shot.contacts) contact();
  presentImpact(e, shot.point, shot.normal, shot.wear);
}
function surfaceDamage(e, point, normal) {
  const wear = marks.add(point, normal, e.surface, e.eid);
  if (e.surface === "stone" || e.surface === "wood")
    world.ruin.debris(point, normal, e.surface === "wood" ? "wood" : "plaster", wear, e.eid, e.at ?? serverTime);
  return wear;
}
function shotEvent(e, startedReload) {
  const mine = e.actor === seat,
    actor = mine ? self : peer;
  const sameLife = actor && actor.life === e.life;
  if (!sameLife && !e.origin) return;
  const point = new T.Vector3().fromArray(e.point);
  const origin = e.origin
    ? new T.Vector3().fromArray(e.origin)
    : new T.Vector3(actor.x, actor.y + eyeHeight(actor.crouch), actor.z);
  const present = sameLife && !waiting && !paused && !document.hidden && actor.hp &&
    (!actor.reload || startedReload) && e.slot === actor.slot && !campaign?.finished;
  const contacts = [];
  // Apply physical breakage in packet order. Play its short-lived effects with the corresponding report.
  world.ruin.trace(origin, point, present ? audio : null,
    Math.max(0, serverTime - (e.at ?? serverTime)), serverTime, contacts);
  const normal = e.surface && e.infectedId === undefined ? new T.Vector3().fromArray(e.normal) : null;
  const wear = normal && !e.movingFixture ? surfaceDamage(e, point, normal) : 0;
  if (!present) return;
  const shot = { event: e, point, normal, wear, contacts };
  const now = performance.now();
  if (mine) {
    shot.aim = aim;
    shot.finish = e.down || (!coop && peer?.hp === 0);
    localFire.enqueue(shot, e.at ?? serverTime, now);
    playLocalShot(now); // An on-time acknowledgement still responds immediately.
  } else {
    remoteFire.enqueue(shot, e.at ?? serverTime, now);
    if (startedReload) {
      const last = remoteFire.take(now, serverTime);
      if (last) {
        presentedShots++;
        presentRemoteShot(last);
      }
    }
  }
}
function presentImpact(e, point, normal, wear) {
  if (e.gear) {
    campaign?.goggleHit(e.gear);
    if (e.infectedId === undefined) return;
  }
  if (e.infectedId !== undefined) {
    const part = e.region?.part ?? "torso";
    const dir = new T.Vector3().fromArray(e.dir);
    campaign.hit(e.infectedId, dir, e.region, point);
    fx.bodyHit(point, dir, e.down, part);
    audio.bodyImpact(point, e.down, part);
    audio.infectedHurt(campaign.voicePosition(e.infectedId) ?? point, e.infectedId);
    return;
  }
  if (e.surface) {
    fx.impact(point, normal, e.surface, wear);
    if (e.target !== null) audio.bodyImpact(point);
    else audio.surface(e.surface, point);
  }
}
function frame(m) {
  const arrival = performance.now();
  const previousArrival = arrivingPartner;
  arrivingPartner = m.preparing ?? null;
  // The tab may have missed its input timer as well as several room frames.
  if (holdForLateFrame(arrival)) {
    if (m.reconnect || m.players.length < 2) {
      controlsHeldForLink = false;
      pendingViewProbe = 0;
    } else if (!pendingViewProbe || arrival - snapshotArrival > lateRoomFrameMs) {
      // The first returning snapshot may be buffered. Require a frame produced after it arrived.
      pendingViewProbe = ++nextViewProbe;
      socket.send(JSON.stringify({ kind: "sync-view", probe: pendingViewProbe }));
    } else if (m.viewProbe === pendingViewProbe) {
      controlsHeldForLink = false;
      pendingViewProbe = 0;
      if (!paused) tell("连接已恢复 · 请重新按下操作键", 2);
    }
  }
  snapshotArrival = arrival;
  const previousOrderAvailable = partnerOrderAvailable(), wasHolding = !!partnerHold;
  const previousCompanion = companion;
  companion = m.companion ?? null;
  partnerHold = m.partnerHold ?? null;
  const wasWaiting = waiting?.seconds;
  waiting = m.reconnect ?? null;
  const oldSaveRevision = campaign?.state?.saveRevision;
  const previousPump = campaign?.state?.pump;
  const oldEpoch = campaign?.state?.epoch,
    ended = campaign?.finished,
    previousVotes = campaign?.state?.votes.join(","),
    previousYardVotes = campaign?.state?.yardVotes?.join(",");
  if (m.campaign) campaign.frame(m.campaign, m.now, m.players);
  const before = self,
    oldPeer = peer,
    previousTime = serverTime;
  self = m.players.find((p) => p.id === seat);
  peer = m.players.find((p) => p.id !== seat) || null;
  if (peer) partnerSessionEnded = false;
  else if (coop && oldPeer) partnerSessionEnded = true;
  if (coop && oldPeer && peer && previousCompanion !== companion)
    tell(companion === peer.id ? "电脑搭档已接手" : "真人搭档已加入", 3);
  serverTime = m.now;
  const continuous = !!oldPeer && !!peer && !waiting && wasWaiting === undefined &&
    oldEpoch === m.campaign?.epoch && !paused && !document.hidden;
  if (!continuous && captions?.enabled) captions.clear();
  remoteFire.observe(serverTime, arrival, continuous);
  localFire.observe(serverTime, arrival, continuous);
  if (!continuous || !peer?.hp || peer.reload || oldPeer?.life !== peer.life ||
      oldPeer?.slot !== peer.slot || campaign?.finished) remoteFire.clear();
  if (!continuous || !self?.hp || self.reload || before?.life !== self.life ||
      before?.slot !== self.slot || campaign?.finished) localFire.clear();
  if (!self) { campaign?.syncFilters(); return; }
  const startedReload = before?.life === self.life && before.reloadEvent !== self.reloadEvent;
  const peerStartedReload = peer && oldPeer?.life === peer.life && oldPeer.reloadEvent !== peer.reloadEvent;
  if (!peer || self.aid || peer.aid || (self.hp && peer.hp) ||
      !oldPeer || oldEpoch !== m.campaign?.epoch || waiting || wasWaiting !== undefined)
    rescueInterruptedUntil = 0;
  if (coop && before && oldPeer && peer && !paused && !document.hidden &&
      !waiting && wasWaiting === undefined && !campaign.finished &&
      oldEpoch === m.campaign.epoch && m.now > previousTime && m.now - previousTime < 0.5) {
    drawerSound(before, self);
    drawerSound(oldPeer, peer);
    const injured = !before.hp;
    const casualty = injured ? self : peer;
    const contact = rescueContact(injured ? before : oldPeer, casualty);
    if (contact) {
      audio.listener(self.x, self.z, yaw, eye.y);
      audio.rescueContact({ x: (self.x + peer.x) / 2, z: (self.z + peer.z) / 2 }, contact);
      if (contact === "release") rescueInterruptedUntil = m.now + 1.2;
      if (contact === "up")
        tell(injured ? "搭档把你扶了起来" : "已扶起搭档", 1.5);
    }
  }
  if (trial && m.campaign) trial.frameState(m.now, m.campaign.chapter, m.campaign.epoch, m.campaign.stage,
    mapArea(self), !!self.hp, peer ? !!peer.hp : null, waiting ? "等待重连" : peer && peer.id === companion ? "电脑搭档" : peer ? "双人在线" : "等待搭档");
  if (coop) {
    showCalls(m.campaign?.calls ?? []);
    if (mapOpen && ((before?.hp && !self.hp && peer?.hp) ||
        (oldPeer?.hp && peer && !peer.hp && self.hp))) mapFocus = "buddy";
  }
  const newChapter = oldEpoch !== m.campaign?.epoch;
  if (!before || before.life !== self.life || newChapter) {
    resetLife(
      self,
      coop &&
        before?.hp === 0 &&
        self.hp === 45 &&
        oldEpoch === m.campaign?.epoch,
    );
    if (!oldPeer) startTime = m.campaign?.startedAt ?? m.now;
  } else {
    if (before.slot !== self.slot) {
      rig.equip(self.slot);
      aim = false;
    }
    if (
      before.reload > 0 &&
      !self.reload &&
      self.hp &&
      before.slot === self.slot
    )
      audio.latch();
    if (!coop && before.hp > self.hp) {
      audio.hitPlayer();
      tint = 0.75;
      chest.impulse(-7);
    }
    if (before.hp && !self.hp) clearInput();
  }
  avatar.root.visible = !!peer && !waiting;
  if (workSleeve && (!peer || waiting)) {
    workSleeve.root.visible = false;
    campaign.pullTo(null);
    rig.scene.visible = false;
    rig.releaseStarter();
  }
  if (Boolean(oldPeer) !== Boolean(peer)) {
    world.updateShadows(clock, true);
    marks.reset();
    world.ruin.reset();
  }
  if (peer) {
    if (!oldPeer || oldPeer.life !== peer.life || newChapter) {
      if (!(
        coop &&
        oldPeer?.hp === 0 &&
        peer.hp === 45 &&
        oldEpoch === m.campaign?.epoch
      ))
        avatar.reset(peer.yaw + Math.PI);
      peerPos.set(peer.x, peer.y, peer.z);
      remoteSteps = remoteFoot = 0;
      pose = peer;
    }
  } else {
    pose = null;
    if (oldPeer) {
      resetMouse();
      audio.active(false);
      paused = false;
      clearInput();
      if (document.pointerLockElement) document.exitPointerLock();
    }
  }
  if (!oldPeer && peer && !campaign?.finished) {
    if (!paused) audio.active(true);
  }
  if (ended && !campaign?.finished && peer && !waiting) audio.active(true);
  if (campaign && oldEpoch !== campaign.state.epoch) {
    unreadShiftRoute = false;
    shiftCopy.hidden = true;
    following = null;
    guideKey = "";
    mapFocus = "auto";
    if (campaign.state.chapter === 1) {
      world.ruin.reset();
      marks.reset();
    }
    fx.reset();
    paused = false;
    startTime = m.campaign?.startedAt ?? m.now;
  }
  if (waiting && wasWaiting === undefined) {
    resetMouse();
    clearInput();
    audio.active(false);
    if (document.pointerLockElement) document.exitPointerLock();
  } else if (!waiting && wasWaiting !== undefined && peer && !paused) {
    audio.active(true);
  }
  if (m.restoreDamage) {
    world.ruin.reset();
    marks.reset();
    for (const e of m.restoreDamage) {
      const point = new T.Vector3().fromArray(e.point);
      world.ruin.trace(
        new T.Vector3().fromArray(e.origin),
        point,
        null,
        Math.max(0, m.now - e.at),
        m.now,
      );
      if (e.surface && !e.movingFixture && e.surface !== "infected")
        surfaceDamage(e, point, new T.Vector3().fromArray(e.normal));
    }
  }
  if (campaign?.finished && !ended) {
    resetMouse();
    clearInput();
    if (document.pointerLockElement) document.exitPointerLock();
  }
  if (
    previousArrival !== arrivingPartner || previousCompanion !== companion ||
    previousOrderAvailable !== partnerOrderAvailable() || wasHolding !== !!partnerHold ||
    wasWaiting !== waiting?.seconds ||
    !!peer !== !!oldPeer ||
    !before ||
    (campaign &&
      (ended !== campaign.finished ||
        oldEpoch !== campaign.state.epoch ||
        oldSaveRevision !== campaign.state.saveRevision ||
        previousVotes !== campaign.state.votes.join(",") ||
        previousYardVotes !== campaign.state.yardVotes?.join(",")))
  )
    view();
  if (
    coop &&
    before?.life === self.life &&
    oldEpoch === campaign.state.epoch &&
    !before.collected &&
    self.collected
  ) {
    tell("取得步枪备弹 16、手枪备弹 6、护甲修补包 1", 3);
  }
  if (continuous && previousPump && previousPump.claimedBy == null && m.campaign?.pump?.claimedBy != null)
    tell(m.campaign.pump.claimedBy === seat ? "你取走了修补包" : "搭档取走了修补包", 2.4);
  const captionLive = captions?.enabled && continuous && active();
  for (const e of m.events) {
    if (e.kind === "radio" && e.actor !== seat && !waiting && !paused) {
      if (e.type === "rescue" && (!self.hp || incomingCall?.id !== e.callId)) continue;
      if (e.automatic) audio.distressAlert();
      else audio.tone(e.ack ? 690 : 480, e.ack ? 490 : 720, 0.075, 0.042);
      if (e.type === "meet" || e.type === "rescue") {
        audio.listener(self.x, self.z, yaw, eye.y);
        audio.locator(e);
        if (captionLive) captions.showLocator(e, audio.roomPlacement(e));
      }
    }
    if (e.kind === "shift-log" && !waiting && wasWaiting === undefined && before &&
        !paused && oldEpoch === campaign?.state?.epoch) {
      unreadShiftRoute = !!supplyRoute(campaign.state, self);
      const by = e.actor === seat ? "你" : "搭档";
      tell(by + "抄下了夜班交接单", 4, true);
    }
    if (e.kind === "field-ammo" && !waiting && wasWaiting === undefined && before &&
        !paused && !document.hidden && oldEpoch === campaign?.state?.epoch) {
      audio.gear();
      tell((e.actor === seat ? "递给搭档 " : "收到搭档的 ") + e.amount + " 发步枪备弹", 2);
    }
    if (e.kind === "field-repair" && !waiting && wasWaiting === undefined && before &&
        !paused && !document.hidden && oldEpoch === campaign?.state?.epoch) {
      audio.listener(self.x, self.z, yaw, eye.y);
      audio.repairFastened(e);
      tell((e.actor === seat ? "已修补搭档护甲　" : "搭档修好了你的护甲　") + e.hp + " / 100", 2);
    }
    if (e.kind === "swipe-hit" && coop && !waiting && wasWaiting === undefined &&
        !paused && !document.hidden && oldEpoch === m.campaign.epoch) {
      const local = e.target === seat;
      const prior = local ? before : oldPeer;
      const victim = local ? self : peer;
      if (prior?.life === e.life && victim?.life === e.life &&
          e.hit > prior.hitEvent && e.hit <= victim.hitEvent) {
        audio.listener(self.x, self.z, yaw, eye.y);
        if (local) {
          tint = 0.85;
          const side = feelSwipe($("#damage"), chest, roll, e.fromYaw, yaw);
          audio.swipeContact(e, side);
        } else {
          avatar.swipeContact(e.fromYaw, e.hit);
          audio.swipeContact(e);
        }
      }
    }
    if (e.kind === "swipe-miss" && !waiting && !paused && !document.hidden && before && oldEpoch === m.campaign?.epoch) {
      audio.listener(self.x, self.z, yaw, eye.y);
      audio.swipeMiss(e, e.yaw);
    }
    if (e.kind === "wave-follow" && before && !waiting && wasWaiting === undefined &&
        !paused && !document.hidden && oldEpoch === m.campaign?.epoch) {
      audio.listener(self.x, self.z, yaw, eye.y);
      audio.infected(campaign.voicePosition(e.infectedId) ?? e, "breath");
    }
    if (e.kind === "case-pass" && continuous && !controlsHeldForLink && active()) {
      audio.listener(self.x, self.z, yaw, eye.y);
      audio.caseReceived(e);
      tell(e.to === seat ? "你接过了记录箱" : "搭档接过了记录箱", 2);
    }
    if (e.kind === "case-roller" && continuous && !controlsHeldForLink && active()) {
      audio.listener(self.x, self.z, yaw, eye.y);
      audio.rollerSound(e, e.cue);
    }
    if (e.kind === "mate-fall" && continuous && !controlsHeldForLink && active()) {
      audio.listener(self.x, self.z, yaw, eye.y);
      const point = campaign.voicePosition(e.infectedId) ?? e;
      campaign.startleVoice(e.infectedId, captionLive ? captionTake(e, point) : null,
        captionLive ? () => captions.end(e.eid) : null);
    }
    if (e.kind === "listener" && continuous && !controlsHeldForLink && active()) {
      audio.listener(self.x, self.z, yaw, eye.y);
      const point = campaign.voicePosition(e.infectedId) ?? e;
      campaign.listenerCue(e, captionLive ? captionTake(e, point) : null,
        captionLive ? () => captions.end(e.eid) : null);
    }
    if (e.kind === "yard-answer" && continuous && !controlsHeldForLink && active()) {
      // Several host ticks may reach this tab together. The last snapshot already
      // includes the interruption, so avoid starting an outdated voice.
      if (m.events.some(later => later.eid > e.eid && later.infectedId === e.infectedId &&
          (later.kind === "shot" || later.kind === "shove"))) continue;
      audio.listener(self.x, self.z, yaw, eye.y);
      const point = campaign.voicePosition(e.infectedId) ?? e;
      campaign.yardAnswer(e.infectedId, captionLive ? captionTake(e, point) : null,
        captionLive ? () => captions.end(e.eid) : null);
    }
    if (e.kind === "yard-line-confirm" && continuous && !controlsHeldForLink && active()) {
      audio.listener(self.x, self.z, yaw, eye.y);
      const point = {x:YARD_PHONES.line.x,z:YARD_PHONES.line.z,earY:YARD_PHONES.line.y};
      audio.railRing(point, captionLive ? captionTake(e, point) : null);
    }
    if (e.kind === "yard-chain" && continuous && !controlsHeldForLink && active()) {
      audio.listener(self.x, self.z, yaw, eye.y);
      const point = {x:e.x, z:e.z, earY:1.55};
      audio.yardChain(point, captionLive ? captionTake(e, point) : null);
    }
    if (e.kind === "response" && continuous && !controlsHeldForLink && active()) {
      audio.listener(self.x, self.z, yaw, eye.y);
      audio.gateResponse(e, captionLive ? captionTake(e, e) : null);
    }
    if (e.kind === "caller" && !waiting && !paused) {
      audio.listener(self.x, self.z, yaw, eye.y);
      const point = campaign.voicePosition(e.infectedId) ?? e;
      const audible = audio.caller(e, e.cue, point, captionLive ? captionTake(e, point) : null);
      if (audible && e.cue !== "inhale")
        tell(e.cue === "cry" ? "呼号传向侧廊" : "呼号被打断", 1.6);
    }
    if (e.kind === "sleeper" && !waiting && !paused) {
      audio.listener(self.x, self.z, yaw, eye.y);
      const point = campaign.voicePosition(e.infectedId) ?? e;
      audio.sleeper(e, e.cue, point, captionLive ? captionTake(e, point) : null);
    }
    if (e.kind === "shot") shotEvent(e, e.actor === seat ? startedReload : peerStartedReload);
    if (e.kind === "shove") {
      if (e.actor === seat) {
        chest.impulse(-8);
        shoulder.impulse(-13);
      }
      if (e.point) {
        const point = new T.Vector3().fromArray(e.point);
        audio.bodyImpact(point, e.down);
      }
    }
  }
  if (startedReload) {
    // A final accepted shot can share the snapshot that begins the reload.
    localFire.clear();
    rig.refill(LOADOUT[self.slot].refill);
    audio.gear();
  }
  // Only defer the authoritative loss while its own live shot is queued.
  campaign?.syncFilters(continuous ? queuedFilter : undefined);
  if (peerStartedReload) {
    const place = audio.roomPlacement(peer);
    audio.sample("impact_metal_light_000.ogg", place.volume * 0.38, 1, 0, place.pan, place.cutoff);
  }
}
start.onclick = () => {
  if (!ready) return;
  if (connected) {
    if (campaign?.state?.stage === "departure") {
      send("choose-start", { epoch: campaign.state.epoch, pick: "new" });
      return;
    }
    if (campaign?.finished) {
      const state = campaign.state;
      const advance = state.stage === "safehouse" ? "continue" : "retry";
      send(state.votes.includes(seat) ? "cancel-ready" : advance, {
        epoch: state.epoch,
        revision: state.saveRevision,
      });
      return;
    }
    paused = false;
    trial?.event("继续游玩");
    view();
    audio.start().catch(() => tell("声音未启用"));
    takeCamera();
    return;
  }
  connect();
};
function connect() {
  if (socket || !ready || pageAway) return;
  clearTimeout(retryTimer);
  onlineDuringJoin = false;
  audio.start().catch(() => tell("声音未启用"));
  start.disabled = true;
  copy(start, "连接中", "Connecting");
  trial?.connect(!!token);
  if (trial) $("#export-trial").hidden = false;
  const arrivalTag = roomArrival.finish();
  const s = arrivalTag ? new WebSocket(roomSocketUrl, arrivalTag) : new WebSocket(roomSocketUrl);
  socket = s;
  let lastFrameAt = Date.now();
  function disconnected() {
    if (socket !== s) return;
    socket = null;
    trial?.disconnect();
    beginResumeWindow();
    detach(reason);
    if (token && onlineDuringJoin && !pageAway && ready) connect();
    else if (token) scheduleResume();
  }
  function checkLink() {
    if (
      socket !== s ||
      pageAway ||
      !coop ||
      document.hidden ||
      Date.now() - lastFrameAt < 5000
    )
      return;
    if (s.readyState < WebSocket.CLOSING) s.close(4002, "link timeout");
    cleanup();
    disconnected();
  }
  const watcher = coop ? setInterval(checkLink, 1000) : null;
  document.addEventListener("visibilitychange", checkLink);
  const timeout = setTimeout(() => {
    if (s.readyState === WebSocket.CONNECTING) {
      s.close();
      cleanup();
      disconnected();
    }
  }, 4500);
  function cleanup() {
    clearTimeout(timeout);
    clearInterval(watcher);
    document.removeEventListener("visibilitychange", checkLink);
  }
  s.onopen = () => {
    if (socket !== s) return;
    clearTimeout(timeout);
    lastFrameAt = Date.now();
    if (coop) {
      if (token && !attempt) {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        remember(
          token,
          binding,
          Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""),
        );
      }
      s.send(
        JSON.stringify({
          kind: "join",
          token: token ?? undefined,
          attempt: attempt ?? undefined,
        }),
      );
    }
  };
  let reason = "连接已断开。确认房主的启动窗口仍在运行，再重新加入。";
  s.onmessage = (evt) => {
    if (socket !== s) return;
    const m = JSON.parse(evt.data);
    lastFrameAt = Date.now();
    if (m.type === "expired") {
      trial?.event("席位已过期");
      remember(null);
      reason = "原对局已经结束或席位已到期。可以重新进入房间。";
      return;
    }
    if (m.type === "busy") {
      trial?.event("原席位释放中");
      reason = "原连接仍在释放，正在重试。";
      return;
    }
    if (m.type === "full") {
      trial?.event("房间已满");
      reason = "房间的两个席位均已占用。空出席位后可以重新加入。";
      return;
    }
    if (m.type === "seat") {
      if (coop) {
        trial.seat(m, !!token, performance.now(), sceneReadyMs);
        onlineDuringJoin = false;
        graceMs = m.graceMs;
        retryUntil = 0;
        remember(m.token, m.binding);
      }
      seat = m.id;
      connected = true;
      paused = false;
      seq = coop ? m.seq : 0;
      view();
    } else if (m.type === "frame") frame(m);
  };
  s.onclose = () => {
    cleanup();
    disconnected();
  };
}
function key(e, down) {
  if (!peer || waiting || paused || campaign?.finished) return;
  if (
    ["Space", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
      e.code,
    )
  )
    e.preventDefault();
  // A pause or lost link clears held controls. Only a fresh press may rearm one.
  if (down && e.repeat && !keys.has(e.code)) return;
  if (down && ["Escape", "KeyP"].includes(e.code)) {
    pause();
    return;
  }
  if (holdForLateFrame()) return;
  if (down && !e.repeat && e.code === "KeyL" && self?.hp) send("lamp");
  if (e.code === "KeyM" && (coop || self.hp)) {
    if (down && !e.repeat) {
      mapOpen = !mapOpen;
      mapFocus = !self.hp && peer?.hp ? "buddy" : !peer?.hp || routeCall ? "auto" : following ?? "auto";
      if (mapOpen && unreadShiftRoute && self.hp && peer?.hp && !routeCall &&
          supplyRoute(campaign.state, self)) mapFocus = "supplies";
      guideKey = "";
      $("#mapbox").hidden = !mapOpen;
    }
    return;
  }
  if (coop && mapOpen && ["Enter","NumpadEnter"].includes(e.code)) {
    e.preventDefault();
    if (down && !e.repeat && self.hp) {
      const focus = guideFocus(mapFocus, peer, routeCall);
      if (focus !== "radio" && taskMarker(campaign?.state, self)) {
        following = following === focus ? null : focus;
        if (following) {
          mapOpen = false;
          $("#mapbox").hidden = true;
        }
        guideKey = "";
      }
    }
    return;
  }
  if (coop && mapOpen && e.code === "Tab") {
    e.preventDefault();
    if (down && !e.repeat) {
      const options = routeCall
        ? ["mission", "buddy", "radio"]
        : ["mission", "buddy"];
      if (supplyRoute(campaign.state, self)) options.push("supplies");
      const current = guideFocus(mapFocus, peer, routeCall);
      mapFocus = options[(options.indexOf(current) + 1) % options.length];
    }
    return;
  }
  if (coop && e.code === "KeyT") {
    if (down && !e.repeat && !mapOpen && partnerOrderAvailable())
      send("partner-order", { epoch: campaign.state.epoch, companion, targetLife: peer.life });
    return;
  }
  if (coop && e.code === "KeyB") {
    if (down && !e.repeat && !mapOpen && self.hp && peer.hp) {
      input();
      send("field-ammo", { epoch: campaign.state.epoch, targetLife: peer.life });
    }
    return;
  }
  if (coop && (e.code === "KeyQ" || e.code === "KeyF")) {
    if (down && !e.repeat) {
      if (e.code === "KeyQ") send("radio", { epoch: campaign.state.epoch });
      else if (self.hp && incomingCall && !incomingCall.ack)
        send("radio-ack", {
          epoch: campaign.state.epoch,
          callId: incomingCall.id,
        });
    }
    return;
  }
  if (
    !self.hp &&
    (!coop ||
      ![
        "KeyA",
        "KeyD",
        "KeyS",
        "KeyW",
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
      ].includes(e.code))
  )
    return;
  if (
    down &&
    (e.code.startsWith("Arrow") ||
      ["KeyW", "KeyA", "KeyS", "KeyD", "Space"].includes(e.code))
  ) showMouseHint = false;
  if (down) keys.add(e.code);
  else keys.delete(e.code);
  if (e.code === "Space" && !e.repeat) {
    trigger = down;
    input();
    if (down) send("shot");
  }
  if (down && !e.repeat) {
    if (coop && e.code === "KeyG") send("drop");
    if (coop && e.code === "KeyV") {
      input();
      send("shove");
    }
    if (e.code === "KeyR") send("reload");
    if (e.code === "Digit1" || e.code === "Digit2")
      send("slot", { slot: e.code === "Digit1" ? 0 : 1 });
  }
  input();
}
addEventListener("keydown", (e) => key(e, true));
addEventListener("keyup", (e) => key(e, false));
addEventListener("blur", pause);
document.addEventListener("visibilitychange", () => {
  trial?.event(document.hidden ? "转入后台" : "返回前台");
  if (document.hidden) pause();
});
document.addEventListener("pointerlockerror", () => useDrag(captureAttempt));
document.addEventListener("pointerlockchange", () => {
  if (document.pointerLockElement === canvas) {
    if (mouseMode === "idle" || !active()) {
      resetMouse();
      document.exitPointerLock();
    } else mouseMode = "locked";
  } else if (mouseMode === "locked") {
    resetMouse();
    pause();
  }
});
canvas.oncontextmenu = (e) => e.preventDefault();
canvas.onmousedown = (e) => {
  if (!active() || holdForLateFrame() || (e.button !== 0 && e.button !== 2)) return;
  if (mouseMode === "idle") {
    takeCamera();
    return;
  }
  if (mouseMode === "pending") return;
  if (!self.hp) return;
  if (e.button === 0) {
    trigger = true;
    input();
    send("shot");
  }
  if (e.button === 2) {
    aim = true;
    input();
  }
};
addEventListener("mouseup", (e) => {
  if (e.button === 0) trigger = false;
  if (e.button === 2) aim = false;
  input();
});
document.addEventListener("mousemove", (e) => {
  if (!active() || holdForLateFrame() || (!document.pointerLockElement && !e.buttons)) return;
  const sensitivity = (aim ? 0.0012 : 0.00205) * lookScale();
  yaw -= e.movementX * sensitivity;
  pitch = T.MathUtils.clamp(pitch - e.movementY * sensitivity, -1.36, 1.36);
  sway = T.MathUtils.clamp(sway + e.movementX * 0.14, -12, 12);
});
const inputClock = () =>
  setInterval(() => {
    if (connected && peer) input();
    else if (ready && token && !connected && !pageAway) recoveryNotice();
  }, 1000 / 30);
let timer = inputClock();
addEventListener("pagehide", () => {
  trial?.event("离开页面");
  pageAway = true;
  beginResumeWindow();
  clearTimeout(retryTimer);
  clearInterval(timer);
  timer = null;
  socket?.close();
});
addEventListener("online", () => {
  if (!ready || !token || connected || pageAway) return;
  if (socket) onlineDuringJoin = true;
  else connect();
});
addEventListener("pageshow", () => {
  pageAway = false;
  if (timer === null && ready) timer = inputClock();
  if (ready && coop && token && !socket) connect();
});
const hudFields = Object.fromEntries(
  ["place", "rounds", "transition", "clock", "mission", "channels", "prompt"].map(
    id => [id, document.getElementById(id)],
  ),
);
hudFields.partnerOrder = $("#partner-order-state");
const hudCache = new WeakMap();
function showText(field, text) {
  if (english()) {
    const previous = hudCache.get(field);
    if (previous?.source === text && field.textContent === previous.value) return;
    const value = hudText(roomText(text));
    hudCache.set(field, { source:text, value });
    text = value;
  }
  if (field.textContent !== text) field.textContent = text;
}
function renderRescueMeter(progress, role) {
  if (!progress && rescueMeter.hidden) return;
  if (rescueMeter.value !== progress) rescueMeter.value = progress;
  if (rescueMeter.hidden !== (progress === 0)) rescueMeter.hidden = progress === 0;
  if (!progress) delete rescueMeter.dataset.role;
  else if (rescueMeter.dataset.role !== role) rescueMeter.dataset.role = role;
}

function hud() {
  const aiding = coop && !mapOpen && !controlsHeldForLink && !paused && !waiting && !campaign?.finished;
  const casualty = self.hp ? peer : self;
  const progress = aiding && casualty && !casualty.hp ? rescuePercent(casualty.aid) : 0;
  renderRescueMeter(progress, self.hp ? "helper" : "casualty");
  showText(hudFields.partnerOrder, !mapOpen && partnerOrderAvailable()
    ? partnerHold ? "搭档守候中　T 跟上" : "搭档跟随中　T 原地守候" : "");
  showText(hudFields.place, areaName(self.x, self.z));
  showText(hudFields.rounds,
    LOADOUT[self.slot].name +
    "　" +
    (self.reload
      ? "换弹中"
      : (self.ammo[self.slot] + localFire.pendingCount) +
        (coop
          ? "　备弹 " + self.reserve[self.slot]
          : " / " + LOADOUT[self.slot].capacity)));
  const shiftHint = shiftNotice && unreadShiftRoute && self.hp && peer?.hp && !incomingCall
    ? (mapOpen ? "　Tab 切到补给" : "　M 查看补给路线") : "";
  showText(hudFields.transition, controlsHeldForLink ? "等待房间画面 · 移动和操作已暂停"
    : serverTime < rescueInterruptedUntil
    ? (self.hp ? "救援中断 · 停稳后按住 E 重试" : "救援中断 · 可以继续爬行")
    : performance.now() < noticeUntil ? notice + shiftHint
    : active() && showMouseHint && mouseMode === "idle" && !mapOpen ? "单击画面接管视角" : "");
  const seconds = Math.max(0, Math.floor(serverTime - startTime));
  showText(hudFields.clock, [Math.floor(seconds / 60), seconds % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":"));
  const assignment = coop && self.hp && peer.hp && assignedPress(campaign?.state, self.id);
  const joiningBuddy = campaign?.state?.stage === "extract" && self.hp && landingSeat(peer) &&
    !landingSeat(self) && (!incomingCall || incomingCall.type === "exit");
  const task = coop && (mapOpen || following || assignment || joiningBuddy) ? taskMarker(campaign?.state, self) : null;
  let trackedGoal = null;
  if (task) {
    // Re-route when someone changes room or moves far enough to prefer a different doorway.
    const signal = callTarget(routeCall);
    const selection = mapOpen ? mapFocus : following;
    const focus = guideFocus(selection, peer, signal);
    const supply = supplyRoute(campaign.state, self);
    const goal = focus === "buddy" ? peer : focus === "radio" ? signal : focus === "supplies" ? supply : task;
    trackedGoal = goal;
    const key = [
      focus,
      incomingCall?.id,
      !!peer.hp,
      task.label,
      mapArea(self),
      mapArea(peer),
      mapArea(goal),
      Math.round(self.x),
      Math.round(self.z),
      Math.round(goal.x),
      Math.round(goal.z),
    ].join("|");
    if (guideKey !== key) {
      guideKey = key;
      guide = mapGuide(self, peer, task, selection, signal, supply);
      notes.dataset.focus = guide.focus;
      showText($("#map-self-area"), guide.selfArea);
      showText($("#map-buddy-area"), guide.buddyArea + (peer.hp ? "" : " · 倒地"));
      showText($("#map-track"), guide.target.label +
        (guide.focus === "mission" && guide.target.label !== guide.targetArea
          ? " · " + guide.targetArea
          : ""));
      $("#map-door").classList.toggle("is-entrance", !!guide.next);
      showText($("#map-door"), guide.next
        ? "下一处入口 · " + guide.next.room
        : campaign.state.chapter === 3 ? "沿场地图路线前进" : "已在同一区域");
    }
    if (mapOpen) {
      const showCopy = focus === "supplies" && campaign.state.logReader != null;
      if (shiftCopy.hidden === showCopy) shiftCopy.hidden = !showCopy;
      if (showCopy) {
        unreadShiftRoute = false;
        if (shiftNotice) noticeUntil = 0;
        showText(drawerNumber, "0" + (self.id + 1) + " 号抽盘");
      }
      const unavailable = focus === "radio" || !self.hp;
      if (followControl.hidden !== unavailable) followControl.hidden = unavailable;
      showText(followLabel, following === focus ? "取消跟随" : "跟随并收图");
    }
    guide.trail = campaign.trail(self, guide.next ?? goal.access ?? goal);
  }
  if (campaign?.state) {
    const routeLine = $("#radio-route");
    let cue = null;
    if (!mapOpen && active()) {
      cue = self.hp
        ? campaign.rally(self, yaw, incomingCall) ?? ((following || assignment || joiningBuddy) && campaign.mapDirection(self, yaw, guide, trackedGoal))
        : campaign.rally(self, yaw, ownCall, peer);
    }
    showText(routeLine, cue?.text || "");
    routeLine.classList.toggle("steer", Number.isFinite(cue?.bearing));
    if (Number.isFinite(cue?.bearing))
      routeLine.style.setProperty("--turn", cue.bearing.toFixed(3) + "rad");
    const labels = campaign.hud(self, peer, mapOpen, peer.id === companion, keys.has("KeyE"));
    showText(hudFields.mission, labels.mission);
    showText(hudFields.channels,
      labels.channels + (self.patches ? "　/　修补包 " + self.patches : ""));
    showText(hudFields.prompt,
      labels.prompt !== "M 查看任务位置"
        ? labels.prompt
        : mapOpen
          ? ""
          : !incomingCall &&
              self.hp &&
              peer.hp &&
              mapArea(self) !== mapArea(peer) &&
              Math.hypot(self.x - peer.x, self.z - peer.z) > 5
            ? "搭档在" + mapArea(peer) + "　Q 呼叫　M 地图"
            : labels.prompt);
  } else {
    showText(hudFields.mission, "你 " + self.kills + "　∶　" + peer.kills + " 对手");
    showText(hudFields.channels, "护甲 " + self.hp + "　/　" + (peer.hp ? "对手在线" : "对手倒地"));
    showText(hudFields.prompt, !self.hp
      ? "已倒地　" + Math.ceil(self.respawn) + " 秒后复活"
      : self.shield ? "复活保护" : "");
  }
  if (mapOpen) {
    renderMap(
      $("#plan"),
      self,
      yaw,
      [],
      task,
      coop ? peer : null,
      campaign?.depotFor(self),
      coop && task ? guide : null,
      hudText,
      hazard,
      campaign?.state?.stage === "egress" ? campaign.state.guide : null,
    );
  }
}
const vestPoint = new T.Vector3();
function starterPose(player, progress) {
  const facing = Math.atan2(GENERATOR.x - player.x, GENERATOR.z - player.z);
  const from = player.yaw + Math.PI;
  const turn = Math.atan2(Math.sin(facing - from), Math.cos(facing - from));
  const heading = from + turn * T.MathUtils.smoothstep(progress, 0, 0.22);
  const forward = 0.48 - 0.23 * progress,
    side = 0.15;
  pullPoint.set(
    player.x + Math.cos(heading) * side + Math.sin(heading) * forward,
    player.y + (player.crouch ? 0.91 : 1.31) - 0.1 * progress,
    player.z - Math.sin(heading) * side + Math.cos(heading) * forward,
  );
  return heading;
}
const shouldDraw = menuFrames();
function animate() {
  const now = performance.now(),
    dt = Math.min(0.08, (now - last) / 1000);
  last = now;
  trial?.render(now, !document.hidden && active());
  if (waiting) {
    ownLamp.update(null);
    partnerLamp.update(null);
    if (!shouldDraw(now, false, document.hidden)) return;
    lens.pipeline.render();
    return;
  }
  clock += dt;
  if (peer && self) {
    if (!waiting) campaign?.update(dt, self, peer);
    const k = 1 - Math.exp(-dt * 25);
    peerPos.lerp(temp.set(peer.x, peer.y, peer.z), k);
    const task = campaign?.state;
    const starter =
      task?.stage === "search" && task.progress > 0 ? task.starterSeat : null;
    const peerWorking = starter === peer.id && !!peer.hp;
    const selfWorking = starter === self.id && !!self.hp;
    const helping = !!(coop && self.hp && peer.aid > 0);
    const donor = self.fieldPatching > 0 ? self : peer.fieldPatching > 0 ? peer : null;
    const repairHeading = donor ? vestContact(vestPoint,donor,donor === self ? peer : self,donor.fieldPatching) : 0;
    const handleHeading =
      selfWorking || peerWorking
        ? starterPose(selfWorking ? self : peer, task.progress)
        : 0;
    const pump = task?.pump;
    const selfPump = pump?.holder === self.id ? "valve" : pump?.taker === self.id ? "cabinet" : null;
    const peerPump = pump?.holder === peer.id ? "valve" : pump?.taker === peer.id ? "cabinet" : null;
    const line = task?.stage === "yard" && !waiting ? task.yardLine : null;
    const selfPhone = railPhoneRole(line, self.id), peerPhone = railPhoneRole(line, peer.id);
    const selfPass = campaign?.casePassHand(self.id);
    const peerPass = campaign?.casePassHand(peer.id);
    const selfReaching = self.looting > 0 || !!selfPump || !!selfPhone;
    const peerReaching = peer.looting > 0 || !!peerPump || !!peerPhone;
    const peerTaskHeading = peerReaching ? crewWorkHeading(peer, peerPump, peerPhone) : handleHeading;
    const selfTaskHeading = selfReaching ? crewWorkHeading(self, selfPump, selfPhone) : handleHeading;
    playLocalShot(now);
    const remoteShot = remoteFire.take(now, serverTime);
    if (remoteShot) presentedShots++;
    pose = {
      ...peer,
      fireEvent: presentedShots,
      holdAckAge: partnerOrderAvailable() && partnerHold
        ? Math.max(0, serverTime - partnerHold.at) : undefined,
      handlePoint: peerReaching ? stockPoints[peer.id] : donor === peer ? vestPoint : pullPoint,
      takingPack: peerReaching,
      casePassGrip: peerPass,
      repairing: donor === peer,
      x: peerPos.x,
      y: peerPos.y,
      z: peerPos.z,
      heading:
        coop && self.aid > 0
          ? Math.atan2(self.x - peer.x, self.z - peer.z)
          : donor === peer ? repairHeading : peerWorking || peerReaching
            ? peerTaskHeading
            : peerPass?.heading ?? peer.yaw + Math.PI,
      startStroke: peerWorking ? task.progress : null,
      crouched: peer.crouch,
      aiming: peer.aim,
      down: !peer.hp,
      fallSide: peer.id,
      downAge: coop && !peer.hp ? serverTime - peer.downAt : undefined,
      prone:
        coop && !peer.hp && serverTime - (peer.downAt ?? -Infinity) >= 1.05,
      helping: coop && peer.hp && self.aid > 0,
      assistSeconds: self.aid,
      reloadProgress: peer.reload
        ? 1 - peer.reload / LOADOUT[peer.slot].refill
        : 0,
    };
    const inspecting = task?.stage === "safehouse";
    if (inspecting) avatar.updateAtBench(dt, pose, task.benchActions, serverTime);
    else avatar.update(dt, pose);
    if (remoteShot) presentRemoteShot(remoteShot);
    if (workSleeve) {
      if (inspecting) {
        workSleeve.updateAtBench(dt, self, task.benchActions, serverTime);
      } else if (selfWorking || selfReaching || helping || donor === self || selfPass) {
        const heading = helping ? Math.atan2(peer.x - self.x, peer.z - self.z) : donor === self ? repairHeading : selfPass?.heading ?? selfTaskHeading;
        if (!workSleeve.root.visible) workSleeve.reset(heading);
        workSleeve.update(dt, {
          ...self,
          heading,
          handlePoint: selfReaching ? stockPoints[self.id] : donor === self ? vestPoint : pullPoint,
          takingPack: selfReaching,
          casePassGrip: selfPass,
          repairing: donor === self,
          crouched: self.crouch,
          startStroke: selfWorking ? task.progress : null,
          helping,
          assistSeconds: peer.aid,
        });
      }
      workSleeve.root.visible = inspecting || selfWorking || selfReaching || helping || donor === self || !!selfPass;
      campaign.pullTo(selfWorking || peerWorking ? pullPoint : null, dt);
    }
    const peerSpeed = Math.hypot(peer.vx, peer.vz);
    remoteSteps +=
      (dt * peerSpeed) /
      (peer.hp ? strideLength(peerSpeed, peer.crouch) : 0.29);
    if (remoteSteps >= 1) {
      remoteSteps %= 1;
      if (!peer.hp) audio.crawlStroke(peer);
      else
        audio.distantStep(
          peer,
          remoteFoot++,
          peer.crouch ? 0.4 : peerSpeed > 3 ? 1.22 : 0.82,
        );
    }
    if (active()) {
      yaw += (+keys.has("ArrowLeft") - +keys.has("ArrowRight")) * dt * 1.65;
      pitch = T.MathUtils.clamp(
        pitch + (+keys.has("ArrowUp") - +keys.has("ArrowDown")) * dt * 1.22,
        -1.36,
        1.36,
      );
    }
    const speed = Math.hypot(self.vx, self.vz),
      moving = speed > 0.05 && !!self.hp;
    const crawling = !self.hp && coop && speed > 0.03;
    if (crawling) {
      phase += (Math.PI * speed * dt) / 0.29;
      steps += (speed * dt) / 0.29;
      if (steps >= 1) {
        steps %= 1;
        audio.crawlStroke();
      }
    }
    if (moving) {
      const length = strideLength(speed, self.crouch);
      phase += (Math.PI * speed * dt) / length;
      steps += (speed * dt) / length;
      if (steps >= 1) {
        steps %= 1;
        audio.step(
          self.crouch ? 0.4 : speed > 3 ? 1.22 : 0.82,
          self.z < -14 ? "stairs" : "concrete", self,
        );
      }
    }
    shoulder.advance(dt);
    chest.advance(dt);
    roll.advance(dt);
    sway *= Math.exp(-dt * 9);
    rising = Math.max(0, rising - dt);
    const stand = self.hp ? eyeHeight(self.crouch || helping) : 0.34 + 0.17 * rescueLift(self.aid || 0);
    const t = 1 - rising / 0.55;
    const height = riseFrom + (stand - riseFrom) * t * t * (3 - 2 * t);
    eye.lerp(temp.set(self.x, self.y + height, self.z), k);
    camera.position.copy(eye);
    const motion = motionScale();
    const bobHeight = moving ? 0.023 : crawling ? 0.014 : 0;
    camera.position.y += motion * Math.sin(phase * 2) * bobHeight;
    const downRoll = self.hp ? 0 : coop ? -0.16 : -0.39;
    const gaitRoll = (moving ? 0.009 : crawling ? 0.025 : 0) * Math.sin(phase);
    camera.rotation.set(
      pitch + motion * chest.value * 0.038,
      yaw,
      downRoll + motion * (roll.value * 0.018 + gaitRoll),
      "YXZ",
    );
    camera.fov += ((aim ? 59 : 76) - camera.fov) * (1 - Math.exp(-dt * 12));
    if (campaign?.state?.stage === "safehouse") {
      // Watch the terminal landing while the crew checks its equipment.
      camera.position.set(
        TERMINAL.x - 0.55,
        TERMINAL.y + 0.76,
        TERMINAL.z - 3.3,
      );
      camera.fov = 44;
      camera.lookAt(TERMINAL.x + 0.56, TERMINAL.y - 0.25, TERMINAL.z - 0.62);
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    if (helping && !inspecting) workSleeve.fitRescueSleeve(camera, avatar.rescueGripPoint(vestPoint, eye));
    if (selfPass && !inspecting && !helping) workSleeve.fitCaseSleeve(camera);
    rig.update({
      dt,
      moving,
      aim,
      phase,
      crouch: Number(self.crouch),
      sprint: speed > 3,
      turn: sway,
      tilt: 0,
      kick: shoulder.value,
      operating: selfWorking || selfReaching || donor === self || !!selfPass,
      yaw,
      light: fillAt(self.x, self.z, serverTime, world.ruin.electric, eye.y),
      dip: 0,
    });
    audio.listener(self.x, self.z, yaw, eye.y);
    captions?.tick();
    audio.motion(
      dt,
      speed > 3,
      self.x,
      self.z,
      campaign?.state ? powerAge(campaign.state, serverTime) : undefined,
    );
    hud();
  }
  const inRoom = !!(self && peer && !campaign?.finished);
  ownLamp.update(inRoom ? eye : null, yaw, pitch, self?.lamp, clock);
  if (inRoom && peer.hp) avatar.shoulderLampPosition(partnerMount);
  partnerLamp.update(inRoom && peer.hp ? partnerMount : null, peer?.yaw, peer?.pitch, peer?.lamp, clock);
  rig.scene.visible = !!(
    peer &&
    self?.hp &&
    campaign?.state?.stage !== "safehouse" &&
    !paused &&
    !(coop && peer.aid > 0)
  );
  fx.update(dt);
  tint = Math.max(0, tint - dt * 1.4);
  hit = Math.max(0, hit - dt);
  flash.update(dt);
  remoteFlash.update(dt);
  $("#damage").style.opacity = tint;
  $("#hitmark").style.opacity = hit > 0 ? "1" : "0";

  lens.seed.value = Math.floor(clock * 23) % 300;
  if (peer) {
    world.updateShadows(clock);
    world.ruin.update(
      dt,
      serverTime,
      audio,
      eye,
      powerAge(campaign?.state, serverTime),
      serverTime + Math.min(1 / 30, Math.max(0, (now - snapshotArrival) / 1000)),
    );
  }
  const benchAction = campaign?.state?.stage === "safehouse" && campaign.state.benchActions?.some(Boolean);
  const sceneMoving = !!peer && ((!paused && !campaign?.finished) || benchAction);
  if (!shouldDraw(now, sceneMoving, document.hidden)) return;
  lens.pipeline.render();
}
function resize() {
  applyQuality(renderer, camera, world);
  trial?.display($("#backend").textContent, ["标准", "高清", "超清 4K"][Number($("#quality").value)], canvas.width, canvas.height);
}
let startupStage = "graphics";
async function init() {
  roomLoadingStage("graphics");
  copy(start, "正在启动画面", "Starting graphics");
  renderer = new T.WebGPURenderer({
    canvas,
    antialias: !compatibleGraphics,
    forceWebGL:
      compatibleGraphics || !window.isSecureContext ||
      !navigator.gpu ||
      new URLSearchParams(location.search).has("webgl"),
  });
  const boot = monitorStartupDevice(renderer);
  await boot.wait(renderer.init());
  renderer.setClearColor(0, 0);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.85;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  resize();
  addEventListener("resize", resize);
  roomLoadingStage("assets");
  copy(start, "正在载入厂区与装备", "Loading the factory and equipment");
  startupStage = "files";
  const particleMaps = loadParticles();
  const [maps, mapWorld, hands, model, beacon] = await boot.wait(loadRoomAssetBatch([
    particleMaps,
    buildWorld(scene, renderer),
    createViewModel(renderer, particleMaps),
    new GLTFLoader().loadAsync("assets/units/operator.glb"),
    coop ? new GLTFLoader().loadAsync("assets/units/rescue-beacon.glb") : null,
    audio.prepare().catch((e) => console.warn("声音预加载", e)),
  ]));
  world = mapWorld;
  rig = hands;
  rig.setEnvironment(world.colliders, camera, world.nearbyWalls);
  const sidearmModel = rig.externalPistol();
  avatar = createAvatar(model, rig.external, sidearmModel, { rescueBeacon: beacon?.scene });
  scene.add(avatar.root);
  if (coop) {
    workSleeve = createAvatar(model, rig.external, sidearmModel, { sleeveOnly: true, rescueBeacon: beacon.scene });
    workSleeve.root.visible = false;
    scene.add(workSleeve.root);
  }
  avatar.root.visible = false;
  rig.scene.visible = false;
  fx = createParticles(scene, maps);
  marks = createImpactMarks(scene, world.ruin.plaster);
  startupStage = "graphics";
  lens = createLens(renderer, scene, camera, rig);
  camera.position.copy(eye);
  camera.rotation.order = "YXZ";
  camera.rotation.x = -0.025;
  $("#backend").textContent =
    (renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL 2") +
    " / r" +
    T.REVISION;
  $("#quality").addEventListener("change", resize);
  resize();

  if (coop) {
    roomLoadingStage("infected");
    copy(start, "正在载入感染者", "Loading the infected");
    startupStage = "files";
    const { createCampaignView } = await boot.wait(import("./campaign-view.js"));
    campaign = await boot.wait(createCampaignView(scene, audio, world.campaignProps, fx));
  }
  startupStage = "graphics";
  roomLoadingStage("lighting");
  copy(start, "正在准备光影", "Preparing lighting");
  await boot.wait(prepareRoomGraphics({
    scene,
    resize,
    renderer,
    camera,
    canvas,
    world,
    rig,
    avatar,
    fx,
    marks,
    lens,
    campaign,
  }));
  boot.finish();
  onSessionDeviceLoss(renderer, () => {
    let canResume = false;
    if (coop && token) {
      try { canResume = JSON.parse(sessionStorage.getItem(sessionKey))?.token === token; }
      catch { /* A fresh page cannot recover a memory-only ticket. */ }
    }
    const heldSeat = canResume && (peer || waiting || retryUntil);
    roomArrival.finish();
    ready = false;
    clearTimeout(retryTimer);
    clearInterval(timer);
    timer = null;
    const old = socket;
    socket = null;
    if (coop && token && !canResume) {
      old?.close(4001, "leave");
      cancelSeat(token, binding, attempt, graceMs);
      remember(null);
    } else {
      beginResumeWindow();
      old?.close();
    }
    trial?.event("画面中断");
    detach("");
    invites.hidden = true;
    removeEventListener("resize", resize);
    $("#quality").removeEventListener("change", resize);
    const detail = heldSeat
      ? "请尽快重新载入。房主会短时保留合作席位，恢复后可与搭档继续。"
      : coop ? "重新载入后可以再次进入合作房间。"
      : "重新载入后可再次进入对战房间，重新配对后开局。";
    const englishDetail = heldSeat
      ? "Reload soon. The host will briefly hold your seat so you can continue with your partner."
      : coop ? "Reload to join the co-op room again."
      : "Reload to rejoin the versus room and start a new match.";
    showSessionDeviceLoss(detail, englishDetail, coop && token ? () => {
      cancelSeat(token, binding, attempt, graceMs);
      remember(null);
    } : undefined);
  });
  sceneReadyMs = performance.now();
  ready = true;
  endRoomLoading();
  roomArrival.ready();
  if (!pageAway && timer === null) timer = inputClock();
  view();
  if (coop && token) connect();
  last = performance.now();
  renderer.setAnimationLoop(animate);
}
init().catch(error => {
  endRoomLoading();
  roomArrival.finish();
  showStartupFailure(startupStage, error);
});
