// A host-controlled second seat. All movement, equipment and interactions pass
// through the same command handler used by the second browser.
import { YARD_ALARM } from "../src/yard-alarm.js";
import { YARD_MUSTER, YARD_PHONES, yardPhoneAt } from "../src/yard.js";
import { Vector3 } from "three";
import { sceneOccludes } from "./arena.mjs";
import { aboardLift, LIFT } from "../src/annex.js";
import { atHandoff, atPack, DEPOT, DOCK, packStations, RENDEZVOUS, SWITCH } from "../src/chapter.js";
import { assignedPress, pressAt } from "../src/dispatch.js";
import { canStep, floorAt, nearTerminal, reachable, withinRescueReach } from "../src/route.js";
import { eyeHeight } from "../src/stance.js";
import { ROLLER } from "../src/transfer-gallery.js";
import { atRollerEnd } from "../src/case-roller.js";
import { casePassLane, casePassRequest } from "../src/case-pass.js";
import { mapTrail } from "../src/walk-grid.js";
import { LOADOUT } from "../src/loadout.js";
import { atPumpCabinet, atPumpValve, PUMP_CABINET, PUMP_VALVE } from "../src/pump-relief.js";

const brains = new WeakMap();
const distance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
const origin = new Vector3(), ray = new Vector3();
const still = {x:0,z:0};
function send(game,bot,kind,data = {}) {
  game.command(bot,{kind,seq:bot.seq+1,life:bot.life,epoch:game.epoch,...data});
}

function ready(game,bot,human) {
  if (game.stage === "departure") {
    const humanPick = game.saveChoices[human.id];
    const pick = humanPick === "new" ? "new" : Number.isInteger(humanPick) ? 1-humanPick : null;
    if (pick !== null && game.saveChoices[bot.id] !== pick) send(game,bot,"choose-start",{pick});
    return true;
  }
  if (["safehouse","lost","won"].includes(game.stage)) {
    if (game.stage === "won" && game.chapter === 2 && game.yardVotes.has(human.id) && !game.yardVotes.has(bot.id)) {
      send(game,bot,"yard-vote");
      return true;
    }
    if (game.votes.has(human.id) && !game.votes.has(bot.id))
      send(game,bot,game.stage==="safehouse" ? "continue" : "retry");
    return true;
  }
  return !bot.hp || game.stage === "waiting" || game.stage === "lift";
}

function nearby(a,b,range) { return distance(a,b)<range && reachable(a,b); }

// The map trail covers walls and stairs. At a nearby cabinet, rolling door or
// moving robot, look for a reachable place to kneel on the casualty's side.
function rescueStep(game,bot,human) {
  const step = .32, extent = 9;
  const queue = [{x:bot.x,z:bot.z,i:0,j:0,first:null}];
  const seen = new Set(["0,0"]);
  for (let index=0; index<queue.length; index++) {
    const from = queue[index];
    for (const [di,dj] of [[1,0],[-1,0],[0,-1],[0,1]]) {
      const i=from.i+di, j=from.j+dj, key=i+","+j;
      if (Math.abs(i)>extent || Math.abs(j)>extent || seen.has(key)) continue;
      const next = {x:bot.x+i*step,z:bot.z+j*step};
      if (!reachable(from,next,game.blocksMovement)) continue;
      seen.add(key);
      const first = from.first ?? next;
      if (withinRescueReach(next,human,game.blocksMovement)) return first;
      queue.push({...next,i,j,first});
    }
  }
  return null;
}

function task(game,bot,human,brain) {
  if (!human.hp) {
    if (withinRescueReach(bot,human,game.blocksMovement)) return {goal:human,using:true};
    if (distance(bot,human)<2.8 && reachable(bot,human) && !reachable(bot,human,game.blocksMovement)) {
      if (brain.rescueAt == null || game.now>=brain.rescueAt ||
          (brain.rescueStep && distance(bot,brain.rescueStep)<.10)) {
        brain.rescueStep=rescueStep(game,bot,human);
        brain.rescueAt=game.now+.35;
      }
      return {goal:brain.rescueStep ?? bot,stop:.06,direct:true};
    }
    return {goal:human,stop:0};
  }
  brain.rescueAt=null;
  if (game.stage === "search" && bot.partnerHold?.epoch === game.epoch)
    return {goal:bot.partnerHold,stop:.14,holding:true};
  if (game.stage === "yard") {
    const chosen = yardPhoneAt(human);
    if (game.yardLine.clearedAt === null && chosen) {
      const other = chosen === "crank" ? "line" : "crank";
      const phone = YARD_PHONES[other];
      return {goal:phone.access, focus:phone, stop:.16, using:yardPhoneAt(bot) === other};
    }
    if (game.yardLine.clearedAt !== null && distance(human,YARD_MUSTER)<3.75)
      return {goal:{x:YARD_MUSTER.x+(human.x>YARD_MUSTER.x ? -.62 : .62),z:YARD_MUSTER.z},stop:.22};
  }
  const box=game.cargo, pump=game.pump;
  if (game.stage==="deliver" && box?.carrier!=null && human.input.use && !human.useLatch &&
      game.canWork(human) && casePassLane(game.players.get(box.carrier),game.players.get(1-box.carrier)) &&
      casePassRequest(human,bot,game.blocksMovement)) {
    return {goal:human,stop:1.05,using:distance(bot,human)<1.18,passing:true};
  }
  if (pump && pump.claimedBy===null && human.input.use) {
    if (atPumpCabinet(human)) return {goal:{x:PUMP_VALVE.x,z:PUMP_VALVE.z-.7},stop:.18,using:atPumpValve(bot)};
    if (atPumpValve(human)) return {goal:{x:PUMP_CABINET.x,z:PUMP_CABINET.z-.70},stop:.18,using:atPumpCabinet(bot)};
  }
  if (!bot.collected && (human.collected || human.input.use) && distance(human,DEPOT)<3) {
    const station=packStations[bot.id];
    // Approach from the aisle side so the other player can stay at their drawer.
    const aisle={x:station.x+.86,z:station.z-.42};
    brain.atDrawer ||= nearby(bot,aisle,.33) || atPack(bot);
    return brain.atDrawer ? {goal:station,stop:.11,using:atPack(bot)} : {goal:aisle,stop:.16};
  }
  brain.atDrawer=false;
  if (game.stage==="extract" && (nearTerminal(human) || nearby(human,RENDEZVOUS,3.2)))
    return {goal:{x:human.x>RENDEZVOUS.x ? .75 : 1.42,z:RENDEZVOUS.z},stop:.15};
  if (game.stage==="egress" && (aboardLift(human) || nearby(human,LIFT,4.0)))
    return {goal:{x:LIFT.x+(human.x>LIFT.x ? -.65 : .65),z:LIFT.z},stop:.2};
  const press=assignedPress(game,bot.id);
  if (press) return {goal:press,stop:.25,using:pressAt(bot)===box.dispatch.manifest};
  if (game.stage==="deliver") {
    if (box.roller) return {goal:ROLLER.unloadAccess,stop:.18,using:box.roller.ready && atRollerEnd(bot,false)};
    if (box.dropped && box.droppedBy===human.id)
      return {goal:box,stop:.7,using:nearby(bot,box,1.1)};
    if (box.carrier!=null) {
      const carrying=box.carrier===bot.id;
      const station=carrying ? DOCK : SWITCH;
      if (carrying || distance(human,DOCK)<6 || atHandoff(bot,false) && distance(human,DOCK)<9)
        return {goal:station,stop:.16,using:distance(bot,station)<.28 && atHandoff(bot,carrying)};
    }
  }
  return {goal:human,stop:1.65};
}

// Step out of the player's path when they double back in a narrow passage.
function steer(game,bot,human,brain,job) {
  const blocked=game.movementObstacles(bot);
  const free=(x,z) => canStep(bot,x,z,blocked) && !game.blocksMovement(x,z);
  if(job.using) return still;
  const gap=distance(bot,human), dx=human.input.dx??0,dz=human.input.dz??0;
  const hx=dx*Math.cos(human.yaw)+dz*Math.sin(human.yaw), hz=-dx*Math.sin(human.yaw)+dz*Math.cos(human.yaw);
  if(job.goal===human && human.hp && gap<1.15 && hx*(bot.x-human.x)+hz*(bot.z-human.z)>.32*gap) {
    const side=(bot.x-human.x)*-hz+(bot.z-human.z)*hx>=0 ? 1 : -1;
    for(const s of [side,-side])
      if(free(bot.x-s*hz*.33,bot.z+s*hx*.33)) return {x:-s*hz,z:s*hx};
    if(free(bot.x+hx*.28,bot.z+hz*.28)) return {x:hx,z:hz};
  }
  if (nearby(bot,job.goal,job.stop)) return still;
  if (!job.direct && (!brain.step || game.now>=brain.routeAt || distance(bot,brain.step)<.16 || distance(brain.goal,job.goal)>.6)) {
    const trail=brain.trail(bot,job.goal);
    brain.step=trail.slice(1).find(p=>distance(p,bot)>.075) ?? job.goal;
    brain.goal={x:job.goal.x,z:job.goal.z};
    brain.routeAt=game.now+.25;
  }
  const waypoint=job.direct ? job.goal : brain.step;
  const len=distance(bot,waypoint);
  if (len<.035) return still;
  const x=(waypoint.x-bot.x)/len,z=(waypoint.z-bot.z)/len;
  const sign=(bot.x-human.x)*-z+(bot.z-human.z)*x>=0 ? 1 : -1;
  for (const a of [0,sign*.56,-sign*.56,sign*1.08,-sign*1.08,sign*1.55,-sign*1.55]) {
    const vx=x*Math.cos(a)-z*Math.sin(a),vz=x*Math.sin(a)+z*Math.cos(a);
    if (free(bot.x+vx*.18,bot.z+vz*.18)) return {x:vx,z:vz};
  }
  return still;
}

function sight(game,bot,e) {
  origin.set(bot.x,floorAt(bot.x,bot.z)+eyeHeight(bot.crouch),bot.z);
  ray.set(e.x-origin.x,floorAt(e.x,e.z)+1.1-origin.y,e.z-origin.z);
  const range=ray.length();
  return range>.01 && !sceneOccludes(origin,ray.multiplyScalar(1/range),range-.16,game.surfacesAt(bot.x,bot.z));
}

function canDefend(game, e, bot, human, quiet) {
  if (!quiet || !e.indoor || e.attack > 0) return true;
  const seen = e.indoor.seenUntil > game.now && game.players.get(e.indoor.seenId)?.hp;
  return !!seen || nearby(bot,e,1.25) || nearby(human,e,1.25);
}

function threat(game,bot,human,brain,quiet) {
  if (game.now>=brain.scanAt || quiet!==brain.quiet ||
      brain.enemy && (!brain.enemy.hp || !canDefend(game,brain.enemy,bot,human,quiet))) {
    brain.quiet=quiet;
    brain.scanAt=game.now+.16;
    brain.enemy=null;
    let best=Infinity;
    for (const e of game.enemies) {
      if (!e.hp || e.sleeping || e.call==="dormant" || e.entry) continue;
      const gap=distance(bot,e);
      // A blinded worker following a decoy has not found either player.
      if (e.listener && !e.attack) continue;
      if (gap>13 || (!e.alert && !e.attack && gap>4) || !canDefend(game,e,bot,human,quiet)) continue;
      const priority=Math.min(gap,distance(human,e)+1.2);
      if(priority<best && sight(game,bot,e)){brain.enemy=e;best=priority;}
    }
  }
  return brain.enemy;
}

export function drivePartner(game, bot, human, dt) {
  if (!(dt>0) || !bot || !human || game.players.get(bot.id)!==bot || game.players.get(human.id)!==human || ready(game,bot,human)) return;
  let brain=brains.get(bot);
  if (!brain || brain.epoch!==game.epoch || brain.life!==bot.life) {
    brain={epoch:game.epoch,life:bot.life,scanAt:0,routeAt:0,trail:mapTrail(),enemy:null};
    brains.set(bot,brain);
  }
  const call=game.radio.get(human.id);
  if (call && !call.ack && call.epoch===game.epoch && (call.until??Infinity)>game.now && game.now-call.at>=.35)
    send(game,bot,"radio-ack",{callId:call.id});
  const job=task(game,bot,human,brain);
  const quiet=game.stage==="search" && human.hp>0 && (human.input.crouch===true || !!job.holding);
  const enemy=threat(game,bot,human,brain,quiet);
  const patch=human.hp>0 && !enemy && !job.using && !job.passing && bot.patches>0 && bot.hp<=65 && distance(bot,human)<3.2;
  const move=patch ? still : steer(game,bot,human,brain,job);
  const moving=move.x!==0 || move.z!==0;
  const gap=distance(bot,human), following=job.goal===human && human.hp>0;
  // Keep the leader's noise profile until the pair are genuinely separated.
  // Hysteresis lets the partner close the gap without toggling gait every step.
  brain.catchingUp=following && gap>(brain.catchingUp ? 2.7 : 5.8);
  // The partner may reach the chains several steps after the leader stands up.
  const atChains = game.stage === "yard" && !game.yardAlarm && bot.x >= YARD_ALARM.xMin-.25 &&
    bot.x <= YARD_ALARM.xMax+.25 && Math.abs(bot.z-YARD_ALARM.z) < .9;
  const crouch=!!job.holding || atChains || (human.hp>0 && human.input.crouch===true);
  const leaderSprinting=human.input.sprint && Math.hypot(human.input.dx??0,human.input.dz??0)>.03;
  const sprint=moving && !crouch && (!following || brain.catchingUp || leaderSprinting);
  const focus=job.passing ? human : job.using && job.focus ? job.focus : enemy && !job.using ? enemy : moving ? {x:bot.x+move.x,z:bot.z+move.z} : job.goal;
  const yaw=job.holding && !enemy && !moving ? bot.yaw : distance(bot,focus)>.01 ? Math.atan2(bot.x-focus.x,bot.z-focus.z) : bot.yaw;
  const pitch=focus===enemy ? Math.atan2(floorAt(enemy.x,enemy.z)+1.1-floorAt(bot.x,bot.z)-eyeHeight(bot.crouch),Math.max(.01,distance(bot,enemy))) :
    job.using && job.focus ? Math.atan2(job.focus.y-floorAt(bot.x,bot.z)-eyeHeight(bot.crouch),Math.max(.01,distance(bot,focus))) : 0;
  const working=!!job.using || !!job.passing || patch;
  if (!working && !bot.reloadAt) {
    const slot=bot.slot, other=1-slot;
    if (!bot.ammo[slot] && !bot.reserve[slot] && (bot.ammo[other] || bot.reserve[other])) send(game,bot,"slot",{slot:other});
    else if (bot.reserve[slot] && (!bot.ammo[slot] || !enemy && bot.ammo[slot]<LOADOUT[slot].capacity*.45)) send(game,bot,"reload");
  }
  const fire=!!enemy && !working && !bot.reloadAt && bot.ammo[bot.slot]>0;
  send(game,bot,"input",{dx:move.x*Math.cos(yaw)-move.z*Math.sin(yaw),dz:move.x*Math.sin(yaw)+move.z*Math.cos(yaw),
    yaw,pitch,trigger:fire && LOADOUT[bot.slot].automatic,sprint,crouch,
    use:!!job.using && !bot.useLatch,patch});
  if(fire && !LOADOUT[bot.slot].automatic && game.now-bot.lastShot>=LOADOUT[bot.slot].interval) send(game,bot,"shot");
  if(enemy && !working && distance(bot,enemy)<1.4 && game.now>=bot.shoveAt && !bot.reloadAt) send(game,bot,"shove");
}
