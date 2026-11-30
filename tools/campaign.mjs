import { hearIndoor, noticeIndoor, rememberContact } from "./indoor-watch.mjs";
import { advanceDoorwayBrake, doorwayPressure, doorwayPace } from "../src/doorway-crowd.js";
import { shoulderPassFor } from "../src/shoulder-pass.js";
import { claimHistory, historyEventLimit, priorChapters } from "./action-history.mjs";
import { mapArea } from "../src/wayfinding.js";
import { YARD_ALARM, crossYardChain } from "../src/yard-alarm.js";
import { YARD_ENTRY, YARD_PHONES, yardPhoneAt, yardPhoneReach } from "../src/yard.js";
import { atMuster, scanYard, yardGoal, yardGunshot, yardFootsteps, yardHearSeconds, yardPatrols, yardReservePosts, wakeYardReserve } from "./yard-watch.mjs";
import { LISTENER_HOME, hearListener, listenForFootsteps, listenerDestination } from "../src/listener.js";
import { braceSeconds, pushTravel, emptyBracePose, sampleBrace } from "../src/brace-step.js";
import { advancePumpRelief, inPumpSpray, newPumpRelief, PUMP_JET, blocksPumpFixture, placePumpFixtures } from "../src/pump-relief.js";
import { atShiftLog } from "../src/shift-log.js";
import { advanceCasePass, casePassStance, clearCasePass, releaseCaseGrip } from "../src/case-pass.js";
import { chaseHeading, inSwipeLane, lookAlong, strikeBearing, turnIntoSwipe } from "../src/infected-swing.js";
import { atRollerEnd, caseHandPose, rackTravelSeconds, rollerCasePose } from "../src/case-roller.js";
import { ROLLER } from "../src/transfer-gallery.js";
import { droppedCase, releaseCase } from "../src/case-drop.js";
import { atVest } from "../src/field-repair.js";
import { rescueSeconds } from "../src/rescue.js";
import { atBellHandle, bellGong, bellStop, sleeperHome } from "../src/receiving-bell.js";
import { blocksRoverGuide, haltRoverGuide, roverGuideFrame, roverDeckHeight, newRoverGuide, stepRoverGuide, turnRoverHead } from "../src/rover-guide.js";
import { aboardLift } from "../src/annex.js";
import { advancePress, newDispatch, releasePress } from "../src/dispatch.js";
import { transferSoundPath } from "../src/bay-acoustics.js";
import { benchActionSeconds, handoffCount, repairedArmor } from "../src/safehouse.js";
import { entrances, occupiedCurtainSides, warningSeconds } from "../src/reinforcements.js";
import { chooseGate, entryPoints, exposedEntry, reserveCapacity, reserveCount } from "./wave-entry.mjs";
import { Raycaster, Vector3 } from "three";
import { advanceCrowdGait, deathBlendSeconds, impactBalanceSeconds, mateFallPause, mateFallDuration } from "../src/infected-state.js";
import {
  advanceInfectedPose,
  intersectInfected,
  reactToContact,
} from "./infected-contact.mjs";
import { baySoundPath } from "../src/bay-acoustics.js";
import { callType, callValid } from "../src/squad-radio.js";
import { lampRange, lampAngle, setBeamDirection, setShoulderOrigin } from "../src/shoulder-beam.js";
import { eyeHeight } from "../src/stance.js";
import { geometryGLTF } from "./infected-rigs.mjs";
import { Arena, sceneOccludes } from "./arena.mjs";
import {
  canStep,
  movePlayer,
  floorAt,
  nearTerminal,
  reachable,
  withinRescueReach,
  rescueAccess,
} from "../src/route.js";
import {
  CALL_DURATION,
  DEPOT,
  atGenerator,
  atPack,
  PACK,
  RECORDER,
  DOCK,
  relayNear,
  atHandoff,
} from "../src/chapter.js";
import {
  crossing, responseAnswerDelay, responseClosingSeconds, responseDoorDelay, responseHoldOpen,
  responseEntries, responseStrikeDelay, stepThroughHatch,
} from "../src/response-entry.js";
import { holdResponseDoor, placeResponseFixtures } from "../src/response-fixtures.js";
import { crowdWaypoint, choosePursuit, pursuitField, nextStep } from "./pursuit.mjs";
const pumpSurfaces = placePumpFixtures((await geometryGLTF("pump-relief/relief-station.glb")).scene);
// Rigid geometry is shared for synchronous host ray queries. Rooms supply their own pose.
const roverHull = (await geometryGLTF("rover-unit/service.glb")).scene;
const roverHead = roverHull.getObjectByName("RoverHead");
const restHead = roverHead.quaternion.clone();
const hullCast = new Raycaster(), hullCentre = new Vector3();
function guideContact(guide, ray, limit) {
  if (!guide) return null;
  const y = roverDeckHeight(guide.x,guide.z);
  hullCentre.set(guide.x, y + .69, guide.z);
  if (ray.distanceSqToPoint(hullCentre) > .80 ** 2) return null;
  roverHull.position.set(guide.x,y,guide.z);
  roverHull.rotation.y = guide.yaw;
  roverHead.quaternion.copy(restHead);
  roverHead.rotateY(guide.headYaw);
  roverHull.updateMatrixWorld(true);
  hullCast.set(ray.origin, ray.direction);
  hullCast.near = .012;
  hullCast.far = limit;
  const hit = hullCast.intersectObject(roverHull, true)[0];
  return hit ? {distance:hit.distance, surface:"metal", movingFixture:true,
    normal:hit.face.normal.clone().transformDirection(hit.object.matrixWorld), target:null} : null;
}

const fallNoticeDelay = .40;
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const obstacle = (unit) => ({ hp: unit.hp, root: { position: unit }, infected: Number.isInteger(unit.kind) });
const beamOrigin = new Vector3(), forward = new Vector3(), toSleeper = new Vector3();
let beamDistance = 0;
const beamEdge = Math.cos(lampAngle);
const lampSight = new WeakMap();
function beamStrength(player, sleeper) {
  if (!player.lamp) return 0;
  setShoulderOrigin(beamOrigin, player.x, floorAt(player.x, player.z) + eyeHeight(player.crouch), player.z, player.yaw);
  toSleeper.set(sleeper.x, floorAt(sleeper.x, sleeper.z) + 1.42, sleeper.z).sub(beamOrigin);
  beamDistance = toSleeper.length();
  if (beamDistance >= lampRange || beamDistance < 0.01) return 0;
  toSleeper.divideScalar(beamDistance);
  const alignment = setBeamDirection(forward, player.yaw, player.pitch).dot(toSleeper);
  if (alignment <= beamEdge) return 0;
  const cone = Math.min(1, (alignment - beamEdge) / (1 - beamEdge) * 1.5);
  return (1 - beamDistance / lampRange) * cone * 0.72;
}
function lightStimulus(player,sleeper,surfaces) {
  const strength=beamStrength(player,sleeper);
  if (!strength) return 0;
  if (surfaces) return sceneOccludes(beamOrigin,toSleeper,beamDistance,surfaces) ? 0 : strength;
  // The collision mesh is fixed. Pitch and exposure still update on every simulation step.
  let sight = lampSight.get(player);
  if (!sight) {
    sight = { origin: new Vector3(), x: NaN, z: NaN, blocked: false };
    lampSight.set(player, sight);
  }
  if (sight.x !== sleeper.x || sight.z !== sleeper.z || !sight.origin.equals(beamOrigin)) {
    sight.x = sleeper.x;
    sight.z = sleeper.z;
    sight.origin.copy(beamOrigin);
    sight.blocked = sceneOccludes(beamOrigin, toSleeper, beamDistance);
  }
  return sight.blocked ? 0 : strength;
}
const patrolLight={aim:beamStrength,visible:lightStimulus};
function crowdObstacles(actor, units) {
  return units.filter(u => u !== actor && u.hp && distance(actor, u) < 1 && reachable(actor, u)).map(obstacle);
}
function moveInCrowd(enemy, waypoint, neighbors, dt, blocks, speed = enemy.kind ? 2.15 : 1.46) {
  const dx = waypoint.x - enemy.x,
    dz = waypoint.z - enemy.z,
    length = Math.hypot(dx, dz);
  if (length < 0.018) return;
  if (enemy.alert && !enemy.listener && !enemy.call)
    enemy.doorwayBrake = advanceDoorwayBrake(enemy.priorDoorwayBrake ?? 0,
      doorwayPressure(enemy,dx/length,dz/length,neighbors),dt);
  const step = Math.min(length, dt * doorwayPace(speed,enemy.doorwayBrake ?? 0)),
    from = { x: enemy.x, z: enemy.z };
  const angle = Math.atan2(dx, dz),
    side = enemy.id % 2 ? 1 : -1;
  for (const offset of [
    0,
    0.65 * side,
    -0.65 * side,
    1.3 * side,
    -1.3 * side,
  ]) {
    const turn = angle + offset;
    movePlayer(enemy, Math.sin(turn) * step, Math.cos(turn) * step, neighbors, blocks);
    if (distance(enemy, from) > step * 0.25) break;
    enemy.x = from.x;
    enemy.z = from.z;
  }
  enemy.speed = distance(enemy, from) / dt;
  if (enemy.speed > 0.03)
    enemy.yaw = chaseHeading(enemy.yaw, enemy.x - from.x, enemy.z - from.z, dt);
}
function inReach(enemy, player, range) {
  return (
    player?.hp &&
    distance(enemy, player) < range &&
    Math.abs(floorAt(enemy.x, enemy.z) - floorAt(player.x, player.z)) < 0.65 &&
    reachable(enemy, player)
  );
}
function prepareSwipe(enemy, target, dt) {
  const facing = Math.atan2(target.x - enemy.x, target.z - enemy.z);
  const previousYaw = enemy.yaw;
  enemy.yaw = turnIntoSwipe(previousYaw, facing, dt);
  enemy.turningToSwipe = !enemy.listener && !enemy.call && enemy.yaw !== facing && enemy.yaw !== previousYaw;
  if (enemy.cool <= 0 && enemy.yaw === facing) {
    enemy.attack = .64;
    enemy.swipeMissed = false;
    enemy.cool = 1.65;
    enemy.victimId = target.id;
  }
}
function strike(target, damage, now) {
  target.hp = Math.max(0, target.hp - damage);
  target.hitEvent++;
  target.interrupted = true;
  if (!target.hp) {
    target.deaths++;
    target.respawnAt = Infinity;
    target.downAt = now;
    target.crouch = target.aim = false;
    target.reloadAt = 0;
    target.vx = target.vz = 0;
    target.input = { dx: 0, dz: 0 };
  }
}
const approach = [
  [-0.6, -7.2],
  [0.6, -11.5],
  [9, -3.8],
  [19.8, -3.3],
];
export class Campaign extends Arena {
  downedSpeed = 0.54;
  guide = null;
  blocksMovement = (x, z, r) => blocksRoverGuide(this.guide, x, z, r) ||
    blocksPumpFixture(x, z, r) || this.responseFixtures.blocks(x, z, r);
  constructor(store = null) {
    const fixtures = placeResponseFixtures();
    super([...pumpSurfaces, ...fixtures.meshes]);
    this.responseFixtures = fixtures;
    this.store = store;
    this.refreshSave();
  }
  refreshSave() {
    const result = this.store?.read();
    this.saved = result?.record ?? null;
    this.saveRecovered = result?.recovered === true;
    this.saveWarning = result?.warning ?? null;
  }
  get savedChapter() {
    if (!this.saved) return null;
    return this.saved.map === "night-yard" ? 3 : 2;
  }
  lobbyBrief() {
    const playing = !["waiting","departure","won","lost"].includes(this.stage);
    return { liveChapter: playing ? this.chapter : null, savedChapter: this.savedChapter };
  }
  saveChoices = [null, null];
  saveResult = null;
  saveRevision = 0;
  stage = "waiting";
  chapter = 1;
  checkpoint = null;
  damageHistory = [];
  checkpointShots = 0;
  damageRevision = 0;
  radio = new Map();
  radioSerial = 0;
  startedAt = 0;
  history = [];
  chapterEvents = [];
  omittedEvents = 0;
  poweredAt = null;
  starterSeat = null;
  cargo = null;
  enemies = [];
  epoch = 0;
  curtainEpoch = -1;
  curtainSides;
  progress = 0;
  nextWave = 0;
  bellAt = null;
  pump = null;
  logReader = null;
  cartSighted = false;
  waveAt = 0;
  waveCue = null;
  waveReserve = null;
  waveRestUntil = null;
  usedGates = [];
  reliefUntil = 0;
  fields = new Map();
  votes = new Set();
  yardVotes = new Set();
  spawn(p) {
    super.spawn(p);
    Object.assign(p, {
      x: p.id ? 0.65 : -0.65,
      z: 4,
      yaw: 0,
      aid: 0,
      downAt: null,
      ammo: [6, 12],
      reserve: [4, 6],
      collected: false,
      patches: 0,
      looting: 0,
      patching: 0,
      fieldPatching: 0,
      fieldPatchSpent: false,
      useLatch: false,
      interrupted: false,
      shoveAt: 0,
      listenerStride: 0,
    });
  }
  reloadAmount(p) {
    return Math.min(super.reloadAmount(p), p.reserve[p.slot]);
  }
  finishReload(p) {
    const amount = this.reloadAmount(p);
    p.ammo[p.slot] += amount;
    p.reserve[p.slot] -= amount;
  }
  shove(p) {
    if (this.now < p.shoveAt || p.reloadAt) return;
    p.shoveAt = this.now + 1.15;
    this.interruptCaseGrip(p);
    const hit = this.enemies
      .filter(
        (e) =>
          e.hp &&
          inReach(p, e, 1.55) &&
          -Math.sin(p.yaw) * (e.x - p.x) - Math.cos(p.yaw) * (e.z - p.z) >
            0.52 * distance(p, e),
      )
      .sort((a, b) => distance(p, a) - distance(p, b))[0];
    const direction = new Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
    if (hit) {
      const dx = hit.x - p.x,
        dz = hit.z - p.z,
        d = Math.max(0.01, distance(p, hit));
      this.interruptMateFall(hit);
      const prior = hit.brace;
      hit.shoulderPass = null;
      hit.balance = null;
      hit.brace = { at: this.now, x: hit.x, z: hit.z, dx: dx/d, dz: dz/d };
      if (prior && this.now > prior.at) {
        hit.brace.carry = sampleBrace(emptyBracePose(),prior,this.now-prior.at,
          hit.x,hit.z,hit.yaw,hit.id);
      }
      hit.speed = 0;
      hit.hp--;
      this.disturbCaller(hit);
      hit.hits++;
      hit.attack = 0;
      if (!hit.listener) { hit.alert = true; rememberContact(hit,p,this.now); }
      hit.yardHear=null;
      if (hit.listener) hearListener(hit,p,this.now,1.6,true,this.listenerCue);
      if (hit.sleeping) this.wakeSleeper(hit, p);
      hit.stun = Math.max(hit.stun || 0, braceSeconds);
      hit.cool = Math.max(hit.cool, 0.7);
      if (!hit.hp) this.downInfected(hit, p);
    }
    this.emit("shove", {
      actor: p.id,
      infectedId: hit?.id ?? null,
      dir: direction.toArray(),
      down: hit?.hp === 0,
      point: hit ? [hit.x, floorAt(hit.x, hit.z) + 1.1, hit.z] : null,
    });
  }
  emit(kind, data) {
    super.emit(kind, kind === "shot" ? { ...data, at: this.now } : data);
    if (kind === "shot") {
      const { origin, point, normal, surface } = data;
      this.damageHistory.push({
        eid: this.eventId,
        at: this.now,
        origin,
        point,
        normal,
        surface: data.movingFixture ? null : surface,
      });
      const shooter = this.players.get(data.actor);
      if (shooter && this.stage === "search") hearIndoor(this.enemies,shooter,this.now,20,true);
      if (shooter && this.stage === "yard") yardGunshot(this.enemies,shooter,this.now);
      if (shooter)
        for (const e of this.enemies) {
          if (e.listener) hearListener(e,shooter,this.now,16,true,this.listenerCue);
          if (e.hp && e.sleeping && !e.yardPost && baySoundPath(e, shooter) < 10.5)
            this.wakeSleeper(e, shooter);
        }
    }
  }
  listenerCue = (e, cue) => {
    this.emit("listener", {infectedId:e.id, cue, at:this.now, x:e.x, z:e.z});
  };
  rememberAction(kind, actor, place, target) {
    if (this.chapterEvents.length === historyEventLimit) {
      this.chapterEvents.shift();
      this.omittedEvents++;
    }
    this.chapterEvents.push({kind, seconds:Math.floor(this.now-this.startedAt), actor:actor.id,
      area:mapArea(place), ...(target && {target:target.id})});
  }
  resetReport() {
    this.report = null;
    this.chapterEvents = [];
    this.omittedEvents = 0;
    this.startedAt = this.now;
    for (const p of this.players.values()) {
      p.startKills = p.kills;
      p.rescues = 0;
      p.carriedMeters = 0;
    }
  }
  finishChapter(outcome) {
    haltRoverGuide(this.guide);
    if (outcome === "lost" && this.cargo?.roller) {
      const roller = this.cargo.roller;
      roller.stoppedAt = this.now;
      const pose = rollerCasePose(roller, this.now);
      this.cargo.x = pose.x;
      this.cargo.z = pose.z;
    }
    for (const enemy of this.enemies) this.interruptMateFall(enemy);
    for (const p of this.players.values()) p.fieldPatching = 0;
    this.report = {
      chapter: this.chapter,
      lastStage: this.stage,
      seconds: Math.floor(this.now - this.startedAt),
      crew: [0, 1].map((id) => {
        const p = this.players.get(id);
        return {
          id,
          kills: p.kills - p.startKills,
          rescues: p.rescues,
          ...(this.chapter === 1
            ? { collected: p.collected }
            : this.chapter === 3 ? { assembled: atMuster(p) } : {
                meters: Math.round(p.carriedMeters),
                ...(outcome === "won"
                  ? { role: this.cargo.finalCourier === id ? "courier" : "operator" }
                  : {}),
              }),
        };
      }),
    };
    const page = {...this.report, outcome:outcome === "lost" ? "lost" : "won",
      events:this.chapterEvents.slice(), omitted:this.omittedEvents};
    if (this.chapter === 3) {
      const alarm = this.yardAlarm;
      page.chain = alarm ? {
        status:"rattled", actor:alarm.by, seconds:Math.floor(alarm.at-this.startedAt),
        area:mapArea({x:alarm.x,z:YARD_ALARM.z}),
        reply:this.yardAnswerDue ? "pending" : this.yardAnswer ? "answered" : "none",
        ...(this.yardAnswer && {answer:{...this.yardAnswer}}),
      } : {status:outcome === "won" ? "quiet" : "untripped"};
    }
    this.history = [...priorChapters(this.history,this.chapter),page];
    this.stage = outcome;
  }
  begin() {
    this.history = [];
    this.logReader = null;
    this.cartSighted = false;
    this.bellAt = null;
    this.poweredAt = null;
    this.pump = null;
    this.starterSeat = null;
    this.saveResult = null;
    this.saveChoices = [null, null];
    this.resetReport();
    this.damageHistory = [];
    this.checkpointShots = 0;
    this.damageRevision++;
    this.epoch++;
    this.stage = "search";
    this.chapter = 1;
    this.guide = null;
    this.checkpoint = null;
    this.cargo = null;
    this.progress = this.nextWave = 0;
    this.waveCue = null;
    this.waveReserve = null;
    this.waveRestUntil = null;
    this.usedGates = [];
    this.reliefUntil = 0;
    this.enemies = [];
    this.fields.clear();
    this.votes.clear();
    this.yardVotes.clear();
    this.populate(approach);
    for (const e of this.enemies) e.indoor = {until:0};
    this.populate([[sleeperHome.x, sleeperHome.z]], {
      sleeping: true,
      suspicion: 0,
      listening: false,
      nextBreath: this.now,
      heardBreath: new Set(),
      lastBreath: -Infinity,
    });
  }
  enterSafehouse(players) {
    this.lastBenchRepair = null;
    this.benchActions = [null, null];
    for (const player of players) {
      player.vx = player.vz = 0;
      player.aim = player.crouch = false;
      player.reloadAt = 0;
    }
    this.checkpointShots = this.damageHistory.length;
    this.finishChapter("safehouse");
    this.votes.clear();
    this.yardVotes.clear();
    this.captureKits(players);
    this.persistCheckpoint();
  }
  captureKits(players) {
    this.checkpoint = new Map(
      players.map((p) => [
        p.id,
        {
          x: p.x,
          z: p.z,
          yaw: p.yaw,
          pitch: p.pitch,
          lamp: p.lamp,
          hp: p.hp,
          slot: p.slot,
          ammo: [...p.ammo],
          reserve: [...p.reserve],
          collected: p.collected,
          patches: p.patches,
          kills: p.kills,
          deaths: p.deaths,
        },
      ]),
    );
  }
  persistCheckpoint() {
    this.saveRevision++;
    if (!this.store) return;
    try {
      this.saved = this.store.write({
        version: this.chapter === 3 ? 2 : 1,
        map: this.chapter === 3 ? "night-yard" : "blackout-east",
        savedAt: this.chapter === 3 ? this.yardCheckpointTime.savedAt : Date.now(),
        clock: this.chapter === 3 ? this.yardCheckpointTime.clock : this.now,
        crew: [this.checkpoint.get(0), this.checkpoint.get(1)],
        history:priorChapters(this.history, this.chapter === 3 ? 3 : 2),
        damage: this.damageHistory.slice(0, this.checkpointShots),
      });
      this.saveResult = "saved";
      this.saveWarning = null;
    } catch (error) {
      this.saveResult = "failed";
      this.saveWarning = error.code === "CHECKPOINT_BUSY"
        ? "另一个房间正在保存。请稍后点“重试保存”，保存本队的装备。"
        : this.chapter === 3
          ? "编组场入口仅保存在本场。请检查房主磁盘空间和写入权限。"
          : "安全屋仅保存在本场。请检查房主磁盘空间和写入权限。";
      console.warn("战役存档写入失败", error.message);
    }
  }
  handoff(p, item, amount) {
    if (this.votes.size) return;
    const partner = this.players.get(1 - p.id);
    if (
      !Number.isSafeInteger(amount) ||
      amount < 1 ||
      amount > handoffCount(item, p, partner)
    )
      return;
    // Persist both halves in one checkpoint so retries restore the same loadouts.
    for (const [player, delta] of [
      [p, -amount],
      [partner, amount],
    ]) {
      const kit = this.checkpoint.get(player.id);
      if (item === "rifle") {
        player.reserve[1] += delta;
        kit.reserve[1] = player.reserve[1];
      } else {
        player.patches += delta;
        kit.patches = player.patches;
      }
    }
    this.persistCheckpoint();
  }
  repairAtBench(donor, request) {
    const target = this.players.get(request.target);
    if (this.votes.size || !target || target.hp <= 0 || target.hp >= 100 ||
        donor.patches < 1 || request.packs !== donor.patches || request.armor !== target.hp) return;
    const previous = target.hp;
    target.hp = repairedArmor(previous);
    donor.patches--;
    this.checkpoint.get(target.id).hp = target.hp;
    this.checkpoint.get(donor.id).patches = donor.patches;
    this.benchActions[donor.id] = { target:target.id, at:this.now };
    this.lastBenchRepair = { at: this.now, donor: donor.id, target: target.id, before: previous, after: target.hp };
    this.persistCheckpoint();
  }
  chooseDeparture(p, m) {
    if (
      m.kind !== "choose-start" ||
      m.epoch !== this.epoch ||
      !["new", 0, 1].includes(m.pick)
    )
      return;
    this.saveChoices[p.id] = m.pick;
    this.saveRevision++;
    const [a, b] = this.saveChoices;
    if (a === "new" && b === "new") {
      this.begin();
      return;
    }
    if (!Number.isInteger(a) || !Number.isInteger(b) || a === b) return;
    const record = this.saved;
    this.history = claimHistory(record.history ?? [], [a,b]);
    this.checkpoint = new Map([
      [0, record.crew[a]],
      [1, record.crew[b]],
    ]);
    this.damageHistory = record.damage.map((e) => ({
      ...e,
      at: this.now - (record.clock - e.at),
    }));
    this.checkpointShots = this.damageHistory.length;
    this.eventId = Math.max(this.eventId, this.damageHistory.at(-1)?.eid ?? 0);
    this.damageRevision++;
    this.saveChoices = [null, null];
    if (record.map === "night-yard") {
      this.yardCheckpointTime = {savedAt:record.savedAt, clock:record.clock};
      this.startYard(false);
    } else this.startRelay();
  }
  startRelay() {
    this.pump = null;
    this.waveReserve = null;
    this.logReader = null;
    this.cartSighted = false;
    if (this.stage === "lost") {
      this.damageHistory.length = this.checkpointShots;
      this.damageRevision++;
    }
    this.epoch++;
    this.chapter = 2;
    this.history = priorChapters(this.history,2);
    this.guide = newRoverGuide();
    this.bellAt = null;
    this.stage = "recover";
    this.progress = 0;
    this.nextWave = 0;
    this.enemies = [];
    this.fields.clear();
    this.votes.clear();
    this.yardVotes.clear();
    this.events = [];
    this.restoreKits();
    this.resetReport();
    this.cargo = {
      ...RECORDER,
      dispatch:newDispatch(this.epoch),
      finalCourier: null,
      pass:null,
      passInvite:0,
      roller: null,
      boarded: 0,
      carrier: null,
      dropped: false,
      ambushed: false,
      response: null,
      operating: false,
      docking: false,
    };
    this.populate([[11.2,-13.4]]);
    this.populate([[LISTENER_HOME.x, LISTENER_HOME.z]], {kind:0, listener:"idle", listenerAt:this.now});
    this.populate([[22.7, -16.8]], { call: "dormant", callLeft: 0 });
  }
  restoreKits() {
    for (const p of this.players.values()) {
      const saved = this.checkpoint.get(p.id);
      this.spawn(p);
      Object.assign(p, saved, {
        ammo: [...saved.ammo],
        reserve: [...saved.reserve],
      });
    }
  }
  startYard(fromLift) {
    if (fromLift) {
      this.yardCheckpointTime = {savedAt:Date.now(), clock:this.now};
      this.captureKits([...this.players.values()]);
      for (const [id,kit] of this.checkpoint) {
        kit.x=YARD_ENTRY.x+(id ? .65 : -.65);
        kit.z=YARD_ENTRY.z;
        kit.yaw=kit.pitch=0;
      }
    }
    this.epoch++;
    this.chapter=3;
    this.history = priorChapters(this.history,3);
    this.stage="yard";
    this.guide=this.cargo=this.pump=this.waveCue=this.waveReserve=null;
    this.poweredAt=this.bellAt=this.starterSeat=this.logReader=null;
    this.cartSighted=false;
    this.progress=this.nextWave=0;
    this.enemies=[];
    this.events=[];
    this.fields.clear();
    this.radio.clear();
    this.votes.clear();
    this.yardVotes.clear();
    this.damageHistory=[];
    this.checkpointShots=0;
    this.damageRevision++;
    this.yardScanAt=this.now;
    this.yardAlarm=null;
    this.yardLine={progress:0, crank:null, line:null, clearedAt:null};
    this.yardAnswer=null;
    this.yardAnswerDue=false;
    this.restoreKits();
    for (const p of this.players.values()) p.listenerStride=0;
    this.resetReport();
    for (const [index, [spawn]] of yardPatrols.entries())
      this.populate([[spawn.x,spawn.z]], {shunter:index === 0});
    for (const post of yardReservePosts)
      this.populate([[post.x,post.z]], {yardPost:post, yardLurker:true, yaw:post.yaw, sleeping:true});
    if (fromLift) this.persistCheckpoint();
  }
  dropCargo(p) {
    if (!this.cargo || this.cargo.carrier !== p.id) return;
    const receiver=this.players.get(1-p.id);
    if (receiver?.input.use && (this.cargo.pass?.accepting || casePassStance(p,receiver,this.blocksMovement)))
      receiver.useLatch=true;
    clearCasePass(this.cargo);
    Object.assign(this.cargo, {
      ...releaseCase(p, this.now, this.cargo.docking),
      carrier: null,
      dropped: true,
      droppedBy: p.id,
      operating: false,
      docking: false,
    });
    this.progress = 0;
    p.useLatch = true;
  }
  relayTick(players, eligible, dt) {
    const box = this.cargo;
    const carrier = this.players.get(box.carrier);
    if (carrier && !carrier.hp) {
      this.dropCargo(carrier);
      return;
    }
    if (!carrier) {
      const roller = box.roller;
      if (roller) {
        const pose = rollerCasePose(roller, this.now);
        box.x = pose.x;
        box.z = pose.z;
        if (this.now < roller.at + rackTravelSeconds) return;
        if (!roller.ready) {
          roller.ready = true;
          this.emit("case-roller", {cue: "arrive", ...ROLLER.unload, at: roller.at});
        }
      }
      const taker = players.find(p => eligible.has(p.id) &&
        (roller ? atRollerEnd(p, false) : relayNear(p, box, 1.15)));
      if (!taker) {
        if(!box.ambushed) advancePress(box.dispatch,players,eligible,dt);
        return;
      }
      if (roller) {
        this.emit("case-roller", {cue: "take", actor: taker.id, ...ROLLER.unload, at: roller.at});
        box.roller = null;
      }
      box.carrier = taker.id;
      box.release = null;
      box.dropped = false;
      taker.useLatch = true;
      taker.input.sprint = false;
      this.stage = "deliver";
      if (!box.ambushed) {
        this.rememberAction("pickup",taker,taker);
        box.ambushed = true;
        box.dispatch.operator = null;
        releasePress(box.dispatch);
        const quiet = box.dispatch.posted === box.dispatch.manifest;
        if (!quiet) {
          const listener = this.enemies.find(e => e.listener);
          if (listener) hearListener(listener,RECORDER,this.now,12,true,this.listenerCue);
        }
        const caller = this.enemies.find((e) => e.call);
        if (!quiet && caller?.hp && caller.call === "dormant") {
          caller.call = "seeking";
          caller.alert = true;
        }
      }
      return;
    }
    if (eligible.has(carrier.id) && !carrier.useLatch && atRollerEnd(carrier, true)) {
      clearCasePass(box);
      const from = caseHandPose(carrier);
      box.roller = {at: this.now, from, ready: false};
      box.carrier = null;
      box.x = from.x;
      box.z = from.z;
      box.docking = box.operating = false;
      this.progress = 0;
      carrier.useLatch = true;
      this.emit("case-roller", {cue: "load", actor: carrier.id, ...ROLLER.load, at: this.now});
      return;
    }
    box.x = carrier.x;
    box.z = carrier.z;
    const partner = this.players.get(1 - carrier.id);
    if (advanceCasePass(box,carrier,partner,eligible,this.blocksMovement,dt)) {
      box.carrier=partner.id;
      box.x=partner.x;
      box.z=partner.z;
      box.operating=box.docking=false;
      this.progress=0;
      carrier.useLatch=partner.useLatch=true;
      partner.input.sprint=false;
      this.emit("case-pass",{from:carrier.id,to:partner.id,at:this.now,
        x:(carrier.x+partner.x)/2,z:(carrier.z+partner.z)/2});
      return;
    }
    box.operating =
      eligible.has(partner.id) && atHandoff(partner, false);
    box.docking = eligible.has(carrier.id) && atHandoff(carrier, true);
    this.progress =
      box.docking && box.operating ? Math.min(1, this.progress + dt / 1.6) : 0;
    if (this.progress >= 1) {
      this.stage = "egress";
      this.progress = 0;
      this.rememberAction("handoff",carrier,carrier,partner);
      box.finalCourier = carrier.id;
      box.carrier = null;
      box.x = DOCK.x;
      box.z = DOCK.z;
    }
  }
  advanceWaveReserve(players) {
    const group = this.waveReserve;
    if (!group) return;
    const space = reserveCapacity(group.wave, players, this.enemies);
    if (space <= 0) {
      this.waveReserve = null;
      return;
    }
    if (this.now < group.at) return;
    const pair = entryPoints(group.gate, players, this.enemies) ?? [];
    const hidden = pair.filter(point => players.every(p => !exposedEntry(p, point)));
    const points = hidden.slice(0, Math.min(space, group.remaining));
    if (points.length) {
      const id = this.enemies.length;
      this.populate(points, {holdWave: group.wave, followingWave: true});
      const {x,z} = this.enemies[id];
      this.emit("wave-follow", {infectedId:id, x, z});
    }
    group.remaining -= points.length;
    // If the squad can see the reserve locations, close this breach on time.
    if (!group.remaining || points.length < 2) this.waveReserve = null;
    else group.at = this.now + 1.05;
  }

  populate(points, traits = {}) {
    for (const [sx, sz] of points) {
      const id = this.enemies.length;
      const occupied = [...this.enemies, ...this.players.values()]
        .filter((u) => u.hp)
        .map(obstacle);
      let x = sx,
        z = sz;
      if (!canStep({ x, z }, x, z, occupied)) {
        const field = pursuitField({ x, z });
        if (!field) throw new Error("Unreachable chapter spawn");
        const free = [field.target],
          seen = new Set(free);
        for (const n of free) {
          if (canStep(n, n.x, n.z, occupied)) {
            x = n.x;
            z = n.z;
            break;
          }
          for (const adjacent of n.links)
            if (!seen.has(adjacent)) {
              seen.add(adjacent);
              free.push(adjacent);
            }
        }
      }
      const enemy = {
        id,
        spawnedAt: this.now,
        x,
        z,
        yaw: 0,
        hp: id % 3 === 2 ? 4 : 3,
        speed: 0,
        attack: 0,
        cool: 0.8,
        alert: false,
        hits: 0,
        kind: id % 3 === 1 ? 1 : 0,
        ...traits,
      };
      advanceInfectedPose(enemy, 0, this.now);
      this.enemies.push(enemy);
    }
  }
  add() {
    const p = super.add();
    if (p && this.players.size === 2) {
      this.refreshSave();
      if (this.saved) {
        this.epoch++;
        this.stage = "departure";
        this.saveChoices = [null, null];
        this.saveRevision++;
        this.saveResult = null;
      } else this.begin();
    }
    return p;
  }
  remove(p) {
    super.remove(p);
    this.logReader = null;
    this.cartSighted = false;
    this.report = null;
    this.damageHistory = [];
    this.checkpointShots = 0;
    this.damageRevision++;
    this.stage = "waiting";
    this.history = [];
    this.progress = 0;
    this.poweredAt = null;
    this.pump = null;
    this.starterSeat = null;
    this.chapter = 1;
    this.guide = null;
    this.checkpoint = null;
    this.cargo = null;
    this.enemies = [];
    this.votes.clear();
    this.yardVotes.clear();
  }
  activeCalls() {
    for (const [seat, call] of this.radio)
      if (
        !callValid(
          this,
          call,
          this.players.get(seat),
          this.players.get(1 - seat),
        )
      )
        this.radio.delete(seat);
    return Array.from(this.radio.values(), (call) => {
      if (call.type !== "rescue") return call;
      const sender = this.players.get(call.sender);
      return { ...call, x: sender.x, z: sender.z };
    });
  }
  transmit(p, m) {
    const peer = this.players.get(1 - p.id);
    if (
      !peer ||
      this.players.get(p.id) !== p ||
      m.life !== p.life ||
      m.epoch !== this.epoch ||
      !Number.isSafeInteger(m.seq) ||
      m.seq <= p.seq
    )
      return;
    p.seq = m.seq;
    const calls = this.activeCalls();
    if (m.kind === "radio-ack") {
      const call = this.radio.get(peer.id);
      if (p.hp && call && call.id === m.callId && !call.ack) {
        call.ack = true;
        if (call.type === "ticket") this.cargo.dispatch.operator = p.id;
        this.emit("radio", { actor: p.id, ack: true });
      }
      return;
    }
    const type = callType(this, p, peer);
    // A fresh shutter warning can interrupt chatter. Repeating it keeps the same receipt.
    if (type === "response" && calls.some(call => call.type === "response")) return;
    if (
      p.radioEpoch === this.epoch &&
      this.now - p.radioAt < 2 &&
      !(type === "rescue" && p.lastCallType !== "rescue") &&
      !(type === "breach" && p.lastGateCueAt !== this.waveCue.at) &&
      !(type === "response" && p.lastResponseCue !== this.cargo.response)
    )
      return;
    this.broadcastCall(p, type);
  }
  broadcastCall(p, type, automatic = false) {
    p.radioEpoch = this.epoch;
    p.radioAt = this.now;
    p.lastCallType = type;
    if (type === "response") p.lastResponseCue = this.cargo.response;
    if (type === "breach") p.lastGateCueAt = this.waveCue.at;
    const existing = this.radio.get(p.id);
    // A reminder shares the same incident and acknowledgement until this player is rescued.
    const sameRescue =
      type === "rescue" && existing?.type === "rescue" &&
      existing.life === p.life && existing.epoch === this.epoch;
    if (!sameRescue) {
      let cue = null;
      if (type === "breach") cue = this.waveCue;
      if (type === "response") cue = this.cargo.response;
      this.radio.set(p.id, {
        id: ++this.radioSerial,
        ...(type==="ticket"?{ticket:this.cargo.dispatch.manifest}:{}),
        sender: p.id,
        epoch: this.epoch,
        life: p.life,
        type,
        x: p.x,
        z: p.z,
        at: this.now,
        ack: type === "ticket" && this.cargo.dispatch.operator != null,
        ...(type === "case" && {x:this.cargo.x,z:this.cargo.z,dropAt:this.cargo.release?.at}),
        ...(automatic && { automatic: true }),
        ...(cue && { gate: cue.gate, cueAt: cue.at }),
        ...(type !== "rescue" && { until: cue ? cue.arrival + 3.2 : this.now + 18 }),
      });
    }
    this.emit("radio", {
      actor: p.id, ack: false, type, x: p.x, z: p.z,
      ...(type === "rescue" && { callId: this.radio.get(p.id).id }),
      ...(automatic && { automatic: true }),
    });
  }
  fieldAmmoCount(donor, buddy) {
    if (!buddy || !["search", "hold", "extract", "recover", "deliver", "egress", "yard"].includes(this.stage) ||
        this.cargo?.carrier != null) return 0;
    for (const p of [donor, buddy]) {
      if (!this.canWork(p) || p.input.use || p.input.patch || p.input.patchOther ||
          p.aid || p.fieldPatching || Math.hypot(p.vx, p.vz) >= 0.1) return 0;
    }
    const count = handoffCount("rifle", donor, buddy);
    return count && atVest(donor, buddy) ? count : 0;
  }
  command(p, m) {
    if (m?.kind === "field-ammo") {
      const buddy = this.players.get(1 - p.id);
      if (this.players.get(p.id) !== p || !buddy || m.life !== p.life ||
          m.targetLife !== buddy.life || m.epoch !== this.epoch ||
          !Number.isSafeInteger(m.seq) || m.seq <= p.seq) return;
      p.seq = m.seq;
      const amount = this.fieldAmmoCount(p, buddy);
      if (amount) {
        p.reserve[1] -= amount;
        buddy.reserve[1] += amount;
        this.emit("field-ammo", { actor: p.id, target: buddy.id, amount });
      }
      return;
    }
    if (this.stage === "lift") {
      // The car locks translation and weapon actions while both cameras can turn.
      if (m?.kind === "lamp") super.command(p, m);
      if (m?.kind === "input") super.command(p, {
        kind: "input", life: m.life, seq: m.seq, dx: 0, dz: 0,
        yaw: m.yaw, pitch: m.pitch,
      });
      return;
    }
    if (
      this.stage === "departure" ||
      ["save-again", "handoff", "bench-repair", "cancel-ready"].includes(m?.kind)
    ) {
      if (
        !m ||
        this.players.get(p.id) !== p ||
        this.players.size !== 2 ||
        m.life !== p.life ||
        m.epoch !== this.epoch ||
        !Number.isSafeInteger(m.seq) ||
        m.seq <= p.seq
      )
        return;
      p.seq = m.seq;
      if (this.stage === "departure") this.chooseDeparture(p, m);
      else if (m.kind === "cancel-ready") {
        if (["safehouse", "won", "lost"].includes(this.stage)) {
          this.votes.delete(p.id);
          this.yardVotes.delete(p.id);
        }
      } else if (m.kind === "save-again") {
        if ((this.stage === "safehouse" || this.chapter === 3) &&
            this.saveResult === "failed" && this.now >= (this.saveRetryAt ?? 0)) {
          this.saveRetryAt = this.now + 1;
          this.persistCheckpoint();
        }
      } else if (this.stage === "safehouse") {
        if (m.kind === "handoff") this.handoff(p, m.item, m.amount);
        else if (m.kind === "bench-repair") this.repairAtBench(p, m);
      }
      return;
    }
    if (["safehouse", "lost", "won"].includes(this.stage)) {
      const yardVote=this.stage === "won" && this.chapter === 2 && m?.kind === "yard-vote" && m.epoch === this.epoch;
      if (
        (yardVote || m?.kind === (this.stage === "safehouse" ? "continue" : "retry")) &&
        (m.epoch === undefined || m.epoch === this.epoch) &&
        (m.revision === undefined || m.revision === this.saveRevision) &&
        this.players.get(p.id) === p &&
        Number.isSafeInteger(m.seq) &&
        m.seq > p.seq &&
        m.life === p.life
      ) {
        p.seq = m.seq;
        if (yardVote) {
          this.votes.delete(p.id);
          this.yardVotes.add(p.id);
          if (this.yardVotes.size === 2) this.startYard(true);
          return;
        }
        this.yardVotes.delete(p.id);
        this.votes.add(p.id);
        if (this.votes.size === 2) {
          if (this.stage === "lost" && this.chapter === 3) {
            this.startYard(false);
            return;
          }
          if (
            this.stage === "safehouse" ||
            (this.stage === "lost" && this.chapter === 2)
          ) {
            this.startRelay();
            return;
          }
          for (const q of this.players.values()) {
            this.spawn(q);
            q.kills = q.deaths = 0;
          }
          this.events = [];
          this.begin();
        }
      }
      return;
    }
    if (m?.kind === "radio" || m?.kind === "radio-ack") {
      if (this.stage !== "waiting") this.transmit(p, m);
      return;
    }
    if (m?.kind === "shove") {
      if (
        this.players.get(p.id) === p &&
        this.players.size === 2 &&
        p.hp &&
        m.life === p.life &&
        Number.isSafeInteger(m.seq) &&
        m.seq > p.seq
      ) {
        p.seq = m.seq;
        this.shove(p);
      }
      return;
    }
    if (m?.kind === "drop") {
      if (
        this.cargo?.carrier === p.id &&
        this.players.get(p.id) === p &&
        p.hp &&
        m.life === p.life &&
        Number.isSafeInteger(m.seq) &&
        m.seq > p.seq
      ) {
        p.seq = m.seq;
        this.dropCargo(p);
      }
      return;
    }
    const seq=p.seq, wasHolding=p.input.use, reload=p.reloadEvent, fire=p.fireEvent;
    super.command(p, m);
    // A brief key-up (including the pause menu's blank input) may arrive
    // between room ticks. It still breaks the simultaneous hold.
    if (this.stage==="deliver" && m?.kind==="input" && p.seq!==seq && wasHolding && !p.input.use) {
      p.useLatch=false;
      releaseCaseGrip(this.cargo,p);
    } else if (p.reloadEvent!==reload || p.fireEvent!==fire ||
               (m?.kind==="input" && p.seq!==seq && p.input.trigger)) {
      this.interruptCaseGrip(p);
    }
    if (this.cargo?.carrier === p.id) p.input.sprint = false;
  }
  hitActor(p, ray, obstruction, viewTime) {
    const time =
      Number.isFinite(viewTime) &&
      viewTime <= this.now &&
      viewTime >= this.now - 0.16
        ? viewTime
        : undefined;
    const guide = guideContact(this.guide, ray, obstruction);
    let limit = guide?.distance ?? obstruction, hit = null, region;
    let gear = null, gearOwner = null, gearDistance = Infinity;
    for (const e of this.enemies) {
      if (!e.hp) continue;
      const contact = intersectInfected(e, ray, limit, time);
      if (!contact) continue;
      if (contact.gear && contact.distance < gearDistance) {
        gear = contact.gear;
        gearOwner = e;
        gearDistance = contact.distance;
      }
      if (contact.region) {
        limit = contact.bodyDistance ?? contact.distance;
        region = contact.region;
        hit = e;
      }
    }
    if (gearDistance < limit) {
      if (gear.material === "glass") gearOwner.goggleCrack = {local:gear.local};
      if (gearOwner !== hit) return {distance:gearDistance, gear, surface:gear.material,
        normal:new Vector3().fromArray(gear.normal), movingFixture:true, target:null};
    } else gear = null;
    if (!hit) return guide;
    this.interruptMateFall(hit);
    hit.shoulderPass = null;
    reactToContact(hit, ray.direction, region);
    hit.hp = Math.max(0, hit.hp - 2);
    if (hit.hp && (region.part === "torso" || region.part === "head")) {
      const lateral = Math.sin(hit.yaw)*ray.direction.z - Math.cos(hit.yaw)*ray.direction.x;
      hit.balance = {at:this.now, side:lateral >= 0 ? 1 : -1, part:region.part};
    } else if (hit.hp || !hit.balance || this.now-hit.balance.at >= impactBalanceSeconds) hit.balance = null;
    this.disturbCaller(hit);
    hit.hits++;
    if (!hit.listener) { hit.alert = true; rememberContact(hit,p,this.now); }
    hit.yardHear=null;
    if (hit.sleeping) this.wakeSleeper(hit, p);
    hit.attack = 0;
    hit.cool = Math.max(hit.cool, 0.32);
    if (hit.hp && region.part === "leg") {
      hit.stun = Math.max(hit.stun || 0, 0.34);
      hit.speed = 0;
    }
    if (!hit.hp) this.downInfected(hit, p);
    return {
      distance: limit,
      surface: "infected",
      ...(gear && {gear}),
      infectedId: hit.id,
      region,
      down: !hit.hp,
      target: null,
    };
  }
  interruptMateFall(enemy) {
    delete enemy.fallenMate;
    delete enemy.mateFall;
  }
  canWitnessFall(witness, fallen) {
    const distanceToFall = distance(witness, fallen);
    if (distanceToFall > 2.8 || distanceToFall < .02) return false;
    const origin = new Vector3(witness.x, floorAt(witness.x, witness.z) + 1.35, witness.z);
    const direction = new Vector3(fallen.x, floorAt(fallen.x, fallen.z) + 1.05, fallen.z).sub(origin);
    const sight = new Raycaster(origin, direction.clone().normalize(), .015, direction.length());
    return !sight.intersectObjects(this.surfacesAt(witness.x,witness.z), false).length;
  }
  downInfected(enemy, player) {
    enemy.shoulderPass = null;
    enemy.downAt = this.now;
    // The living roster stops ticking this rig after the kill. Capture its
    // actual outgoing clip weights and times once, at the start of the fall.
    advanceInfectedPose(enemy,0,this.now);
    player.kills++;
    const witness = this.enemies[enemy.mateId];
    if (witness?.hp && witness.mateId === enemy.id && this.canWitnessFall(witness, enemy))
      witness.fallenMate = {x: enemy.x, z: enemy.z, downAt: enemy.downAt};
  }
  hesitateAtFall(enemy) {
    if (enemy.fallenMate && !enemy.attack && this.now - enemy.fallenMate.downAt >= fallNoticeDelay) {
      const fallen = enemy.fallenMate;
      delete enemy.fallenMate;
      // Read the body dropping after the fatal impact, once the witness has finished its own crossing or swipe.
      if (this.canWitnessFall(enemy, fallen)) {
        const bearing = Math.atan2(fallen.x - enemy.x, fallen.z - enemy.z) - enemy.yaw;
        const turn = Math.atan2(Math.sin(bearing), Math.cos(bearing));
        enemy.mateFall = {at: this.now, x: fallen.x, z: fallen.z, turn: Math.max(-1.25, Math.min(1.25, turn))};
        this.emit("mate-fall", {cue: "startle", infectedId: enemy.id, x: enemy.x, z: enemy.z});
      }
    }
    if (!enemy.mateFall) return false;
    const age = this.now - enemy.mateFall.at;
    if (age >= mateFallDuration) delete enemy.mateFall;
    return age < mateFallPause;
  }
  callerCue(e, cue) {
    this.emit("caller", { infectedId: e.id, cue, x: e.x, z: e.z });
  }
  disturbCaller(e) {
    if (e.call === "dormant") {
      e.call = e.hp ? "seeking" : "broken";
      e.alert = true;
    } else if (e.call === "winding") {
      e.call = "broken";
      e.callLeft = 0;
      e.stun = 0.55;
      this.callerCue(e, "break");
    }
  }
  calling(e, alive, dt) {
    if (e.call === "dormant") {
      if (!this.cargo?.ambushed) return true;
      const disturbed=alive.some(p=>{
        const range=this.now-p.lastShot<0.3 ? 13 : Math.hypot(p.vx,p.vz)>3 ? 6 : 1.8;
        return transferSoundPath(p,e)<range;
      });
      if (!disturbed) return true;
      this.disturbCaller(e);
    }
    if (e.call === "winding") {
      e.callLeft = Math.max(0, e.callLeft - dt);
      if (!e.callLeft) {
        e.call = "sounded";
        this.cargo.arrivalsDue = true;
        e.stun = 0.8;
        this.callerCue(e, "cry");
      }
      return true;
    }
    if (e.call !== "seeking" || !this.cargo?.ambushed || e.attack > 0)
      return false;
    const target = alive.find((p) => inReach(e, p, 9.2));
    if (!target) return false;
    e.yaw = Math.atan2(target.x - e.x, target.z - e.z);
    e.call = "winding";
    e.callLeft = CALL_DURATION;
    this.callerCue(e, "inhale");
    return true;
  }
  bringResponders(players) {
    const cargo = this.cargo;
    if (!cargo) return;
    const cue = cargo.response;
    if (!cargo.arrivalsDue) {
      if (cue && this.now >= (cue.closeAt ?? cue.arrival + responseHoldOpen) + responseClosingSeconds) cargo.response = null;
      return;
    }
    if (!players.some(p => p.hp)) return;
    const waitingForGate = !cue ||
      ((cue.phase === "waiting" || cue.phase === "answer") && this.now >= cue.strikeAt);
    if (waitingForGate) {
      const occupied = [...players, ...this.enemies].filter(u => u.hp).map(obstacle);
      const safe = door => players.every(p => distance(p, door) > 4.2) &&
        [...door.points, ...door.backs].every(p => canStep(p, p.x, p.z, occupied));
      if (!cue || !safe(responseEntries[cue.gate])) {
        const alive = players.filter(p => p.hp);
        let gate = -1, cost = Infinity;
        for (const [i, door] of responseEntries.entries()) {
          if (!safe(door)) continue;
          const near = Math.min(...alive.map(p =>
            Math.min(transferSoundPath(p, door), distance(p, door) + 24)));
          if (near < cost) {gate = i; cost = near;}
        }
        if (gate < 0) cargo.response = null;
        else {
          const at = this.now + (cue ? 0.15 : responseAnswerDelay);
          const strikeAt = at + responseStrikeDelay;
          cargo.response = {gate, at, strikeAt, arrival: strikeAt + responseDoorDelay, phase: "waiting"};
        }
        return;
      }
    }
    const door = responseEntries[cue.gate];
    const emitCue = beat => this.emit("response", {gate: cue.gate, cue: beat, x: door.x, z: door.z});
    if (cue.phase === "waiting" && this.now >= cue.at) {
      cue.phase = "answer";
      emitCue("answer");
    }
    if (cue.phase === "answer" && this.now >= cue.strikeAt) {
      // Populate behind the closed panel. As it lifts the approaching survivors
      // see the pair already standing inside and can hit any exposed skin.
      const firstId = this.enemies.length;
      for (let lane = 0; lane < door.backs.length; lane++) {
        const entry = crossing(cue.gate, lane, cue.arrival);
        this.populate([[entry.from.x, entry.from.z]], {
          alert: true, responder: true, yaw: door.yaw, entry,
          entryAt: entry.start, entrySide: lane === 0 ? -1 : 1, mateId: firstId + 1 - lane,
        });
      }
      cue.phase = "strike";
      emitCue("strike");
    }
    if (cue.phase === "strike" && this.now >= cue.arrival) {
      cue.phase = "entered";
      cargo.arrivalsDue = false;
    }
  }
  sleeperCue(e, cue) {
    this.emit("sleeper", { infectedId: e.id, cue, x: e.x, z: e.z });
  }
  ringBell() {
    this.bellAt = this.now;
    const sleeper = this.enemies.find(e => e.hp && e.sleeping);
    if (sleeper) {
      sleeper.investigation = "outbound";
      sleeper.turnBackAt = this.now + 11;
    }
  }
  investigateBell(e, players, dt) {
    if (this.now >= e.turnBackAt) e.investigation = "returning";
    const goal = e.investigation === "outbound" ? bellStop : sleeperHome;
    if (distance(e, goal) < 0.19) {
      e.speed = 0;
      if (e.investigation === "returning") e.investigation = null;
      else e.yaw = Math.atan2(bellGong.x - e.x, bellGong.z - e.z);
      return;
    }
    e.bellField = pursuitField(goal, e.bellField);
    const nearby = crowdObstacles(e, [...players, ...this.enemies]);
    moveInCrowd(e, nextStep(e, goal, e.bellField), nearby, dt, this.blocksMovement, 1.32);
  }
  wakeSleeper(e, p) {
    if (e.yardPost) return wakeYardReserve(e,p,this.now);
    e.investigation = null;
    e.sleeping = e.listening = e.dazzled = false;
    e.alert = true;
    e.heardId = p.id;
    e.followSoundUntil = this.now + 3;
    e.yaw = Math.atan2(p.x - e.x, p.z - e.z);
    if (e.hp) this.sleeperCue(e, "wake");
  }
  listen(e, alive, dt) {
    const inEarshot = [];
    let source = null,
      level = 0,
      nearestSound = Infinity,
      lit = false;
    for (const p of alive) {
      const path = baySoundPath(e, p);
      nearestSound = Math.min(nearestSound, path);
      if (path < 14) inEarshot.push(p.id);
      if (path < 1.15 && reachable(e, p)) {
        this.wakeSleeper(e, p);
        return;
      }
      const light = lightStimulus(p, e);
      if (light > level) {
        source = p;
        level = light;
        lit = true;
      }
      const speed = Math.hypot(p.vx, p.vz);
      if (p.crouch || speed < 0.18) continue;
      const range = speed > 2.8 ? 8.0 : 4.8;
      const strength = Math.max(0, 1 - path / range) * Math.min(3.55, speed);
      if (strength > level) {
        source = p;
        level = strength;
        lit = false;
      }
    }
    e.suspicion = Math.min(
      1,
      Math.max(0, e.suspicion + dt * (level > 0 ? level * 1.45 : -0.52)),
    );
    if (e.suspicion >= 1 && source) {
      this.wakeSleeper(e, source);
      return;
    }
    e.dazzled = lit && e.suspicion >= 0.18;
    if (source && e.suspicion >= 0.18) {
      e.yaw = Math.atan2(source.x - e.x, source.z - e.z);
      if (!e.listening) {
        e.listening = true;
        this.sleeperCue(e, "stir");
        e.nextBreath = this.now + 3.8;
      }
    } else if (!e.suspicion) e.listening = false;
    if (
      !e.listening &&
      nearestSound < 14 &&
      (this.now >= e.nextBreath ||
        (this.now - e.lastBreath >= 1.05 &&
          inEarshot.some((id) => !e.heardBreath.has(id))))
    ) {
      for (const id of inEarshot) e.heardBreath.add(id);
      e.lastBreath = this.now;
      this.sleeperCue(e, "breath");
      e.nextBreath = this.now + 5.3;
    }
  }
  canWork(p) {
    return p.hp > 0 && !p.input.trigger && this.now - p.lastShot > 0.13 &&
      !p.reloadAt && !p.interrupted && this.now >= p.shoveAt;
  }
  interruptCaseGrip(p) {
    if (this.cargo?.pass && p.input.use) {
      p.useLatch=true;
      releaseCaseGrip(this.cargo,p);
    }
  }
  canSelfRepair(p) {
    return this.canWork(p) && !p.input.use && p.input.patch && p.patches > 0 &&
      p.hp < 100 && Math.hypot(p.vx, p.vz) < 0.1;
  }
  repairPartner(players, dt) {
    let donor = null;
    for (const p of players) {
      const buddy = this.players.get(1 - p.id);
      if (!p.hp || !buddy.hp || buddy.hp >= 100 || !p.input.patchOther || p.fieldPatchSpent ||
          !p.patches || p.input.use || p.input.patch || !this.canWork(p) ||
          buddy.interrupted ||
          this.cargo?.carrier === p.id || this.canSelfRepair(buddy) ||
          Math.hypot(p.vx,p.vz) >= 0.1 || Math.hypot(buddy.vx,buddy.vz) >= 0.1 ||
          !atVest(p,buddy)) continue;
      if (!donor || p.fieldPatching > donor.fieldPatching ||
          (p.fieldPatching === donor.fieldPatching && p.id < donor.id)) donor = p;
    }
    for (const p of players)
      p.fieldPatching = p === donor ? p.fieldPatching + dt : 0;
    if (!donor || donor.fieldPatching < PACK.patchTime) return;
    const buddy = this.players.get(1 - donor.id);
    buddy.hp = Math.min(100, buddy.hp + PACK.repair);
    donor.patches--;
    donor.fieldPatchSpent = true;
    donor.fieldPatching = 0;
    this.emit("field-repair", {actor:donor.id, target:buddy.id, x:buddy.x, z:buddy.z, hp:buddy.hp});
  }
  advanceCoolingPumps(players, eligible, dt) {
    const pump = this.pump;
    const winner = advancePumpRelief(pump, players, eligible, dt);
    if (winner) {
      winner.patches++;
      winner.useLatch = true;
    }
    if (pump.phase !== "spray") return;
    for (const p of players) {
      if (!p.hp || !inPumpSpray(p)) continue;
      pump.hitMask |= 1 << p.id;
      p.useLatch = !!p.input.use;
      // Push toward the nearest dry side. movePlayer resolves each short step
      // against the room geometry, other occupants and the existing pump skid.
      const direction = p.x < PUMP_JET.x ? -1 : 1;
      const oldX = p.x;
      movePlayer(p, direction * 4.8 * dt, 0, this.movementObstacles(p), this.blocksMovement);
      p.vx += (p.x - oldX) / dt;
    }
  }
  workYardLine(players, users, dt) {
    const line = this.yardLine;
    if (line.clearedAt !== null) return;
    const holders = {crank:null, line:null};
    for (const p of players) {
      if (!users.has(p.id) || Math.hypot(p.vx,p.vz) > .12) continue;
      const side = yardPhoneAt(p);
      if (!side || p.crouch) continue;
      if (!yardPhoneReach(p,side)) {
        const target = YARD_PHONES[side].access;
        const dx = target.x-p.x, dz = target.z-p.z;
        const fraction = Math.min(1, 1.35*dt / Math.hypot(dx,dz));
        const oldX = p.x, oldZ = p.z;
        movePlayer(p, dx*fraction, dz*fraction, this.movementObstacles(p), this.blocksMovement);
        if (!yardPhoneReach(p,side)) {
          p.vx = (p.x-oldX)/dt;
          p.vz = (p.z-oldZ)/dt;
          continue;
        }
        p.vx = p.vz = 0;
      }
      if (holders[side] === null || line[side] === p.id) holders[side] = p.id;
    }
    line.crank = holders.crank;
    line.line = holders.line;
    if (line.crank === null || line.line === null) return;
    line.progress = Math.min(1, line.progress + dt/YARD_PHONES.seconds);
    if (line.progress < 1-1e-9) return;
    line.progress = 1;
    line.clearedAt = this.now;
    const crank = this.players.get(line.crank), operator = this.players.get(line.line);
    this.rememberAction("line",crank,YARD_PHONES.crank,operator);
    this.emit("yard-line-confirm",{cue:"clear", at:this.now, crank:crank.id, line:operator.id, x:104,z:-16.2});
  }
  yardLineFrame() {
    const line = this.yardLine;
    if (line.clearedAt === null) {
      // A disconnected room freezes before its next simulation tick. Its existing
      // seat controls are cleared immediately. Release their claims before reconnection.
      for (const side of ["crank","line"]) {
        const p = this.players.get(line[side]);
        if (this.stage !== "yard" || !p?.hp || !p.input.use) line[side] = null;
      }
    }
    return {...line};
  }
  moveWithInput(p, speed, dt) {
    const {x,z} = p;
    super.moveWithInput(p,speed,dt);
    if (this.stage !== "yard" || this.yardAlarm) return;
    const contact = crossYardChain(x,z,p);
    if (!contact) return;
    this.yardAlarm = {...contact, at:this.now};
    this.yardAnswerDue = true;
    for (const e of this.enemies) {
      if (!e.yardLurker || !e.sleeping || !e.hp) continue;
      e.yardStirAt ??= this.now;
      e.listening = true;
    }
    this.emit("yard-chain", {cue:"rattle", x:contact.x, z:YARD_ALARM.z, at:this.now, by:p.id});
  }
  answerYardChain() {
    if (!this.yardAnswerDue || this.now - this.yardAlarm.at < YARD_ALARM.delay) return;
    this.yardAnswerDue = false;
    const source = {x:this.yardAlarm.x, z:YARD_ALARM.z};
    let caller;
    for (const e of this.enemies) {
      if (!e.yardLurker || !e.hp || !e.sleeping) continue;
      if (!caller || distance(e,source) < distance(caller,source)) caller = e;
      wakeYardReserve(e,source,this.now);
    }
    if (caller) {
      this.yardAnswer = {seconds:Math.floor(this.now-this.startedAt), area:mapArea(caller), infectedId:caller.id};
      this.emit("yard-answer", {cue:"answer",infectedId:caller.id,x:caller.x,z:caller.z,at:this.now});
    }
  }
  movementObstacles(p) {
    const blockers = crowdObstacles(p, [...this.players.values(), ...this.enemies]);
    // While a body crosses the open panel, keep the two landing spots free.
    for (const e of this.enemies)
      if (e.hp && e.entry && distance(p, e.entry.to) < 1.6)
        blockers.push({hp: e.hp, root: {position: e.entry.to}});
    return blockers;
  }
  tick(dt) {
    const cue = this.cargo?.response;
    const nextTime = this.now + dt;
    if (cue?.phase === "entered" && nextTime >= (cue.closeAt ?? cue.arrival + responseHoldOpen) - 0.35 &&
        [...this.players.values()].some(p => this.responseFixtures.occupied(cue.gate, p))) {
      holdResponseDoor(cue, nextTime);
    }
    this.responseFixtures.update(cue ?? null, nextTime);
    if (this.stage === "lift") {
      this.now += dt;
      this.progress = Math.min(1, this.progress + dt / 2.6);
      if (this.progress === 1) this.finishChapter("won");
      return;
    }
    if (["departure", "safehouse", "lost", "won"].includes(this.stage)) {
      this.now += dt;
      return;
    }
    super.tick(dt);
    if (this.players.size !== 2) return;
    const carrier = this.players.get(this.cargo?.carrier);
    if (carrier?.hp)
      carrier.carriedMeters += Math.hypot(carrier.vx, carrier.vz) * dt;
    const players = [...this.players.values()],
      alive = players.filter((p) => p.hp);
    if (this.stage === "search") noticeIndoor(this.enemies,alive,this.now,dt,this.shotSurfaces,patrolLight);
    if (this.stage === "yard") {
      yardFootsteps(this.enemies,players,this.now,dt);
      this.answerYardChain();
    }
    if (this.stage === "yard" && this.now >= this.yardScanAt) {
      scanYard(this.enemies,alive,this.now);
      this.yardScanAt=this.now+.18;
    }
    if (this.chapter !== 3) {
      for (const p of alive) this.fields.set(p.id, pursuitField(p, this.fields.get(p.id)));
    }
    for (const e of this.enemies) {
      e.gaze = 0;
      e.turningToSwipe = false;
      e.priorDoorwayBrake = e.doorwayBrake ?? 0;
      e.doorwayBrake = 0;
      if (e.hp && e.entry) {
        stepThroughHatch(e, this.now);
        continue;
      }
      if (e.brace) {
        const age = this.now - e.brace.at;
        const step = 0.28 * (pushTravel(age) - pushTravel(age-dt));
        if (step > 0) {
          const neighbors = crowdObstacles(e,[...this.enemies,...alive]);
          movePlayer(e,e.brace.dx*step,e.brace.dz*step,neighbors,this.blocksMovement);
        }
        if (age >= braceSeconds) e.brace = null;
      }
      if (!e.hp) continue;
      if (e.sleeping && e.yardPost) {
        const contact = alive.find(p => inReach(e,p,1.10));
        if (!contact) continue;
        wakeYardReserve(e,contact,this.now);
      }
      if (e.sleeping) {
        this.listen(e, alive, dt);
        if (e.sleeping) {
          if (e.dazzled) e.speed = 0;
          else if (e.investigation) this.investigateBell(e, alive, dt);
          continue;
        }
      }
      if (e.listener) listenForFootsteps(e, players, this.now, dt, this.listenerCue);
      else if (this.stage !== "yard" && !(this.stage === "search" && e.indoor)) e.alert ||= this.stage === "hold" || alive.some((p) => p.hp && distance(e, p) < 8.2);
      e.speed = 0;
      if (e.stun > 0) {
        e.stun -= dt;
        continue;
      }
      if ((e.fallenMate || e.mateFall) && this.hesitateAtFall(e)) continue;
      if (e.call && this.calling(e, alive, dt)) continue;
      const previous = e.attack;
      e.attack = Math.max(0, e.attack - dt);
      e.cool -= dt;
      if (previous > 0) {
        if (previous > 0.28 && e.attack <= 0.28) {
          const victim = this.players.get(e.victimId);
          if (inReach(e, victim, 1.35) && inSwipeLane(e, e.yaw, victim)) {
            strike(victim, e.kind ? 11 : 16, this.now);
            this.emit("swipe-hit", {
              infectedId: e.id, target: victim.id, life: victim.life, hit: victim.hitEvent,
              x: victim.x, z: victim.z, fromYaw: strikeBearing(e, victim, e.yaw),
            });
          } else {
            e.swipeMissed = true;
            this.emit("swipe-miss", { infectedId: e.id, x: e.x, z: e.z, yaw: e.yaw });
          }
        }
        continue;
      }
      if (e.listener) {
        const contact = alive.find(p => inReach(e,p,.94));
        if (contact) {
          prepareSwipe(e,contact,dt);
        } else {
          const point = listenerDestination(e,this.now,this.listenerCue);
          if (point) {
            e.listenerField = pursuitField(point,e.listenerField);
            const waypoint = nextStep(e,point,e.listenerField);
            const toward = crowdWaypoint(e,waypoint,point,e.listenerField);
            const neighbors = crowdObstacles(e,[...this.enemies,...alive]);
            moveInCrowd(e,toward,neighbors,dt,this.blocksMovement,1.65);
            e.gaze = Math.round(100 * lookAlong(e.yaw,toward.x-e.x,toward.z-e.z)) / 100;
          }
        }
        continue;
      }
      if (this.stage === "yard") {
        if (e.yardHear && this.now-e.yardHear.at >= yardHearSeconds) e.yardHear=null;
        const victim=alive.find(p=>inReach(e,p,1.25));
        if(victim) {
          e.yardHear=null;
          prepareSwipe(e,victim,dt);
        } else if (e.yardHear && e.yardPoint) {
          e.gaze = Math.round(100*lookAlong(e.yaw,e.yardPoint.x-e.x,e.yardPoint.z-e.z))/100;
        } else {
          const point=yardGoal(e,this.now);
          if(distance(e,point)>.16) {
            e.yardField=pursuitField(point,e.yardField);
            const step=nextStep(e,point,e.yardField);
            const toward=crowdWaypoint(e,step,point,e.yardField);
            const nearby=crowdObstacles(e,[...this.enemies,...alive]);
            moveInCrowd(e,toward,nearby,dt,this.blocksMovement,e.alert ? (e.kind ? 2.15 : 1.52) : .62);
          }
        }
        continue;
      }
      if (this.stage === "search" && e.indoor && !(e.indoor.seenUntil > this.now) && (!e.alert || e.indoor.point)) {
        const watch=e.indoor, victim=alive.find(p=>inReach(e,p,1.25));
        if (victim) {
          e.noiseTurn=null;
          prepareSwipe(e,victim,dt);
        } else if (e.noiseTurn) {
          const point=watch.point;
          if (point) e.gaze=lookAlong(e.yaw,point.x-e.x,point.z-e.z);
        } else if (watch.point && distance(e,watch.point)>.20) {
          watch.field=pursuitField(watch.point,watch.field);
          const next=nextStep(e,watch.point,watch.field);
          const toward=crowdWaypoint(e,next,watch.point,watch.field);
          moveInCrowd(e,toward,crowdObstacles(e,[...this.enemies,...alive]),dt,this.blocksMovement);
          e.gaze=lookAlong(e.yaw,toward.x-e.x,toward.z-e.z);
        }
        continue;
      }
      if (!e.alert) continue;
      const seen = e.indoor?.seenUntil > this.now ? this.players.get(e.indoor.seenId) : null;
      const heard = this.players.get(e.heardId);
      const plan = choosePursuit(e, alive, this.fields,
        heard?.hp && this.now < e.followSoundUntil ? heard : seen);
      if (!plan) continue;
      const { target, waypoint } = plan;
      e.pursuedId = target.id;
      if (inReach(e, target, 1.25)) {
        prepareSwipe(e,target,dt);
      } else {
        const neighbors = crowdObstacles(e, [...this.enemies, ...alive]);
        const toward = e.followingWave && neighbors.length
          ? crowdWaypoint(e, waypoint, target, this.fields.get(target.id))
          : waypoint;
        moveInCrowd(e, toward, neighbors, dt, this.blocksMovement);
        // Follow the next visible route point as the body turns around cover.
        e.gaze = Math.round(100 * lookAlong(e.yaw, waypoint.x - e.x, waypoint.z - e.z)) / 100;
      }
    }
    if (this.chapter === 2) this.bringResponders(players);
    if (players.every((p) => !p.hp)) {
      if (this.cargo?.carrier != null)
        this.dropCargo(this.players.get(this.cargo.carrier));
      releasePress(this.cargo?.dispatch);
      this.finishChapter("lost");
      return;
    }
    for (const p of alive) {
      if (p.hp) continue;
      this.broadcastCall(p, "rescue", true);
      const cue = this.waveCue;
      // A fresh casualty during the warning can buy one rescue at this door.
      if (this.stage === "hold" && cue?.wave === this.nextWave &&
          cue.reboundAt == null && this.now - dt < cue.arrival) {
        cue.arrival = this.now + rescueSeconds + 2.2;
        cue.reboundAt = cue.arrival - 0.7;
        for (const call of this.radio.values()) {
          if (call.type === "breach" && call.cueAt === cue.at)
            call.until = cue.arrival + 3.2;
        }
      }
    }
    this.repairPartner(players, dt);
    let starter = null;
    for (const e of this.enemies) {
      if (!e.hp) continue;
      const busy = e.attack > 0 || e.stun > 0 || e.brace || e.listener || e.sleeping ||
        e.call || e.entry || e.mateFall || (e.balance && this.now - e.balance.at < impactBalanceSeconds);
      e.shoulderPass = busy ? null :
        shoulderPassFor(e, this.enemies, e, e.yaw, this.now, e.alert && e.speed > .32);
      e.gaitClip = advanceCrowdGait(e, e.speed, dt);
      advanceInfectedPose(e, dt, this.now);
    }
    const relayUsers = new Set();
    for (const p of players) {
      const buddy = this.players.get(1 - p.id);
      if (!p.input.use) p.useLatch = false;
      const available = this.canWork(p);
      if (this.cargo?.pass && p.input.use && !available) p.useLatch=true;
      const holdingUse = available && p.input.use;
      // A reachable casualty owns E while the rescuer takes their last step.
      // Otherwise a nearby bell or note can consume the press before aid starts.
      const rescueTarget = holdingUse && !buddy.hp && withinRescueReach(p,buddy,this.blocksMovement);
      const helping = rescueTarget && !p.useLatch && Math.hypot(p.vx, p.vz) < 0.1;
      const useStation = holdingUse && !rescueTarget && !p.useLatch;
      buddy.aid = helping ? buddy.aid + dt : 0;
      if (this.chapter === 1 && !this.cartSighted && p.hp &&
          distance(p, DEPOT) < 1.65 && reachable(p, DEPOT)) this.cartSighted = true;
      const searching =
        useStation &&
        !(droppedCase(this) && relayNear(p,this.cargo,1.15)) &&
        !p.collected &&
        atPack(p);
      p.looting = searching ? p.looting + dt : 0;
      const patching = this.canSelfRepair(p);
      p.patching = patching ? p.patching + dt : 0;
      p.interrupted = false;
      if (useStation && !searching && this.chapter === 1 &&
          this.logReader === null && atShiftLog(p)) {
        this.logReader = p.id;
        p.useLatch = true;
        this.emit("shift-log", {actor: p.id});
      } else if (useStation && !searching && this.stage === "search" &&
          this.bellAt === null && atBellHandle(p)) {
        this.ringBell();
        p.useLatch = true;
      } else if (!searching && holdingUse && !rescueTarget &&
                 (!p.useLatch || this.cargo?.carrier === p.id)) {
        // A carrier can keep holding use from pickup through docking. A dropped
        // case has no carrier and still needs a fresh press to be picked up.
        relayUsers.add(p.id);
      }
      if (helping && buddy.aid >= rescueSeconds) {
        this.rememberAction("rescue",p,buddy,buddy);
        p.rescues++;
        buddy.hp = 45;
        buddy.downAt = null;
        buddy.vx = buddy.vz = 0;
        buddy.aid = 0;
        buddy.respawnAt = 0;
        buddy.life = ++this.generation;
        buddy.input = { dx: 0, dz: 0 };
        p.useLatch = true;
      } else if (searching && p.looting >= PACK.searchTime) {
        p.reserve[0] += PACK.sidearm;
        p.reserve[1] += PACK.rifle;
        p.patches++;
        p.collected = true;
        p.looting = 0;
        p.useLatch = true;
      } else if (p.patching >= PACK.patchTime) {
        p.hp = Math.min(100, p.hp + PACK.repair);
        p.patches--;
        p.patching = 0;
      } else if (
        this.stage === "search" &&
        useStation &&
        !searching &&
        atGenerator(p)
      ) {
        if (starter === null || p.id === this.starterSeat) starter = p.id;
      }
    }
    if (this.pump && (this.stage === "hold" || this.stage === "extract")) {
      this.advanceCoolingPumps(players, relayUsers, dt);
    }
    if (this.stage === "search") {
      this.starterSeat = starter;
      this.progress =
        starter !== null ? Math.min(1, this.progress + dt / 1.5) : 0;
      if (this.progress >= 1) {
        this.stage = "hold";
        for (const e of this.enemies) { e.indoor = null; e.noiseTurn = null; }
        this.poweredAt = this.now;
        this.rememberAction("power",this.players.get(starter),this.players.get(starter));
        this.pump = newPumpRelief();
        this.starterSeat = null;
        for (const p of players)
          if (p.input.use && atGenerator(p)) p.useLatch = true;
        this.waveAt = this.now;
        this.progress = 0;
      }
    }
    if (this.stage === "hold") {
      this.advanceWaveReserve(players);
      if (this.waveCue && this.waveCue.wave === this.nextWave) {
        if (this.now >= this.waveCue.arrival) {
          const gate = this.waveCue.gate;
          const points = entryPoints(gate, players, this.enemies);
          if (points) {
            const wave = this.nextWave;
            this.populate(points, {holdWave: wave});
            const remaining = this.waveCue.reboundAt == null
              ? reserveCount(wave, players, this.enemies) : 0;
            if (remaining) this.waveReserve = {wave, gate, remaining, at:this.now + 1.05};
            this.usedGates.push(gate);
            this.nextWave++;
            this.waveAt = this.now + 3.2;
            this.waveRestUntil = null;
            this.reliefUntil = 0;
          }
        }
      } else if (this.nextWave < entrances.length) {
        const watchUntil = this.waveAt + 7;
        let earliestWarning = this.waveAt;
        if (this.nextWave === 2 && this.waveCue?.wave === 1) {
          // After the second entry, listen for the last awake worker and its
          // reserves. A straggler gets only the existing recovery window.
          if (this.waveRestUntil === null && this.now - dt < watchUntil &&
              !this.waveReserve && this.enemies.every(e => !e.hp || e.sleeping))
            this.waveRestUntil = this.now + 5;
          earliestWarning = this.waveRestUntil ?? watchUntil;
        }
        const liveNearby = this.enemies.filter(
          (e) =>
            e.hp &&
            !e.sleeping &&
            e.alert &&
            players.some((p) => p.hp && distance(e, p) < 5 && reachable(e, p)),
        ).length;
        if (
          this.nextWave &&
          (players.some((p) => p.hp <= 30 || p.aid > 0 || p.fieldPatching > 0) || liveNearby >= 3)
        )
          this.reliefUntil = Math.min(watchUntil, this.now + 2.4);
        if (this.now >= Math.max(earliestWarning, this.reliefUntil))
          this.waveCue = {
            wave: this.nextWave,
            gate: chooseGate(this.usedGates, players),
            at: this.now,
            arrival: this.now + warningSeconds,
          };
      }
      if (this.nextWave === 3 && !this.waveReserve && this.enemies.every((e) => !e.hp || e.sleeping))
        this.stage = "extract";
    }
    if (
      this.stage === "extract" &&
      players.every((p) => p.hp && nearTerminal(p))
    )
      this.enterSafehouse(players);
    if (this.stage === "egress") {
      this.cargo.boarded = players.reduce((mask, p) => aboardLift(p) ? mask | (1 << p.id) : mask, 0);
      if (this.cargo.boarded === 3) {
        this.stage = "lift";
        haltRoverGuide(this.guide);
        for (const enemy of this.enemies) this.interruptMateFall(enemy);
        for (const p of players) {
          p.input = { dx: 0, dz: 0 };
          p.vx = p.vz = 0;
          p.fieldPatching = 0;
          p.aim = false;
        }
      } else if (this.guide) {
        stepRoverGuide(this.guide, players, this.enemies, dt);
        turnRoverHead(this.guide, players, dt);
      }
    } else if (this.chapter === 2) this.relayTick(players, relayUsers, dt);
    else if (this.stage === "yard") {
      this.workYardLine(players,relayUsers,dt);
      if (this.yardLine.clearedAt !== null && players.every(atMuster)) this.finishChapter("won");
    }
  }
  snapshot() {
    const frame = super.snapshot();
    const casualty = frame.players.find(p => !p.hp), medic = frame.players.find(p => p.hp);
    const previousSides = this.curtainEpoch === this.epoch ? this.curtainSides : null;
    this.curtainEpoch = this.epoch;
    this.curtainSides = this.chapter === 3 ? undefined
      : occupiedCurtainSides(previousSides, this.players.values(), this.enemies);
    for (const q of frame.players) {
      q.respawn = 0;
      const { aid, reserve, collected, patches, looting, patching } =
        this.players.get(q.id);
      Object.assign(q, {
        aid,
        downAt: this.players.get(q.id).downAt,
        reserve: [...reserve],
        collected,
        patches,
        looting,
        patching,
        fieldPatching: this.players.get(q.id).fieldPatching,
        fieldAmmo: this.fieldAmmoCount(this.players.get(q.id), this.players.get(1 - q.id)),
      });
    }
    return {
      ...frame,
      campaign: {
        ...(casualty && medic && {rescueAccess:rescueAccess(medic,casualty,this.blocksMovement)}),
        ...(this.curtainSides && {curtainSides: this.curtainSides}),
        epoch: this.epoch,
        chapter: this.chapter,
        guide: roverGuideFrame(this.guide),
        startedAt: this.startedAt,
        poweredAt: this.poweredAt,
        pump: this.pump && (this.stage === "hold" || this.stage === "extract") ? { ...this.pump } : null,
        bellAt: this.bellAt,
        logReader: this.logReader,
        cartSighted: this.cartSighted,
        starterSeat: this.stage === "search" ? this.starterSeat : null,
        ...(this.report ? { report:this.report, history:this.history } : {}),
        cargo: this.cargo ? { ...this.cargo, dispatch: {...this.cargo.dispatch},
          roller: this.cargo.roller ? {...this.cargo.roller, from: {...this.cargo.roller.from}} : null,
          response: this.cargo.response ? {...this.cargo.response} : null } : null,
        stage: this.stage,
        saveRevision: this.saveRevision,
        ...(this.stage === "safehouse" && this.lastBenchRepair ? {
          benchRepair: this.lastBenchRepair,
          benchActions: this.benchActions.map(action => action && this.now - action.at < benchActionSeconds ? action : null),
        } : {}),
        saveResult: this.saveResult,
        saveWarning: this.saveWarning,
        ...(this.stage === "departure"
          ? {
              departure: {
                chapter: this.savedChapter,
                savedAt: this.saved.savedAt,
                recovered: this.saveRecovered,
                choices: [...this.saveChoices],
                crew: this.saved.crew.map(
                  ({ hp, slot, ammo, reserve, patches, kills, lamp }) => ({
                    lamp,
                    hp,
                    slot,
                    ammo,
                    reserve,
                    patches,
                    kills,
                  }),
                ),
              },
            }
          : {}),
        calls: this.activeCalls().map((call) => ({ ...call })),
        progress: this.progress,
        wave: this.nextWave,
        waveCue:
          this.stage === "hold" && this.waveCue ? { ...this.waveCue } : null,
        votes: [...this.votes],
        ...(this.chapter === 2 && this.stage === "won" ? {yardVotes:[...this.yardVotes]} : {}),
        ...(this.chapter === 3 ? {yardLine:this.yardLineFrame(),yardArrived:frame.players.filter(atMuster).map(p=>p.id),
            yardAlarm:this.yardAlarm ? {...this.yardAlarm} : null} : {}),
        collected: frame.players.filter((p) => p.collected).map((p) => p.id),
        enemies: this.enemies.map(
          ({
            id,
            x,
            z,
            yaw,
            gaze,
            hp,
            speed,
            attack,
            swipeMissed,
            kind,
            clipTime,
            gaitClip,
            clipBlend,
            breathCut,
            shoulderPass,
            doorwayBrake,
            balance,
            corner,
            spawnedAt,
            goggleCrack,
            brace,
            downAt,
            hits,
            sleeping,
            listening,
            listener,
            listenerAt,
            yardHear,
            noiseTurn,
            yardLurker,
            yardStirAt,
            dazzled,
            investigation,
            call,
            callLeft,
            responder,
            mateFall,
            entryAt,
            entrySide,
          }) => ({
            ...(gaze ? { gaze } : {}),
            id,
            x,
            z,
            yaw,
            hp,
            speed,
            attack,
            ...(swipeMissed && attack > 0 && hp > 0 ? {swipeMissed:true} : {}),
            kind,
            clipTime,
            ...(gaitClip ? {gaitClip} : {}),
            ...(clipBlend && (hp || this.now < clipBlend.at+clipBlend.duration) ? {clipBlend} : {}),
            ...(breathCut != null ? { breathCut } : {}),
            ...(balance && (hp ? this.now-balance.at < impactBalanceSeconds :
              downAt-balance.at < impactBalanceSeconds && this.now-downAt < deathBlendSeconds) ? {balance:{...balance}} : {}),
            ...(shoulderPass && hp ? {shoulderPass:{...shoulderPass}} : {}),
            ...(doorwayBrake && hp && !attack ? {doorwayBrake} : {}),
            ...(corner && hp ? {corner} : {}),
            spawnedAt,
            ...(goggleCrack && {goggleCrack:{local:[...goggleCrack.local]}}),
            ...(brace && { brace }),
            ...(downAt === undefined ? {} : { downAt }),
            hits,
            sleeping: !!sleeping,
            listening: !!listening,
            ...(listener ? {listener, listenerAt} : {}),
            ...(yardLurker && {yardLurker:true}),
            ...(yardStirAt != null && {yardStirAt}),
            ...(noiseTurn && hp && this.stage === "search" && {noiseTurn:{...noiseTurn}}),
            ...(yardHear && hp && {yardHear:{...yardHear}}),
            ...(dazzled ? { dazzled: true } : {}),
            ...(investigation ? { investigation } : {}),
            ...(call ? { call, callLeft } : {}),
            ...(responder ? { responder: true, entryAt, entrySide } : {}),
            ...(mateFall ? {mateFall: {...mateFall}} : {}),
          }),
        ),
      },
    };
  }
}
