import { houseActorGround } from "./solo-actor-ground.js";
import { advanceHouseStage, crowdLoad, fireDoorAmbush, houseAmbush, houseHears, houseRestPose, houseShoulder, rushPose } from "./solo-alert.js";
import { advanceCrowdGait, advanceThresholdPeek } from "./infected-state.js";
import { goggleView } from "./goggle-view.js";
import { advanceDoorwayBrake, doorwayPace } from "./doorway-crowd.js";
import { chaseHeading, inSwipeLane, lookAlong, withinSightArc, strikeBearing, turnIntoSwipe } from "./infected-swing.js";
import * as T from "three/webgpu";
import { loadInfected, makeInfected } from "./infected.js";
import { DOOR, FIRE_DOOR_ANGLES, SPAWNS, RISE, houseFloor, houseNext, moveHouse } from "./solo-layout.js";
import { createImpactMarks } from "./impact-marks.js";
import { infectedShadeMaterial } from "./infected-shadow.js";
import { createParticles } from "./particles.js";
import { loadDischarge } from "./quarters-discharge.js";
import { createSoloWoundFx } from "./solo-wound-fx.js";
import { createResidentInjuries, woundResident } from "./resident-injuries.js";
import { createResidentRegionLookup, createResidentTrace } from "./resident-shot-surface.js";
import { createResidentDamageArt } from "./resident-damage-art.js";
import { advanceResidentRecovery, advanceStrideLoad, interruptResidentBody, moveResidentBody, reachPace, startResidentRecovery } from "./resident-motion.js";
import { advanceResidentLunge, handContact, interruptResidentLunge, lungePose, lungeReach,
  resolveResidentLunge, startResidentLunge, trimLungeAtPlayer } from "./resident-lunge.js";
const up = new T.Vector3(0, 1, 0),
  lineRay = new T.Raycaster();
export async function createEncounter(scene, world, audio, maps, interactions) {
  const [models, discharge] = await Promise.all([loadInfected(),loadDischarge(scene,world)]);
  const fx = createParticles(scene, maps);
  const wounds = createSoloWoundFx(scene, world);
  const shots = [],
    marks = createImpactMarks(scene, world.ruin.plaster);
  const bulletGeo = new T.CylinderGeometry(0.007, 0.004, 1, 5);
  const shotMat = new T.MeshBasicMaterial({
    color: new T.Color(3.2, 1.6, 0.54),
  });
  const sole = new T.Vector3();
  const roomEye = new T.Vector3();
  const duckGaze = new T.Vector3(), projectileEnd = new T.Vector3();
  const playerGround = new T.Vector3();
  const playerSpace = {hp:1,root:{position:playerGround}};
  let stage = 0, doorOpen = false, doorCracked = false;
  const units = SPAWNS.map((spec, i) => {
    const avatar = makeInfected(models[spec.ambush === "door" ? 0 : i % models.length], i, null, false, null, false, houseActorGround, true, spec.ambush === "door"),
      root = avatar.root;
    const skin = [];
    root.traverse(node => { if (node.isSkinnedMesh) skin.push(node); });
    scene.add(root);
    const shadow = avatar.attachShadow(infectedShadeMaterial());
    return {
      spec,
      i,
      root,
      avatar,
      skin,
      regionAt:createResidentRegionLookup(avatar),
      damageArt:createResidentDamageArt(avatar,root,scene,houseActorGround,world,skin),
      goggles:goggleView(root,skin),
      inhale: (pitch, delay) => audio.infected(root.position, "breath", pitch, delay),
      shadow,
      target: new T.Vector3(),
      gazePoint: new T.Vector3(),
      threshold: {age:0,used:false,holding:false},
      attackPose: {},
      pose: {},
      motion: {x:0,z:0},
      step(point, _take, weight, kind) {
        if (point.distanceToSquared(roomEye) >= 121) return;
        const floor = houseActorGround.surfaceAt(point.x, point.z, root.position.y);
        sole.copy(point).setY(floor);
        const intensity = (weight ?? .55) * (kind === "catch" || kind === "strike" ? 1.2 : 1);
        interactions.emitInteraction({
          type: "footstep", surface: world.surfaceAt(sole).surface,
          position: { x: sole.x, y: floor + .065, z: sole.z },
          floorY: floor, intensity, actorId: "resident-" + i,
        });
      },
      hands: ["left","right"].map(side=>({
        bone:avatar.volumes.findLast(v=>v.part==="arm" && v.side===side).end,
        prior:new T.Vector3(),
      })),
    };
  });
  for (const u of units) {
    const neighbors = units.filter(peer => peer !== u);
    u.moveOptions = {doorOpen:false,units:neighbors};
    u.move = (_point,dx,dz) => {
      const sameFloor = Math.abs(playerGround.y-u.root.position.y) < .73;
      neighbors.length = units.length - 1 + Number(sameFloor);
      if (sameFloor) neighbors[units.length - 1] = playerSpace;
      u.moveOptions.doorOpen = world.doorPassable;
      u.moveOptions.doorAngle = world.doorAngle;
      moveHouse(u.root.position,dx,dz,u.moveOptions);
    };
  }
  function clear(list) {
    for (const item of list) {
      scene.remove(item.mesh);
    }
    list.length = 0;
  }
  function reset() {
    audio.clearVoices();
    doorOpen = doorCracked = false;
    stage = 0;
    clear(shots);
    marks.reset();
    fx.reset();
    discharge.reset();
    wounds.reset();
    for (const u of units) {
      u.damageArt.reset();
      u.avatar.reset();
      u.goggles?.filterBroken(false);
      Object.assign(u, {
        hp: 1,
        injuries:createResidentInjuries(),
        runningStride: false,
        strideChangeTime: 0,
        doorwayBrake: 0,
        fallAge: 0,
        recovery: null,
        buckle: 0,
        speed: 0,
        shoulderPass: null,
        sleeping: true,
        stir: 0,
        delay: 0,
        roundedCorner: false,
        spentDoorStrike: false,
        exposedAge: 0,
        pathAge: 0,
        next: null,
        dormantAge: 0,
        alert: 0,
        sight: 0,
        visible: false,
        noticeAge: Infinity,
        noticeSide: 0,
        wind: 0,
        lunge: null,
        pressureGrace: 0,
        swipeMissed: false,
        swipeResolved: false,
        cool: 0,
        stun: 0,
      });
      u.motion.x = u.motion.z = u.motion.gatherAge = 0;
      u.threshold.age = 0;
      u.threshold.holding = u.threshold.used = false;
      u.root.position.set(u.spec.x, u.spec.y, u.spec.z);
      u.root.rotation.set(0, u.spec.yaw ?? 0.72 * u.i, 0);
      u.target.copy(u.root.position);
      u.avatar.update(.001, {speed:0,down:false,sleeping:true,yardLurker:true,roomRest:houseRestPose(u.i,true,0),
        doorAmbush:u.spec.ambush==="door" ? fireDoorAmbush(0,0,u.root.position) : null});
    }
  }
  const wallContacts=[];
  function wallHit(origin, direction, range, sightOnly = false, near = .015) {
    lineRay.set(origin, direction);
    lineRay.near = near;
    lineRay.far = range;
    wallContacts.length=0;
    lineRay.intersectObjects(world.solidSurfaces(lineRay), false, wallContacts);
    return sightOnly ? wallContacts.find(hit => hit.object.userData.surface !== "glass") : wallContacts[0];
  }
  function wake(u, point, stagger = 0) {
    u.target.copy(point);
    u.pathAge = 0;
    u.alert = 10;
    if (!u.sleeping) return;
    u.sleeping = false;
    u.stir = 0;
    u.delay = stagger;
    u.noticeAge = 0;
    const p = u.root.position;
    u.noticeSide = Math.sign(lookAlong(u.root.rotation.y, point.x - p.x, point.z - p.z)) || 1;
    audio.infected(p, u.spec.ambush || u.i % 3 ? "breath" : "startle",
      .86 + .045 * (u.i % 6), stagger);
  }
  function release(next, point) {
    if (next <= stage) return;
    for (const u of units) {
      if (u.hp && u.sleeping && u.spec.stage > stage && u.spec.stage <= next)
        wake(u, point, u.spec.ambush ? .04 : .26 + .25 * (u.i % 4));
    }
    stage = next;
  }
  function openDoor(point) {
    doorOpen = true;
    doorCracked = false;
    playerGround.set(point.x, point.y ?? 0, point.z);
    release(1, playerGround);
  }
  function closeDoor() {
    doorOpen = doorCracked = false;
    for (const u of units) u.sight = 0;
  }
  function crackDoor() {
    doorCracked = true;
    for (const u of units) u.sight = 0;
  }
  const released = u => u.spec.stage <= stage || (doorCracked && u.spec.ambush === "door");
  const ear = new T.Vector3(), toSound = new T.Vector3(), soundGround = new T.Vector3();
  function hearInteraction(event, bus) {
    if (event.actorId !== "player") return;
    for (const u of units) {
      if (!u.hp || u.visible || u.lunge || !released(u) || u.noticeAge < .48) continue;
      const p = u.root.position;
      ear.set(p.x, p.y + 1.3, p.z);
      const heard = bus.hear({ x: ear.x, y: ear.y, z: ear.z, floorY: p.y }, event);
      if (!heard) continue;
      soundGround.set(heard.arrival.x, event.floorY ?? p.y, heard.arrival.z);
      if (heard.vertical) soundGround.copy(p);
      const alert = u.alert;
      wake(u, soundGround);
      u.noticeAge = 0;
      u.noticeSide = Math.sign(lookAlong(u.root.rotation.y, soundGround.x - p.x, soundGround.z - p.z));
      u.alert = Math.max(alert, 4);
    }
  }
  function hear(source, radius) {
    soundGround.set(source.x, playerGround.y, source.z);
    for (const u of units) {
      if (!u.hp || u.visible || u.lunge || !released(u)) continue;
      const p = u.root.position;
      ear.set(p.x, p.y + 1.3, p.z);
      toSound.set(source.x, soundGround.y + 1.4, source.z).sub(ear);
      const range = toSound.length();
      if (range > radius) continue;
      const blocked = range > .1 && !!wallHit(ear, toSound.normalize(), range - .09);
      if (!houseHears(p, soundGround, radius, blocked)) continue;
      const alert = u.alert;
      wake(u, soundGround);
      u.noticeAge = 0;
      u.noticeSide = Math.sign(lookAlong(u.root.rotation.y, source.x - p.x, source.z - p.z));
      u.alert = Math.max(alert, 8);
    }
  }
  const clearNeighbor = (a, b) => houseNext(a, b, doorOpen) === b;
  function moveResident(u, dx, dz) {
    u.move(u.root.position,dx,dz);
  }
  function carryResident(u, x, z, dt, mode) {
    return moveResidentBody(u.motion,u.root.position,x,z,dt,mode,u.move);
  }
  function launch(origin, direction, speed, muzzle = origin) {
    hear(origin, 20);
    const mesh = new T.Mesh(bulletGeo, shotMat);
    mesh.quaternion.setFromUnitVectors(up, direction);
    mesh.scale.y = 0.32;
    scene.add(mesh);
    mesh.position.copy(muzzle);
    shots.push({
      mesh,
      origin: origin.clone(),
      groundOrigin: playerGround.clone(),
      pos: origin.clone(),
      offset: muzzle.clone().sub(origin),
      distance: 0,
      direction: direction.clone(),
      speed,
      range: 58,
    });
  }
  function impact(hit) {
    if (!hit?.face) return;
    const normal = hit.face.normal
      .clone()
      .transformDirection(hit.object.matrixWorld);
    const kind =
      hit.object.userData.surface ||
      (hit.object.material?.metalness > 0.3 ? "metal" : "stone");
    const wear = marks.add(hit.point, normal, kind);
    fx.impact(hit.point, normal, kind, wear);
    if (kind === "stone" || kind === "wood")
      world.ruin.debris(
        hit.point,
        normal,
        kind === "wood" ? "wood" : "plaster",
        wear,
      );
    audio.surface(kind, hit.point);
  }
  const view = new T.Vector3(),
    delta = new T.Vector3(),
    hitRay = new T.Ray();
  const posedSurface = createResidentTrace(), skinNormal = new T.Vector3(),
    edgeA = new T.Vector3(), edgeB = new T.Vector3(), edgeC = new T.Vector3();
  function surfaceNormal(hit) {
    if (!hit?.face) return null;
    const {object, face} = hit;
    object.localToWorld(object.getVertexPosition(face.a,edgeA));
    object.localToWorld(object.getVertexPosition(face.b,edgeB));
    object.localToWorld(object.getVertexPosition(face.c,edgeC));
    return skinNormal.crossVectors(edgeB.sub(edgeA),edgeC.sub(edgeA)).normalize();
  }
  // Present the actual impact materials once behind the loading screen.
  // reset() restores the residents, marks and all transient meshes before play.
  function prepareImpactFrames(eye) {
    const incoming=new T.Vector3(0,0,-1);
    for(const [i,part] of ["torso","head"].entries()){
      const u=units[i] ?? units[0];
      if (!u) break;
      u.root.position.set(eye.x+(i-.5)*.66,0,eye.z-2.1);
      u.root.rotation.set(0,0,0);
      u.avatar.reset();
      u.avatar.update(.016,{speed:0,down:false});
      for(const volume of u.avatar.volumes.filter(v=>v.part===part)){
        const at=volume.pos.clone().add(new T.Vector3(0,part==="head"?.07:0,.48));
        const contact=posedSurface(u.skin,hitRay.set(at,incoming),1);
        if(!contact || u.regionAt(contact).part!==part)continue;
        const sample=createResidentInjuries();
        if(part==="torso"){woundResident(sample,volume);woundResident(sample,volume);}
        const injury=woundResident(sample,volume);
        wounds.emit(contact.point,incoming,surfaceNormal(contact),part,injury.dead,contact,injury);
        u.damageArt.strike(volume,injury,contact,contact.point,incoming);
        break;
      }
    }
    const wall=wallHit(eye,incoming,16);
    if(wall?.face){
      const n=wall.face.normal.clone().transformDirection(wall.object.matrixWorld);
      fx.impact(wall.point,n,"stone",marks.add(wall.point,n,"stone"));
      world.ruin.debris(wall.point,n,"plaster",1);
    }
    fx.update(0);
    discharge.update(.016,eye);
    wounds.settle(eye.clone().setY(.04));
    wounds.update(.016);
    wounds.update(.016,eye);
  }
  const wrist = new T.Vector3(), chestTarget = new T.Vector3(), strikeRay = new T.Vector3();
  const pendingLunges = [];
  function recoverySpace(u) {
    if (!u.recovery) return 1;
    const yaw = u.root.rotation.y, {side,forward} = u.recovery;
    const reach = u.recovery.type==="spill" ? .82 : .59;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    view.copy(u.root.position);
    view.y += .72;
    strikeRay.set(side*cos+forward*sin*.35,0,-side*sin+forward*cos*.35).normalize();
    const wall = wallHit(view,strikeRay,reach);
    return wall ? T.MathUtils.clamp((wall.distance-.13)/(reach-.13),.10,1) : 1;
  }
  const armStart = new T.Vector3(), contactPoint = new T.Vector3();
  function between(from,to,pad=.035) {
    strikeRay.subVectors(to,from);
    const range = strikeRay.length();
    return range>pad && wallHit(from,strikeRay.normalize(),range-pad);
  }
  function landedLunge(u, eye) {
    const p = u.root.position;
    const sameFloor=Math.abs(playerGround.y-p.y)<.53;
    const open=u.lunge.check && !u.lunge.resolve && sameFloor && inSwipeLane(p,u.lunge.yaw,eye);
    chestTarget.set(eye.x,eye.y-.30,eye.z);
    let landed=false;
    for (const hand of u.hands) {
      hand.bone.getWorldPosition(wrist);
      const contact = open && !landed && handContact(hand.prior,wrist,chestTarget,.31,contactPoint);
      hand.prior.copy(wrist);
      if (!contact) continue;
      armStart.set(p.x,p.y+1.04,p.z);
      landed = !between(armStart,contactPoint) && !between(contactPoint,chestTarget);
    }
    return landed;
  }
  function lungeForward(u,travel,dt) {
    const p=u.root.position, {yaw}=u.lunge;
    const sin=Math.sin(yaw), cos=Math.cos(yaw);
    const x=p.x, z=p.z;
    view.set(x,p.y+.68,z);
    strikeRay.set(sin,0,cos);
    const wall=wallHit(view,strikeRay,Math.max(1,travel+.28));
    if (travel > 0 && wall?.distance <= .50 && !u.lunge.doorBash && world.physics?.isDoorMesh(wall.object)) {
      u.lunge.doorBash = true;
      world.physics.bashDoor(wall.point, strikeRay, 1.15, "infected-" + u.i);
    }
    const room=wall ? T.MathUtils.clamp((wall.distance-.25)/.78,0,1) : 1;
    const move=trimLungeAtPlayer(p,playerGround,yaw,Math.min(travel,wall ? Math.max(0,wall.distance-.25) : travel));
    if (move>0) moveResident(u,sin*move,cos*move);
    u.motion.x=(p.x-x)/Math.max(dt,.001);
    u.motion.z=(p.z-z)/Math.max(dt,.001);
    u.attackPose.forward = room;
    return Math.hypot(u.motion.x,u.motion.z);
  }
  function tick(dt, time, eye, yaw, onHit, onDamage, ground, bodyEye = eye) {
    pendingLunges.length=0;
    roomEye.copy(eye);
    playerGround.set(ground?.x ?? eye.x, ground?.y ?? houseFloor(eye.x, eye.z, eye.y - 1.4), ground?.z ?? eye.z);
    release(advanceHouseStage(stage, doorOpen, playerGround, RISE), playerGround);
    for (const u of units) {
      const p = u.root.position,
        oldX = p.x,
        oldZ = p.z,
        cue = houseAmbush[u.spec.ambush],
        injuries = u.injuries;
      if (u.hp <= 0) {
        const gathering = u.buckle > 0;
        u.speed = carryResident(u,0,0,dt,gathering ? "hit" : "fall");
        if (gathering) {
          u.buckle = Math.max(0,u.buckle-dt);
          u.recovery = advanceResidentRecovery(u.recovery,dt,recoverySpace(u));
          u.avatar.update(dt,{down:false,speed:u.speed,poseTime:time,fallingStep:true,wounded:true,
            residentRecovery:u.recovery},
            u.step);
          continue;
        }
        u.fallAge += dt;
        const landing = u.avatar.update(dt, {down:true,speed:0,fallAge:u.fallAge,poseTime:time,
          residentRecovery:u.fallAge < .91 ? u.recovery : null});
        if (landing) {
          audio.bodyLand(landing);
          fx.floorDust(landing);
          const neck=u.avatar.volumes.find(volume=>volume.part==="head");
          wounds.settle(neck?.pos??landing,landing);
        }
        continue;
      }
      const distance = Math.hypot(eye.x - p.x, eye.z - p.z);
      u.cool = Math.max(0, u.cool - dt);
      u.stun = Math.max(0, u.stun - dt);
      u.pressureGrace = Math.max(0,u.pressureGrace-dt);
      u.recovery = advanceResidentRecovery(u.recovery,dt,recoverySpace(u));
      const recovering = !!u.recovery;
      u.sight -= dt;
      u.pathAge -= dt;
      u.noticeAge += dt;
      u.alert -= dt;
      if (u.sight <= 0) {
        view.set(p.x, p.y + 1.2, p.z);
        delta.subVectors(eye, view);
        const range = delta.length();
        u.visible = released(u) &&
          range < (u.sleeping ? 4.7 : 16.5) && withinSightArc(u.root.rotation.y, delta.x, delta.z, distance) && !wallHit(view, delta.normalize(), range - 0.12, true);
        if (u.visible) {
          if (u.sleeping) wake(u, playerGround);
          u.target.copy(playerGround);
          u.alert = 7;
        }
        u.sight = (u.sleeping ? .27 : .14) + .013 * (u.i % 7);
      }
      if (u.sleeping || u.delay > 0) {
        u.delay = Math.max(0, u.delay - dt);
        u.dormantAge += dt;
        if (u.dormantAge >= (distance < 6 ? .049 : .12)) {
          u.avatar.update(u.dormantAge, {speed:0,down:false,sleeping:true,yardLurker:true,poseTime:time,
            roomRest:houseRestPose(u.i,true,0),doorAmbush:u.spec.ambush==="door" ? fireDoorAmbush(0,0,p) : null});
          u.dormantAge = 0;
        }
        continue;
      }
      const priorStir = u.stir;
      u.stir += dt;
      const active = u.alert > 0;
      u.exposedAge = u.visible ? u.exposedAge + dt : 0;
      if (cue && priorStir < cue.stepAt && u.stir >= cue.stepAt && !u.stun)
        audio.houseRush?.(p, cue.side, u.spec.ambush);
      const rush = cue && u.stir < 1.8 ? rushPose(cue, u.stir, distance, u.visible) : null;
      const jamb = DOOR.x - DOOR.w / 2;
      const inDoorCover = (doorOpen || doorCracked) && u.spec.ambush === "door" && !u.spentDoorStrike &&
        p.x > jamb-.14 && p.x < jamb+.53 && Math.abs(p.z-DOOR.z) < .78;
      const atStairCorner = u.spec.ambush === "stair" && Math.abs(p.y-cue.corner.y) < .25 &&
        Math.hypot(p.x-cue.corner.x,p.z-cue.corner.z) < .47;
      const holdingPeek = advanceThresholdPeek(u.threshold, dt,
        active && (inDoorCover || atStairCorner) && !recovering && !u.stun && !u.lunge, u.visible);
      const atFireDoor = u.spec.ambush==="door" && !u.spentDoorStrike && (u.stir<2.08 || (inDoorCover && holdingPeek));
      const readyToLunge = !holdingPeek && (cue ? u.stir > .57 && u.exposedAge >= .20 : u.stir > .68);
      let preparing = active && readyToLunge && !u.lunge && !recovering && !u.stun && u.visible &&
        u.cool<.22 && distance < lungeReach(injuries) && Math.abs(playerGround.y-p.y) < .48;
      if (preparing) {
        view.set(p.x,p.y+.75,p.z);
        chestTarget.set(bodyEye.x,playerGround.y+.85,bodyEye.z);
        preparing = !between(view,chestTarget);
      }
      let turningToSwipe = false;
      if (preparing) {
        const facing = Math.atan2(bodyEye.x - p.x, bodyEye.z - p.z);
        u.root.rotation.y = turnIntoSwipe(u.root.rotation.y, facing, dt);
        turningToSwipe = u.root.rotation.y !== facing;
        if (!u.cool && u.speed < 1.38 && !turningToSwipe) {
          u.lunge=startResidentLunge(facing,injuries,atFireDoor);
          if (atFireDoor) {
            u.spentDoorStrike=true;
            u.lunge.strikeTarget=u.gazePoint.copy(bodyEye);
          }
          u.swipeMissed = false;
          u.swipeResolved = false;
          for (const hand of u.hands) hand.bone.getWorldPosition(hand.prior);
          audio.infected(p, "call");
        }
      }
      const attack = !!u.lunge;
      let wishX=0, wishZ=0, pathPace=0, pursuing=false;
      let doorwayBrake = 0;
      const canAdvance = !holdingPeek && (cue ? u.stir >= cue.stepAt : u.stir >= .72 && u.noticeAge >= .45);
      if (active && canAdvance && !recovering && !u.stun && !attack && !preparing && (!u.visible || distance > 1.08)) {
        if (cue && Math.hypot(p.x-cue.corner.x,p.z-cue.corner.z) < .17) u.roundedCorner = true;
        const goal = cue && !u.roundedCorner && u.stir < 1.9 ? cue.corner : u.target;
        if (u.pathAge <= 0 || (u.next && Math.hypot(u.next.x - p.x, u.next.z - p.z) < .17)) {
          u.next = houseNext(p, goal, doorOpen);
          u.pathAge = rush ? .095 : .27 + .025 * (u.i % 4);
        }
        const dx = u.next ? u.next.x - p.x : 0,
          dz = u.next ? u.next.z - p.z : 0,
          len = Math.hypot(dx, dz);
        if (len > 0.12) {
          const normalPace = (u.i % 2 ? 1.92 : 1.3) + (u.i % 3) * 0.11;
          const pace = rush
            ? T.MathUtils.lerp(normalPace * .58, cue.stride, rush.drive) + normalPace * .42 * T.MathUtils.smoothstep(u.stir,1.15,1.8) - .43*rush.brake
            : normalPace;
          const speed = pace * (1-.26*(injuries?.limp ?? 0)-.12*(injuries?.load ?? 0));
          doorwayBrake = advanceDoorwayBrake(u.doorwayBrake ?? 0,crowdLoad(u,units,dx/len,dz/len),dt);
          pathPace = reachPace(u.motion,dx/len,dz/len,len,doorwayPace(speed,doorwayBrake));
          wishX = dx/len*pathPace;
          wishZ = dz/len*pathPace;
          pursuing = true;
        }
      }
      const strideLoad = advanceStrideLoad(u.motion,dt,pursuing,u.i);
      let speed, attackPose;
      if (attack) {
        speed=lungeForward(u,advanceResidentLunge(u.lunge,dt),dt);
        attackPose=lungePose(u.lunge.phase,u.swipeMissed,u.attackPose.forward,u.attackPose);
        attackPose.arm=injuries?.arm ?? 0;
        u.wind=u.lunge.duration-u.lunge.elapsed;
      } else {
        const pace = u.motion.gatherPace;
        speed = carryResident(u,wishX*pace,wishZ*pace,dt,u.stun || recovering ? "hit" : pursuing ? "chase" : "plant");
      }
      if (pursuing && u.motion.gatherPace >= 1 && speed < .13 && pathPace > .46 && dt > 0) {
        const side = u.i % 2 ? 1 : -1;
        moveResident(u,-side*wishZ*dt*.34,side*wishX*dt*.34);
        speed = Math.hypot(p.x-oldX,p.z-oldZ)/dt;
        u.pathAge = 0;
      }
      if (pursuing) u.root.rotation.y = chaseHeading(u.root.rotation.y,p.x-oldX,p.z-oldZ,rush ? dt*1.5 : dt);
      u.speed = speed;
      if (holdingPeek) u.root.rotation.y = chaseHeading(u.root.rotation.y, u.target.x-p.x, u.target.z-p.z,dt*.38);
      const audible = distance < 11 && audio.playing && audio.enabled;
      const doorAmbush = (atFireDoor || u.lunge?.fireDoor) && !u.recovery && !u.stun
        ? fireDoorAmbush(holdingPeek ? .64 : u.stir,u.exposedAge,p,u.lunge) : null;
      if (doorAmbush) {
        const ajar = Math.abs(FIRE_DOOR_ANGLES.ajar / FIRE_DOOR_ANGLES.open);
        doorAmbush.ajarBrace = inDoorCover && !u.lunge
          ? Math.min(T.MathUtils.smoothstep(world.doorOpening, 0, ajar),
              1 - T.MathUtils.smoothstep(world.doorOpening, ajar, .9))
          : 0;
        if (u.visible) doorAmbush.target=eye;
        else {
          // Remember a sound at head height while the jacket remains in cover.
          duckGaze.copy(u.target).y += 1.42;
          doorAmbush.target=duckGaze;
          doorAmbush.lock=.42;
          doorAmbush.neck=.51;
        }
        if (holdingPeek) {
          const focus = T.MathUtils.smootherstep(u.threshold.age,.035,.20);
          doorAmbush.lock = Math.max(doorAmbush.lock,focus*.88);
          doorAmbush.neck = Math.max(doorAmbush.neck,focus*.97);
        }
        doorAmbush.strikeTarget=u.lunge?.strikeTarget;
      }
      u.doorwayBrake = doorwayBrake;
      u.shoulderPass = houseShoulder(u, units, time, active && !u.stun && !attack && speed > .32, clearNeighbor);
      const pose = u.pose;
      pose.gaitClip = advanceCrowdGait(u,speed,dt);
      pose.shoulderPass = u.shoulderPass;
      pose.yardLurker = u.stir < .72 && !rush;
      pose.houseRush = rush;
      pose.doorAmbush = doorAmbush;
      pose.roomRest = houseRestPose(u.i,false,u.stir);
      pose.residentRecovery = u.recovery;
      pose.stirAge = u.stir;
      pose.doorwayBrake = doorwayBrake;
      pose.turningToSwipe = turningToSwipe;
      pose.poseTime = time;
      pose.breathOrigin = 0;
      pose.speed = speed;
      pose.strideLoad = strideLoad;
      pose.thresholdPeek = atStairCorner && holdingPeek ? u.threshold.age : 0;
      pose.wounded = Math.max(injuries.limp,injuries.load,injuries.arm) > .12;
      pose.gaze = active ? lookAlong(u.root.rotation.y,u.target.x-p.x,u.target.z-p.z)*(doorAmbush?.neck ?? 1) : 0;
      pose.noiseAge = u.noticeAge;
      pose.noiseSide = doorAmbush ? 0 : u.noticeSide;
      pose.attacking = attack;
      pose.swipeMissed = attack && u.swipeMissed;
      pose.attackLength = u.lunge?.duration;
      pose.attackRemaining = u.wind;
      pose.residentLunge = attackPose;
      const landing = u.avatar.update(dt,pose,u.step,audible ? u.inhale : undefined);
      if (landing) {
        audio.bodyLand(landing);
        fx.floorDust(landing);
      }
      if (attack) {
        const result=resolveResidentLunge(u.lunge,landedLunge(u,bodyEye));
        if (result==="hit") {
          u.swipeResolved = true;
          pendingLunges.push({actor:u,attack:u.lunge,
            power:Math.round((15+(u.i%3)*2)*(1-.27*(injuries?.arm ?? 0))),
            bearing:strikeBearing(p,bodyEye,u.lunge.yaw),
          });
        } else if (result==="miss") {
          u.swipeResolved = u.swipeMissed = true;
          audio.swipeMiss(p,u.lunge.yaw);
        }
        if (u.lunge.phase>=1) {
          u.lunge=null;
          u.cool=.78+.22*(injuries?.limp ?? 0);
        }
      }
    }
    for (let i = shots.length - 1; i >= 0; i--) {
      const s = shots[i];
      const flight = Math.min(s.range, s.speed * dt);
      // Resolve against current geometry so a moving prop cannot leave a stale impact.
      // Look slightly past this segment to bound the filter's head-depth trace.
      const wall = wallHit(s.pos, s.direction, Math.min(s.range, flight + .23), false, s.distance ? 0 : .015);
      const remaining = wall?.distance ?? s.range;
      const step = Math.min(flight, remaining);
      const end = projectileEnd.copy(s.pos).addScaledVector(s.direction, step);
      let spent = false,
        closest = Infinity,
        victim = null,
        location = null,
        skinContact, gearContact, wearer;
      hitRay.set(s.pos, s.direction);
      for (const u of units) {
        if (u.hp <= 0) continue;
        const limit=Math.min(closest,step);
        const face = u.goggles?.trace(hitRay,limit,remaining);
        if (face?.gear && (!gearContact || face.distance < gearContact.distance)) {
          gearContact = face;
          wearer = u;
        }
        const surface=face?.precise ? face.skin : posedSurface(u.skin,hitRay,limit);
        if (surface && surface.distance<closest) {
          closest=surface.distance;
          victim=u;
          skinContact=surface;
          location=surface.point;
        }
      }
      if (gearContact && (!victim || gearContact.distance <= closest)) {
        wearer.goggles.contact(gearContact.gear, fx, audio);
        if (gearContact.gear.material === "glass") wearer.goggles.filterBroken(true);
        if (wearer !== victim) {
          victim = null;
          end.copy(s.pos).addScaledVector(s.direction, gearContact.distance);
        }
        spent = true;
      }
      world.ruin.trace(s.pos, victim ? location : end, audio);
      if (victim) {
        const volume=victim.regionAt(skinContact);
        const injury=woundResident(victim.injuries,volume);
        const {part,dead}=injury;
        if (dead) victim.hp=0;
        victim.shoulderPass = null;
        if (!dead && victim.sleeping) wake(victim, playerGround);
        victim.avatar.hit(s.direction, part, volume.bone, volume.side);
        const existingLoad = victim.recovery?.load ?? 0;
        victim.recovery = startResidentRecovery(victim.recovery,victim.motion,s.direction,part,
          volume.side,victim.root.rotation.y,victim.avatar.plantedSide);
        victim.delay = 0;
        const {recover,buckle} = interruptResidentBody(victim.motion,s.direction,part,dead);
        victim.stun = recover;
        victim.buckle = existingLoad > .46 ? 0 : buckle;
        interruptResidentLunge(victim,{part,dead,recovery:victim.recovery});
        if (!victim.visible) {
          victim.target.copy(s.groundOrigin);
          victim.pathAge = 0;
        }
        victim.alert = 4;
        victim.noticeAge = Infinity;
        wounds.emit(location,s.direction,surfaceNormal(skinContact),part,dead,skinContact,injury);
        victim.damageArt.strike(volume,injury,skinContact,location,s.direction);
        if (audio.houseImpact) audio.houseImpact(location,part,dead,false,injury);
        else audio.bodyImpact(location,dead,part);
        if (dead) audio.silenceResident(victim.root.position);
        else audio.infectedHurt(victim.root.position,victim.i);
        onHit(dead,victim.spec.name,injury);
        spent = true;
      }
      s.range -= step;
      if (!spent && wall && wall.distance <= flight) {
        world.physics?.hit(wall.object, wall.point, s.direction, s.speed > 400 ? 1.3 : 1);
        impact(wall);
        spent = true;
      }
      if (spent || s.range <= 0.001) {
        scene.remove(s.mesh);
        shots.splice(i, 1);
      } else {
        s.pos.copy(end);
        s.distance += step;
        s.mesh.position
          .copy(end)
          .addScaledVector(s.offset, Math.exp(-s.distance * 0.65));
      }
    }
    // Projectiles finishing on this tick can interrupt a contact already
    // sampled in the pose. A fatal head hit cannot pay out a queued grab.
    for(const {actor,attack,power,bearing} of pendingLunges)
      if (actor.hp>0 && actor.lunge===attack) onDamage(power,bearing);
    fx.update(dt);
    discharge.update(dt,eye);
    wounds.update(dt,eye);
    for (const u of units) u.damageArt.update(dt);
  }
  reset();
  return {
    units,
    reset,
    prepareImpactFrames,
    launch,
    hearInteraction,
    openDoor,
    closeDoor,
    crackDoor,
    muzzleSmoke: discharge.fire,
    tick,
    living: () => units.filter((u) => u.hp > 0),
  };
}
