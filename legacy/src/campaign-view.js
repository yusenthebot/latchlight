import { chapterObjectives, objectiveKey } from "./campaign-objective.js";
import { goggleView } from "./goggle-view.js";
import { YARD_PHONES, yardPhoneAt } from "./yard.js";
import { railPhonePrompt } from "./yard-line-prompt.js";
import { YARD_ALARM } from "./yard-alarm.js";
import { loadYard } from "./yard-view.js";
import { mountRoverGuide, roverHint } from "./rover-guide-view.js";
import { rackRollProgress } from "./case-roller.js";
import { ROLLER } from "./transfer-gallery.js";
import { mountGateAnnunciators } from "./gate-annunciator.js";
import { canReportResponse } from "./squad-radio.js";
import { responseEntries } from "./response-entry.js";
import { mountResponseGates } from "./response-gate-view.js";
import { placeResponseFixtures } from "./response-fixtures.js";
import { mountPumpReliefSign } from "./pump-relief-sign.js";
import { mountPumpRelief } from "./pump-relief-view.js";
import { pumpReliefPrompt } from "./pump-relief-prompt.js";
import { PUMP_CABINET, PUMP_JET, PUMP_VALVE } from "./pump-relief.js";
import { lampNoteText, mountLampNote, readingLampNote } from "./lamp-note.js";
import { mountShiftLog } from "./shift-log-scene.js";
import { atShiftLog, supplyRoute } from "./shift-log.js";
import { repairPrompt } from "./field-repair.js";
import { atRollerEnd } from "./case-roller.js";
import { droppedCase } from "./case-drop.js";
import { rescuePrompt } from "./rescue.js";
import { mountReceivingBell } from "./receiving-bell-scene.js";
import { atBellHandle, bellHandle, bellGong } from "./receiving-bell.js";
import { landingSeat, landingRegister, mountLandingRegisters } from "./landing-register.js";
import { mapArea, reportedGate } from "./wayfinding.js";
import { LIFT } from "./annex.js";
import { assignedPress, pressAt, pressHint, ticketPresses } from "./dispatch.js";
import { entrances, audibleImpacts, canReportGate } from "./reinforcements.js";
import { mountWorkshopCurtains } from "./workshop-curtains.js";
import { powerAge } from "./factory-power.js";
import { mountGeneratorStarter } from "./generator-starter.js";
import { mountPowerPanel } from "./power-panel.js";
import { mapTrail } from "./walk-grid.js";
import { mapDirection, rallyGuide } from "./rally-guide.js";
import { braceSeconds, braceFootfalls, leftLeads } from "./brace-step.js";
import { infectedState } from "./infected-state.js";
import * as T from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { loadInfected, makeInfected } from "./infected.js";
import { infectedShadeMaterial } from "./infected-shadow.js";
import { transferSoundPath } from "./bay-acoustics.js";
import { floorAt, reachable, withinRescueReach } from "./route.js";
import {
  handoffHint,
  casePassHint,
  DEPOT,
  GENERATOR,
  atGenerator,
  atPack,
  packStations,
  PACK,
  RECORDER,
  DOCK,
  SWITCH,
  relayNear,
} from "./chapter.js";

import { mountRelay } from "./relay-scene.js";
import { mountSupplyPacks } from "./supply-cart.js";

// A responder has one live vocal take. Hits can arrive via a snapshot before the
// delayed impact presentation, so use the authoritative hit counter to cut it.
const crankEmitter = {...YARD_PHONES.crank, earY:YARD_PHONES.crank.y};

export function interruptYardAnswer(actor, next) {
  if (!actor.stopYardAnswer) return;
  if (next?.hp && !next.attack && next.hits === actor.sample?.hits) return;
  actor.stopYardAnswer();
  actor.stopYardAnswer = null;
}

export async function createCampaignView(scene, audio, props, fx) {
  const priorRoots = new Set(scene.children);
  mountShiftLog(scene);
  const rally = rallyGuide(() => state?.rescueAccess);
  const showLanding = mountLandingRegisters(scene);
  const showBell = mountReceivingBell(scene);
  const curtains = mountWorkshopCurtains(scene, (point, speed) => audio.curtainBrush(point, speed));
  const showPower = mountPowerPanel(scene);
  const stock = mountSupplyPacks(scene, props.supplyBox);
  const relay = mountRelay(scene, audio, props.recordCase);
  const [assets, relief, responseGates, annunciators, rover, dressing, yard] = await Promise.all([
    loadInfected(true), mountPumpRelief(scene, props.addMetalCollider), mountResponseGates(scene),
    mountGateAnnunciators(scene), mountRoverGuide(scene, audio),
    new GLTFLoader().loadAsync("assets/infected-listener/dressing.glb"), loadYard(scene, props), mountPumpReliefSign(scene), mountLampNote(scene),
  ]);
  // The shoulder beam strikes the layers of unbleached cotton at arm's length.
  dressing.scene.traverse(node => {
    if (node.isMesh) node.material.color.multiplyScalar(.34);
  });
  const responseFixtures = placeResponseFixtures();
  for (const mesh of responseFixtures.meshes) props.addMetalCollider(mesh);
  const actorCache = new Map(),
    actors = new Map();
  const { display: showStarter, pullTo } = mountGeneratorStarter(scene);
  const fixtures = scene.children.filter(root => !priorRoots.has(root));
  let outdoors = false;
  function showYard(active) {
    if (outdoors === active) return;
    outdoors = active;
    yard.show(active);
    for (const root of fixtures) {
      if (active) root.removeFromParent();
      else scene.add(root);
    }
  }
  let interruptedUntil = -Infinity;
  let state = null,
    receivedAt = 0,
    previousTime = 0,
    previousLiftProgress = 0,
    previewCaller = null,
    currentTime = 0,
    viewTime = 0;
  const contactPoint = new T.Vector3();
  function cachedActor(id, kind, caller = false, listener = false, shunter = false) {
    const key = id + ":" + kind + (shunter ? "-shunter" : listener ? "-listener" : caller ? "-caller" : "-walker");
    let actor = actorCache.get(key);
    if (!actor) {
      const avatar = makeInfected(assets[kind], id, caller ? props.respirator : null, caller, listener ? dressing.scene : null, shunter);
      avatar.attachShadow(infectedShadeMaterial());
      const soles = avatar.volumes.filter(v=>v.part === "leg" && v.end?.name.endsWith("Foot"));
      actor = { avatar, goggles:goggleView(avatar.root), stepCue: braceFootfalls(), plant(leading) {
        const side = leftLeads(actor.brace,avatar.root.rotation.y,id) === leading ? "left" : "right";
        const foot = soles.find(v=>v.side === side);
        if (foot) {
          foot.end.getWorldPosition(contactPoint);
          audio.distantStep(contactPoint, side === "left" ? 0 : 1, leading ? .64 : .38, contactPoint.y);
        }
      }, inhale: (pitch, delay) => audio.infected(avatar.root.position, "breath", pitch, delay) };
      actorCache.set(key, actor);
    }
    return actor;
  }
  // Keep inactive rigs in the cache, outside the scene's per-frame transform traversal.
  function displayRig(root, show) {
    root.visible = show;
    if (show) {
      if (root.parent !== scene) scene.add(root);
    } else root.removeFromParent();
  }
  function previewCrew(show) {
    for (const [id, kind] of [
      [0, 0],
      [1, 1],
      [3, 0],
    ]) {
      const { avatar } = cachedActor(id, kind);
      displayRig(avatar.root, show);
      if (show) {
        avatar.root.position.set((id - 1) * 0.45, 0, 0.3 - id * 0.6);
        avatar.update(0, { speed: 0, down: false });
      } else avatar.reset();
    }
  }
  function previewRelay(show) {
    relay.preview(show);
    if (show) {
      previewCaller = cachedActor(2, 0, true).avatar;
      displayRig(previewCaller.root, true);
      previewCaller.root.position.set(22.7, 0, -16.8);
      previewCaller.update(0, {speed:0, down:false, sleeping:true});
    } else if (previewCaller) {
      displayRig(previewCaller.root, false);
      previewCaller.reset();
      previewCaller = null;
    }
  }
  function clear() {
    showYard(false);
    audio.clearVoices();
    rover.clear();
    audio.pumpPressure(PUMP_JET, false);
    relief.update(null, 0);
    annunciators(null, 0);
    props.updateRoller(null, 0);
    rollerTrip = null;
    responseFixtures.update(null, 0);
    responseGates(null, 0, true);
    showLanding(-1);
    curtains(null, 0);
    showBell(null, 0);
    relay.display(null);
    showStarter(0, false);
    pullTo(null);
    stock.setState([], [], true);
    for (const a of actors.values()) {
      interruptYardAnswer(a);
      a.stopStartle?.();
      a.stopStartle = null;
      a.stopListening?.();
      a.stopListening = null;
      a.avatar.reset();
      a.goggles?.filterBroken(false);
      displayRig(a.avatar.root, false);
      a.sample = null;
      a.brace = null;
      a.stepCue(undefined);
    }
    actors.clear();
    state = null;
    interruptedUntil = -Infinity;
  }
  function frame(next, now, players) {
    if (state?.epoch !== next.epoch || next.stage !== "deliver" ||
        state?.cargo?.carrier !== next.cargo?.carrier || next.progress > 0) {
      interruptedUntil = -Infinity;
    } else if (state?.progress > 0 && next.progress === 0 &&
               next.cargo?.carrier != null && now > currentTime && now - currentTime < 0.5) {
      interruptedUntil = now + 2;
    }
    if (next.chapter === 1 && state?.epoch === next.epoch &&
        state.bellAt === null && Number.isFinite(next.bellAt) &&
        now - next.bellAt < 0.4) {
      audio.relayContact(bellHandle, "released");
      audio.dispatchSound(bellGong, "bell");
    }
    if (state?.epoch === next.epoch && next.waveCue) {
      const gate = entrances[next.waveCue.gate];
      for (const beat of audibleImpacts(next.waveCue, currentTime, now))
        audio.curtainImpact(gate, beat);
    }
    if (
      state?.epoch === next.epoch &&
      state.stage === "deliver" &&
      now > currentTime &&
      now - currentTime < 0.5
    ) {
      if (next.stage === "egress") audio.relayContact(DOCK, "latched");
      else if (next.stage === "deliver") {
        if (!state.cargo.docking && next.cargo.docking)
          audio.relayContact(DOCK, "seated");
        if (state.cargo.operating !== next.cargo.operating)
          audio.relayContact(
            SWITCH,
            next.cargo.operating ? "closed" : "released",
          );
      }
    }
    if (state?.epoch === next.epoch && now > currentTime && now-currentTime<0.5) {
      if (state.stage === "egress" && next.stage === "lift") audio.liftSound(LIFT, "gate");
      if (state.stage === "lift" && next.stage === "lift" && state.progress < 0.38 && next.progress >= 0.38)
        audio.liftSound(LIFT, "motor");
      if (state.stage === "lift" && next.stage === "won") audio.liftSound(LIFT, "arrival");
    }
    if (state?.pump && next.pump && state.epoch === next.epoch && now > currentTime && now - currentTime < 0.5) {
      if (next.pump.phase === "warning" && state.pump.phase !== "warning")
        audio.pumpRattle(PUMP_JET);
      if (state.pump.holder !== next.pump.holder)
        audio.drawerContact(PUMP_VALVE, next.pump.holder == null ? "close" : "open");
      if (state.pump.claimedBy == null && next.pump.claimedBy != null)
        audio.drawerContact(PUMP_CABINET, "take");
    }
    const currentTimeBeforeFrame = currentTime;
    const ticket = next.cargo?.dispatch;
    if (
      ticket &&
      state?.epoch === next.epoch &&
      state.cargo?.dispatch &&
      now > currentTime &&
      now - currentTime < 0.5
    ) {
      if (state.cargo.dispatch.posted === null && ticket.posted !== null)
        audio.dispatchSound(ticketPresses[ticket.posted], "stamp");
      if (!state.cargo.ambushed && next.cargo.ambushed)
        audio.dispatchSound(
          RECORDER,
          ticket.posted === ticket.manifest ? "quiet" : "bell",
        );
    }
    const advanced = now !== currentTime || state?.epoch !== next.epoch;
    if (advanced) {
      previousLiftProgress = state?.epoch === next.epoch && state.stage === "lift" ? state.progress : next.progress;
      previousTime = state?.epoch === next.epoch ? currentTime : now;
      currentTime = now;
      receivedAt = performance.now();
    }
    if (
      state?.epoch !== next.epoch ||
      (next.stage === "waiting" && state.stage !== "waiting")
    )
      clear();
    showYard(next.chapter === 3);
    rover.frame(next.guide, advanced);
    showLanding(landingRegister(next.stage, players));
    const age = powerAge(next, now);
    showPower(age);
    const starting = next.stage === "search" && next.progress > 0;
    showStarter(
      starting ? next.progress : 0,
      (age >= 0 && Number.isFinite(next.poweredAt)) || next.chapter === 2,
    );
    if (
      state?.epoch === next.epoch &&
      state.stage === "search" &&
      now > currentTimeBeforeFrame &&
      now - currentTimeBeforeFrame < 0.5
    ) {
      if (next.stage === "search" && starting !== state.progress > 0)
        audio.relayContact(GENERATOR, starting ? "closed" : "released");
      if (next.stage === "hold" && age >= 0 && age < 0.4) {
        const { volume, pan, cutoff } = audio.roomPlacement(GENERATOR);
        audio.sample(
          "impact_metal_medium_001.ogg",
          volume * 0.34,
          0.69,
          0,
          pan,
          Math.min(2900, cutoff),
        );
        audio.fixtureTick(GENERATOR);
      }
    }
    stock.setState(next.collected, players, !state);
    state = next;
    for (const e of next.enemies) {
      let a = actors.get(e.id);
      if (!a) {
        a = cachedActor(e.id, e.kind, !!e.call, !!e.listener, next.chapter === 3 && e.id === 0);
        actors.set(e.id, a);
      }
      const root = a.avatar.root;
      if (advanced) a.previous = a.sample ?? e;
      if (!root.visible || !a.sample) {
        displayRig(root, true);
        a.hydrate = true;
        root.position.set(e.x, floorAt(e.x, e.z), e.z);
        root.rotation.y = e.yaw;
      }
      interruptYardAnswer(a,e);
      if (a.sample && e.attack > 0 && a.sample.attack <= 0)
        audio.infected(root.position, "call");
      if (a.stopListening && (!e.hp || e.attack > 0 || e.brace || e.listener !== a.listenPhase)) {
        a.stopListening();
        a.stopListening = null;
      }
      if (!e.mateFall && a.stopStartle) {
        a.stopStartle();
        a.stopStartle = null;
      }
      a.sample = e;
    }
  }
  const stepSound = (point, take, weight) => audio.distantStep(point, take, weight, point.y);
  let rollerTrip = null, rollerJoint = 0;
  function update(dt, listener, peer) {
    if (outdoors) yard.shadows(performance.now()/1000);
    stock.update(dt);
    curtains(state, currentTime, listener, peer);
    showBell(state, currentTime);
    const interval = currentTime - previousTime;
    const t = interval > 0 ? Math.min(1, (performance.now() - receivedAt) / (1000 * interval)) : 1;
    const liftProgress = state?.stage === "lift"
      ? previousLiftProgress + (state.progress - previousLiftProgress) * t : 0;
    viewTime = previousTime + t * interval;
    if (outdoors) {
      yard.curtain(state?.yardAlarm, viewTime);
      yard.line(state?.yardLine, viewTime);
      const call = state?.yardLine;
      audio.railCrank(crankEmitter, state?.stage === "yard" && call?.clearedAt == null && call?.crank != null);
    }
    rover.update(t);
    const trolley = state?.cargo?.roller;
    props.updateRoller(trolley, viewTime);
    if (state?.stage === "deliver" && trolley && !trolley.ready && trolley.stoppedAt == null) {
      const progress = rackRollProgress(trolley, viewTime);
      // As the case crosses each bed section one pair of bearings ticks beneath it.
      const joint = Math.floor(progress * 12);
      if (rollerTrip === trolley.at && joint > rollerJoint && joint < 12)
        audio.rollerSound({x: ROLLER.load.x + (ROLLER.unload.x - ROLLER.load.x) * progress, z: ROLLER.z}, "joint");
      rollerTrip = trolley.at;
      rollerJoint = joint;
    } else rollerTrip = null;
    responseGates(state?.cargo?.response, viewTime, true);
    annunciators(reportedGate(state?.calls), viewTime);
    responseFixtures.update(state?.cargo?.response, viewTime);
    relief.update(state?.pump ?? null, viewTime);
    audio.pumpPressure(PUMP_JET, state?.pump?.phase === "spray");
    relay.display(state, listener, peer, dt, liftProgress, viewTime);
    if (
      !state ||
      ["departure", "won", "lost", "safehouse"].includes(state.stage)
    )
      return;
    for (const actor of actors.values()) {
      const { avatar, sample: e } = actor;
      if (!e) continue;
      avatar.root.visible = !(viewTime < e.spawnedAt);
      if (!avatar.root.visible) continue;
      const prior = actor.previous ?? e,
        root = avatar.root;
      const x = T.MathUtils.lerp(prior.x, e.x, t),
        z = T.MathUtils.lerp(prior.z, e.z, t);
      root.position.set(x, floorAt(x, z), z);
      root.rotation.y =
        prior.yaw +
        t *
          Math.atan2(Math.sin(e.yaw - prior.yaw), Math.cos(e.yaw - prior.yaw));
      const audibleMotion =
        e.hp &&
        (!e.sleeping || e.investigation) &&
        !["dormant", "winding"].includes(e.call) &&
        listener &&
        Math.hypot(e.x - listener.x, e.z - listener.z) < 11;
      const brace = e.brace && viewTime >= e.brace.at ? e.brace : prior.brace ?? actor.brace;
      const braceAge = brace && viewTime-brace.at;
      const beforeSwitch = e.clipBlend && viewTime < e.clipBlend.at && prior !== e;
      const clipSample = beforeSwitch ? prior : e;
      // A host tick can retire a fade while the interpolated render time is
      // still inside it. Keep that source until the viewer reaches its end.
      const transition = clipSample.clipBlend ?? (prior.clipBlend &&
        viewTime < prior.clipBlend.at + prior.clipBlend.duration ? prior.clipBlend : null);
      const pose = infectedState(clipSample, viewTime, prior);
      if (e.listener && viewTime < e.listenerAt && prior.listener) {
        pose.listener = prior.listener;
        pose.listenerAt = prior.listenerAt;
      }
      const landing = avatar.update(dt, {
        ...pose,
        poseTime: viewTime,
        corner: e.corner && viewTime >= e.corner.at ? e.corner : prior.corner ?? null,
        brace,
        braceAge,
        clipTime: clipSample.clipTime,
        clipBlend: transition,
        poseAge: viewTime - (beforeSwitch ? previousTime : currentTime),
        fallAge: Number.isFinite(e.downAt)
          ? Math.max(0, viewTime - e.downAt)
          : undefined,
        hydrate: actor.hydrate,
      }, audibleMotion && audio.playing && audio.enabled ? stepSound : undefined,
      audibleMotion && audio.playing && audio.enabled ? actor.inhale : undefined);
      actor.brace = brace;
      actor.stepCue(brace?.at,braceAge,!!e.hp && !actor.hydrate && audio.playing && audio.enabled,
        actor.plant);
      if (!e.brace && braceAge >= braceSeconds) actor.brace = null;
      if (landing) {
        audio.bodyLand(landing);
        fx.floorDust(landing);
      }
      actor.hydrate = false;
    }
  }
  function closePursuit(self) {
    return state.enemies.some(e => e.hp && (e.attack > 0 || e.speed > .5) &&
      Math.hypot(self.x - e.x, self.z - e.z) < 2.8 && reachable(self, e));
  }
  function hud(self, peer, mapOpen, computerPartner = false, holdingUse = false) {
    const enemies = state.enemies.filter(
      (e) => e.hp && !e.sleeping && e.call !== "dormant",
    ).length;
    const nearbyCall = state.enemies.some(
      (e) => e.call === "winding" && transferSoundPath(self, e) < 19,
    );
    const awaitingLine = state.stage === "yard" && state.yardLine && state.yardLine.clearedAt == null;
    const objective = chapterObjectives[objectiveKey(state)];
    const nearBuddy = !peer.hp && (state.rescueAccess == null
      ? withinRescueReach(self,peer) : state.rescueAccess === "clear");
    const nearGenerator = atGenerator(self);
    const nearDepot =
      Math.hypot(self.x - DEPOT.x, self.z - DEPOT.z) < 1.22 &&
      reachable(self, DEPOT);
    const myDrawer = nearDepot && !self.collected && atPack(self);
    const cargo = state.cargo;

    let taskHint = "";
    let stationHint = "";
    const waitingForBuddy = state.stage === "extract" ? landingSeat(self)
      : state.stage === "egress" && !!(cargo.boarded & (1 << self.id));
    if (state.stage === "yard") {
      const atCurtain = !state.yardAlarm && self.x >= YARD_ALARM.xMin && self.x <= YARD_ALARM.xMax && Math.abs(self.z-YARD_ALARM.z) < 2.7;
      if (atCurtain) taskHint = "按住 C，从铁链下面穿过";
      else if (awaitingLine) taskHint = railPhonePrompt(state.yardLine,self);
      else taskHint = state.yardArrived?.includes(self.id) ? "已到集合门，等搭档会合"
        : state.yardArrived?.includes(peer.id) ? "搭档已到集合门，前往北侧出口"
        : "接应已确认，两人在北门外会合";
      if (atCurtain || (awaitingLine && yardPhoneAt(self))) stationHint = taskHint;
    } else if (state.stage === "lift") taskHint = "货梯上行";
    else if (state.stage === "extract" && waitingForBuddy)
      taskHint = "已到安全屋 · 搭档在" + mapArea(peer) + "　Q 呼叫";
    else if (state.stage === "extract" && landingSeat(peer))
      taskHint = "搭档已到二层 · 前往安全屋终端";
    else if (state.stage === "egress")
      taskHint = waitingForBuddy ? "已进舱 · 搭档在" + mapArea(peer) + "　Q 呼叫进梯" :
        cargo.boarded ? "搭档已进舱 · 前往联络廊货梯" : state.guide ? roverHint(state.guide.phase) : "循亮起的货梯牌穿过装配间，两人在梯内集合";
    else if (cargo?.roller) {
      if (!cargo.roller.ready) taskHint = "记录箱正在向西输送 · 到辊道卸箱端接应";
      else if (atRollerEnd(self, false)) stationHint = taskHint = "E 从辊道取回记录箱";
      else taskHint = "记录箱已到西端 · 前往辊道接箱位";
    } else if (cargo?.carrier === self.id && atRollerEnd(self, true)) {
      stationHint = taskHint = "E 将记录箱放上辊道";
    } else if (droppedCase(state)) {
      taskHint = relayNear(self,cargo,1.15) ? "E 取回记录箱　Q 呼叫接应"
        : "记录箱掉在" + mapArea(cargo) + "　M 查看落点";
    } else if (cargo) {
      if (cargo.carrier == null)
        taskHint = relayNear(self, cargo, 1.15)
          ? "按 E 提起记录箱"
          : "前往记录箱　M 查看位置";
      else {
        stationHint = casePassHint(cargo, self.id, computerPartner) ||
          handoffHint(cargo, self, peer, state.progress, currentTime < interruptedUntil);
        taskHint = stationHint || (cargo.carrier === self.id
          ? "携行中 · 返回转运厅交接位　G 放下"
          : "掩护搭档，前往转运厅接收台");
      }
    }
    const ticket = cargo?.dispatch;
    const assigned = assignedPress(state, self.id);
    const partnerPress = assignedPress(state, peer.id);
    const press = state.stage === "recover" && ticket ? pressAt(self) : -1;
    const dispatchHint = pressHint(ticket, press, self.id);
    if (assigned) taskHint = "收货库西墙 · 压 " + assigned.code + " 号存根";
    if (state.stage === "recover" && ticket && !assigned && relayNear(self, cargo, 1.15))
      taskHint =
        ticket.posted === ticket.manifest
          ? "按 E 静音提箱"
          : ticket.posted !== null
            ? "票号不符 · 按 E 提箱会响铃"
            : partnerPress
              ? "搭档已接 " + partnerPress.code + " 号存根 · 现在按 E 提箱仍会响铃"
              : "按 E 直接提箱会响铃　/　Q 报票号请搭档销单";
    const pumpHint = pumpReliefPrompt(state.pump, self);
    const repair = repairPrompt(self, peer, cargo);
    const ammoHint = mapOpen ? "" : self.fieldAmmo > 0 ? "B 递给搭档 " + self.fieldAmmo + " 发步枪备弹"
      : peer.fieldAmmo > 0 && !self.reserve[1] ? "搭档按 B 可递给你步枪备弹" : "";
    let prompt = !self.hp
      ? self.aid
        ? rescuePrompt(self.aid, true)
        : "倒地　WASD 爬行 · Q 再次求救"
      : !peer.hp && nearBuddy
        ? peer.aid > 0 ? rescuePrompt(peer.aid, false)
          : holdingUse && Math.hypot(self.vx,self.vz) >= .1 ? "继续按住 E，停稳后开始救援"
          : "停下并按住 E 救援队友"
        : !peer.hp && state.rescueAccess === "blocked" ? "绕过遮挡，靠近搭档后按住 E"
        : !peer.hp
          ? "搭档倒地 · M 查看救援位置"
          : (self.fieldPatching || peer.fieldPatching) ? repair
          : waitingForBuddy || state.stage === "lift"
            ? taskHint
          : pumpHint ? pumpHint
          : dispatchHint
            ? dispatchHint
            : taskHint &&
                (stationHint || (cargo?.carrier === null && relayNear(self, cargo, 1.15)))
              ? taskHint
              : myDrawer
                ? "按住 E 搜取个人补给 · 0" + (self.id + 1) + " 号抽盘　" +
                  Math.round((self.looting / PACK.searchTime) * 100) +
                  "%"
                : nearDepot && !self.collected ? "靠近 0" + (self.id+1) + " 号抽盘"
                : self.patching > 0
                  ? "正在修补护甲　" +
                    Math.round((self.patching / PACK.patchTime) * 100) +
                    "%"
                  : state.stage === "search" && state.bellAt === null && atBellHandle(self)
                    ? "E 拉收货铃 · 铃响在库内"
                  : state.stage === "search" && nearGenerator
                    ? "按住 E 启动发电机　" +
                      Math.round(state.progress * 100) +
                      "%"
                    : state.chapter === 1 && atShiftLog(self)
                    ? state.logReader == null ? "E 查看夜班交接单" : "夜班交接 · 备品在收货库推车上"
                    : repair ? repair
                    : ammoHint ? ammoHint
                    : self.patches && self.hp < 100
                      ? "停下并按住 H 修补护甲"
                      : !self.ammo[self.slot] && !self.reserve[self.slot]
                        ? "备弹耗尽　1 / 2 切枪　V 推击"
                        : taskHint || "M 查看任务位置";
    const warning = canReportResponse(state.stage, cargo?.response, currentTime, self) &&
      !reportedGate(state.calls) && peer.hp
      ? responseEntries[cargo.response.gate].name + "检修门　Q 报告增援来向" : "";
    const hearGate = canReportGate(
      state.stage,
      state.waveCue,
      currentTime,
      self,
    );
    if (prompt === "M 查看任务位置") {
      if (hearGate) prompt = "Q 告诉搭档哪扇门响了";
      else if (closePursuit(self)) prompt = "";
      else if (state.chapter === 1 && readingLampNote(self)) prompt = lampNoteText;
    }
    return {
      mission:
        (assigned ? "第二章 · 去收货库销 " + assigned.code + " 号存根" : objective) +
        (state.stage === "hold" ? "　" + state.wave + "/3 批" : "") +
        (warning ? "　·　" + warning : "") +
        (hearGate && currentTime < state.waveCue.arrival
          ? "　·　" + entrances[state.waveCue.gate].name + "门口异响"
          : ""),
      channels:
        "护甲 " +
        self.hp +
        (computerPartner ? "　/　电脑搭档 " : "　/　搭档 ") +
        (peer.hp || "倒地") +
        "　/　感染者 " +
        enemies +
        (nearbyCall ? "　·　呼号者在吸气" : ""),
      prompt,
    };
  }
  function settleFilter(gear) {
    const a = actors.get(gear.infectedId);
    if (gear.material === "glass") a?.goggles?.filterBroken(!!a.sample?.goggleCrack);
  }
  return {
    frame,
    rally,
    mapDirection,
    trail: mapTrail(),
    previewCrew,
    previewRelay,
    casePassHand: relay.passHand,
    previewYard(show) {
      showYard(show);
      for (const [id,kind,x,z] of [[0,0,99.1,-1.9],[1,1,103.4,4.5]]) {
        const {avatar} = cachedActor(id,kind,false,false,id === 0);
        displayRig(avatar.root,show);
        if (show) {
          avatar.root.position.set(x,floorAt(x,z),z);
          avatar.update(0,{speed:0,down:false});
        } else avatar.reset();
      }
    },
    pullTo,
    stockHandle: stock.handlePoint,
    pumpHandPoint: relief.handPoint,
    lineHandPoint: yard.lineHandPoint,
    update,
    clear,
    hud,
    yardAnswer(id, onTake, endCaption) {
      const actor = actors.get(id);
      if (!actor?.sample?.hp || !actor.sample.yardLurker || actor.sample.attack > 0) return;
      interruptYardAnswer(actor);
      const stop = audio.yardAnswer(actor.avatar.root.position, onTake);
      actor.stopYardAnswer = () => { stop?.(); endCaption?.(); };
    },
    listenerCue(event, onTake, endCaption) {
      const actor = actors.get(event.infectedId);
      if (!actor?.sample?.hp || actor.sample.listener !== event.cue) return;
      actor.stopListening?.();
      const stop = audio.listenerCue(event, actor.avatar.root.position, onTake);
      actor.listenPhase = event.cue;
      actor.stopListening = () => { stop?.(); endCaption?.(); };
    },
    startleVoice(id, onTake, endCaption) {
      const actor = actors.get(id);
      if (!actor?.sample?.mateFall) return;
      const stop = audio.startle(actor.avatar.root.position, onTake);
      actor.stopStartle = () => {
        stop?.();
        endCaption?.();
      };
    },
    voicePosition(id) {
      return actors.get(id)?.avatar.root.position;
    },
    get viewTime() {
      return viewTime;
    },
    get state() {
      return state;
    },
    get finished() {
      return ["departure", "safehouse", "won", "lost"].includes(state?.stage);
    },
    depotFor(self) {
      if (state?.chapter === 3) return null;
      if (state?.chapter === 1) return supplyRoute(state, self);
      return self.collected ? null : packStations[self.id];
    },
    syncFilters(queued) {
      for (const [id,a] of actors) {
        if (a.goggles) a.goggles.filterBroken(!!a.sample?.goggleCrack, queued?.(id));
      }
    },
    settleFilter,
    goggleHit(gear) {
      settleFilter(gear);
      actors.get(gear.infectedId)?.goggles?.contact(gear, fx, audio);
    },
    hit(id, dir, region = { part: "torso" }, point) {
      const avatar = actors.get(id)?.avatar;
      if (!avatar) return;
      let nearest = avatar.volumes.find((v) => v.bone.name === region.bone);
      if (!nearest && region.side && point) {
        for (const v of avatar.volumes) {
          if (v.part !== region.part || v.side !== region.side) continue;
          if (
            !nearest ||
            v.pos.distanceToSquared(point) <
              nearest.pos.distanceToSquared(point)
          )
            nearest = v;
        }
      }
      avatar.hit(dir, region.part, nearest?.bone, region.side);
    },
  };
}
