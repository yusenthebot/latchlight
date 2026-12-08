import { Ray, Raycaster, Vector3 } from "three/webgpu";
import { createImpactMarks } from "./impact-marks.js";
import { createParticles } from "./particles.js";
import { loadDischarge } from "./quarters-discharge.js";
import { loadSoloHeroes } from "./solo-heroes.js";
import { createSoloHeroDirector } from "./solo-hero-director.js";
import { houseFloor } from "./solo-layout.js";
import { createCharacterRoomProbe } from "./character-shaders.js";
import { createRagdollWorld, initializeRagdollPhysics } from "./ragdoll-rapier.js";
import { createSoloWoundFx } from "./solo-wound-fx.js";

export async function createEncounter(scene, world, audio, maps, interactions) {
  const [levelGI, discharge] = await Promise.all([
    createCharacterRoomProbe(world), loadDischarge(scene, world), initializeRagdollPhysics(),
  ]);
  const units = await loadSoloHeroes(scene, { levelGI });
  const ragdolls = createRagdollWorld(world, { deferJoints: true });
  const fx = createParticles(scene, maps);
  const wounds = createSoloWoundFx(scene, world);
  units.forEach(actor => wounds.prepare(actor));
  const marks = createImpactMarks(scene, world.ruin.plaster);
  const shots = [];
  const line = new Raycaster();
  line.firstHitOnly = true;
  const contacts = [];
  const ray = new Ray();
  const end = new Vector3(), player = new Vector3();
  let playerDamage = 0;

  function wallHit(origin, direction, range, sightOnly = false, near = .015) {
    if (range < near) return null;
    line.set(origin, direction);
    line.near = near;
    line.far = range;
    contacts.length = 0;
    line.intersectObjects(world.nearbyWalls?.(line) ?? world.solidSurfaces(line), false, contacts);
    return sightOnly ? contacts.find(hit => hit.object.userData.surface !== "glass") : contacts[0];
  }

  const lamp = scene.getObjectByName("Bodycam shoulder LED");
  const director = createSoloHeroDirector(units, world, interactions, wallHit, lamp, ragdolls, levelGI);

  function reset() {
    audio.clearVoices();
    shots.length = 0;
    playerDamage = 0;
    marks.reset();
    fx.reset();
    discharge.reset();
    wounds.reset();
    director.reset();
  }

  function launch(origin, direction, speed = 94, emission) {
    director.hear(origin, 20);
    shots.push({ pos: origin.clone(), direction: emission?.bore ?? direction.clone().normalize(),
      speed, range: 58, started: false, emission });
  }

  function resolveShot(shot, gun, muzzleContact) {
    if (!muzzleContact?.face) {
      launch(shot.muzzle, shot.bore, gun.speed, shot);
      return;
    }
    const { object, point } = muzzleContact;
    director.hear(shot.muzzle, 20);
    world.ruin.trace(point.clone().addScaledVector(shot.bore, -.025),
      point.clone().addScaledVector(shot.bore, .005), audio);
    world.physics?.hit(object, point, shot.bore, gun.speed >= 90 ? 1.3 : 1);
    impact(muzzleContact);
  }

  function impact(hit) {
    if (!hit?.face) return;
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    const kind = hit.object.userData.surface || (hit.object.material?.metalness > .3 ? "metal" : "stone");
    const wear = marks.add(hit.point, normal, kind);
    fx.impact(hit.point, normal, kind, wear);
    if (kind === "stone" || kind === "wood")
      world.ruin.debris(hit.point, normal, kind === "wood" ? "wood" : "plaster", wear);
    audio.surface(kind, hit.point);
  }

  function prepareImpactFrames(eye) {
    const incoming = new Vector3(0, 0, -1);
    const sample = eye.clone().addScaledVector(incoming, 1.65);
    wounds.emit(sample, incoming, null, "head", false);
    wounds.emit(sample.clone().addScalar(.25), incoming, null, "torso", false);
    wounds.settle(sample.clone().setY(.04));
    const hit = wallHit(eye, incoming, 16);
    if (hit?.face) {
      const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      fx.impact(hit.point, n, "stone", marks.add(hit.point, n, "stone"));
      world.ruin.debris(hit.point, n, "plaster", 1);
    }
    fx.update(0);
    discharge.update(.016, eye);
    wounds.update(.016, eye);
  }

  function advanceShot(shot, dt, onHit) {
    const flight = Math.min(shot.range, shot.speed * dt);
    const wall = wallHit(shot.pos, shot.direction, flight, false, shot.started ? 0 : .015);
    const step = wall?.distance ?? flight;
    ray.set(shot.pos, shot.direction);
    let target = null, contact = null;
    for (const actor of units) {
      if (!actor.hp) continue;
      const hit = actor.trace(ray, (contact?.distance ?? step) - .00001);
      if (!hit) continue;
      target = actor;
      contact = hit;
    }
    ray.at(step, end);
    world.ruin.trace(shot.pos, contact?.point ?? end, audio);
    if (target) {
      const rifle = shot.speed >= 90;
      const exit = contact.exitPoint;
      const clearExit = exit && !wallHit(contact.point, shot.direction, exit.distanceTo(contact.point) - .003, false, .002);
      const inverse = target.root.matrixWorld.clone().invert();
      const localPoint = contact.point.clone().applyMatrix4(inverse);
      const localNormal = contact.normal.clone().transformDirection(inverse);
      const injury = director.hit(target, contact, shot.direction, rifle, event => {
        Object.assign(event, { exitPoint: clearExit ? exit : null, shot: shot.emission });
        wounds.emit(contact.point, shot.direction, contact.normal, event.part, event.dead, null,
          { ...event, actor: target, bone: contact.capsule.impulseBone ?? contact.capsule.bone,
            exitNormal: contact.exitNormal, exitClearanceChecked: clearExit, localPoint, localNormal });
      });
      if (audio.houseImpact) audio.houseImpact(contact.point, injury.part, injury.dead, false, injury);
      else audio.bodyImpact(contact.point, injury.dead, injury.part);
      if (injury.dead) audio.silenceResident(target.root.position);
      else audio.infectedHurt(target.root.position, units.indexOf(target));
      onHit?.(injury.dead, target.spec.name, injury);
      return false;
    }
    if (wall) {
      world.physics?.hit(wall.object, wall.point, shot.direction, shot.speed >= 90 ? 1.3 : 1);
      impact(wall);
      return false;
    }
    shot.range -= step;
    shot.pos.copy(end);
    shot.started = true;
    return shot.range > .001;
  }

  function tick(dt, _time, eye, _yaw, onHit, onDamage, ground, bodyEye = eye) {
    player.set(ground?.x ?? eye.x, ground?.y ?? houseFloor(eye.x, eye.z, eye.y - 1.4), ground?.z ?? eye.z);
    const pending = director.tick(dt, eye, player, bodyEye, (actor, contact) => {
      fx.floorDust(contact);
      wounds.settle(actor.head.getWorldPosition(new Vector3()), contact);
    });
    let retained = 0;
    for (const shot of shots) {
      if (advanceShot(shot, dt, onHit)) shots[retained++] = shot;
    }
    shots.length = retained;
    for (const { actor, attack, power, bearing } of pending) {
      if (!actor.hp || actor.lunge !== attack) continue;
      playerDamage += power;
      onDamage?.(power, bearing);
    }
    fx.update(dt);
    discharge.update(dt, eye);
    wounds.update(dt, eye);
  }

  function living() { return units.filter(actor => actor.hp > 0); }
  function contactTarget(origin = player, direction, range = .95) {
    if (direction) {
      const wall = wallHit(origin, direction, range);
      ray.set(origin, direction);
      let nearest = wall?.distance ?? range, target = null;
      for (const actor of living()) {
        const hit = actor.trace(ray, nearest - .00001);
        if (!hit) continue;
        nearest = hit.distance;
        target = { actor, ...hit };
      }
      return target;
    }
    let nearest = range * range, target = null;
    for (const actor of living()) {
      const distance = actor.root.position.distanceToSquared(origin);
      if (distance >= nearest) continue;
      nearest = distance;
      target = actor;
    }
    return target;
  }

  reset();
  return {
    units, reset, launch, fire: launch, resolveShot, tick, living, activeActors: living, contactTarget,
    aliveCount: () => living().length,
    get playerDamage() { return playerDamage; },
    debugState: () => units.map(actor => ({
      id: actor.id, role: actor.spec.role, fallback: actor.fallback, hp: actor.hp,
      calledToGallery: actor.calledToGallery, reachedGallery: actor.reachedGallery,
      state: actor.behavior, clip: actor.clip, phase: actor.phase, speed: actor.speed,
      position: actor.root.position.toArray(), landed: actor.landed, trauma: { ...actor.trauma },
      ragdoll: actor.ragdoll && {
        bodies: actor.ragdoll.parts.size, settled: actor.ragdoll.settled,
        contacts: [...actor.ragdoll.contacts], maxPenetration: actor.ragdoll.maxPenetration,
      },
    })),
    hear: director.hear, hearInteraction: director.hearInteraction,
    openDoor: director.openDoor, crackDoor: director.crackDoor, closeDoor: director.closeDoor,
    prepareScare: director.prepareScare, scare: director.scare,
    stairEncounter: director.stairEncounter, pursue: director.pursue,
    muzzleSmoke: discharge.fire, prepareImpactFrames,
  };
}
