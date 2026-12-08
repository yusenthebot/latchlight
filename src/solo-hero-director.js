import { MathUtils, Ray, Vector3 } from "three/webgpu";
import { houseSoundRoute } from "./acoustics-indoor.js";
import { houseActorGround } from "./solo-actor-ground.js";
import { DOOR, RADIO, RISE, houseNext } from "./solo-layout.js";
import { moveHero, recordHeroTrauma } from "./solo-hero-physics.js";

const { clamp, damp, smoothstep } = MathUtils;
const landing = new Vector3(2.82, RISE, -3.77);
const stairTop = new Vector3(4.07, RISE, -3.36);
const doorPeek = new Vector3(.87, 0, -2.11);
const doorStrike = new Vector3(1.26, 0, -1.97);
const cameraMark = new Vector3(1.53, 0, -2.16);
const cameraWatch = new Vector3(.23, 2.45, -4.44);
const receiver = new Vector3(RADIO.x + 1.05, RISE, RADIO.z - .65);
const patrol = [
  new Vector3(2.84, RISE, -4.10),
  new Vector3(.86, RISE, -4.23),
  new Vector3(1.37, RISE, -2.50),
  new Vector3(1.43, RISE, -.60),
  new Vector3(1.37, RISE, -2.50),
];
const angleDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

export function createSoloHeroDirector(units, world, interactions, wallHit, lamp, ragdolls, levelGI) {
  const player = new Vector3(), eye = new Vector3(), aim = new Vector3(), beam = new Vector3();
  const target = new Vector3(), heading = new Vector3(), previous = new Vector3();
  const impact = new Vector3(), attackRay = new Ray();
  const guard = { hp: 1, root: { position: player } };
  const collapses = [];
  let doorIntent, playerKnown, scareAge, stairEngaged, staffAtStairs;
  const custodian = units.find(actor => actor.spec.role === "hero_downstairs");
  const staff = units.find(actor => actor.spec.role === "hero_upstairs");

  function foley(actor, type, point, intensity, contactSurface, contactKind) {
    const floorY = houseActorGround.surfaceAt(point.x, point.z, actor.root.position.y);
    const surface = contactSurface ?? world.surfaceAt({ x: point.x, y: floorY, z: point.z }).surface;
    interactions.emitInteraction({
      type, surface, floorY, actorId: actor.id, intensity, contactKind,
      position: { x: point.x, y: Math.max(point.y, floorY + .065), z: point.z },
    });
  }

  function reset() {
    collapses.length = 0;
    ragdolls.reset();
    doorIntent = "closed";
    playerKnown = false;
    scareAge = -1;
    stairEngaged = false;
    staffAtStairs = false;
    for (const actor of units) {
      actor.reset();
      const downstairs = actor.spec.role === "hero_downstairs";
      Object.assign(actor, {
        behavior: downstairs ? "behind-door" : "patrol",
        downstairs, visible: false, glare: false, alert: 0, listen: 0, hold: 0, retreat: 0,
        recovery: 0, cool: 0, notice: 0, sense: 0, breath: downstairs ? .9 : 2.25,
        patrolIndex: 0, crossedDoor: false, lunge: null, calledToGallery: false, reachedGallery: false,
        motion: new Vector3(), goal: new Vector3(), remembered: new Vector3(), look: new Vector3(),
      });
    }
  }

  function hearInteraction(event, bus = interactions) {
    if (units.some(actor => event.actorId === actor.id)) return;
    for (const actor of units) {
      if (!actor.hp || actor.visible || actor.lunge) continue;
      actor.head.getWorldPosition(eye);
      const heard = bus.hear({ x: eye.x, y: eye.y, z: eye.z, floorY: actor.root.position.y }, event);
      if (!heard) continue;
      actor.look.copy(heard.arrival);
      if (heard.vertical) {
        if (!actor.downstairs && actor.behavior !== "listen" && actor.behavior !== "rail") {
          actor.listen = .86;
          actor.notice = 2.8;
        }
      } else if (!actor.listen) {
        actor.remembered.set(heard.arrival.x, event.floorY ?? actor.root.position.y, heard.arrival.z);
        actor.alert = Math.max(actor.alert, 4);
        actor.listen = .48;
      }
    }
  }

  function hear(source, radius = 20) {
    for (const actor of units) {
      if (!actor.hp || actor.visible || actor.lunge) continue;
      actor.head.getWorldPosition(eye);
      const floor = playerKnown ? player.y : houseActorGround.floorAt(source.x, source.z, source.y - 1.5);
      const route = houseSoundRoute({ x: eye.x, y: eye.y, z: eye.z, floorY: actor.root.position.y },
        { x: source.x, y: source.y, z: source.z, floorY: floor }, world.doorOpening ?? world.doorPassable);
      if (route.range > radius * Math.sqrt(route.gain)) continue;
      actor.look.copy(route.arrival);
      if (!actor.downstairs && route.vertical === "below") {
        actor.listen = .93;
        actor.notice = 3.2;
      } else {
        actor.remembered.set(source.x, floor, source.z);
        actor.alert = 5.8;
        actor.listen = .20;
      }
    }
  }

  function clear(from, to, glass = false) {
    aim.subVectors(to, from);
    const range = aim.length();
    return range < .09 || !wallHit(from, aim.multiplyScalar(1 / range), range - .05, glass);
  }

  function senseActor(actor, dt, viewer, bodyEye) {
    if ((actor.sense -= dt) > 0) return;
    actor.sense = .095;
    const p = actor.root.position;
    actor.head.getWorldPosition(eye);
    const distance = eye.distanceTo(viewer);
    const bearing = Math.atan2(viewer.x - p.x, viewer.z - p.z);
    const offAxis = Math.abs(angleDiff(actor.root.rotation.y, bearing));
    actor.visible = distance < (actor.alert ? 11 : 7.2) && offAxis < (actor.alert ? 1.7 : 1.35) &&
      (clear(eye, viewer, true) || clear(eye, bodyEye, true));
    actor.glare = Boolean(lamp?.intensity > 0 && lamp.userData.bodycamAir &&
      beam.subVectors(eye, lamp.position).length() < lamp.distance &&
      beam.normalize().dot(lamp.userData.bodycamAir.axis) > .963 && clear(lamp.position, eye, true));
    if (actor.visible || actor.glare) {
      if (!(actor.alert > 0)) actor.hold = actor.glare ? .48 : .30;
      actor.alert = 5.8;
      actor.remembered.copy(player);
      actor.look.copy(viewer);
      actor.notice = 0;
    }
  }

  function approach(actor, goal, pace, dt, options, direct = false, turnRate = 2.35) {
    const p = actor.root.position;
    const next = direct ? goal : houseNext(p, goal, world.doorPassable);
    heading.set(0, 0, 0);
    if (next) heading.set(next.x - p.x, 0, next.z - p.z);
    const distance = heading.length();
    if (distance > .025) {
      const yaw = Math.atan2(heading.x, heading.z);
      const error = angleDiff(actor.root.rotation.y, yaw);
      actor.root.rotation.y += clamp(error, -turnRate * dt, turnRate * dt);
      heading.multiplyScalar(Math.min(pace * Math.max(.14, Math.cos(error)), distance / dt) / distance);
    }
    actor.motion.x = damp(actor.motion.x, heading.x, 10, dt);
    actor.motion.z = damp(actor.motion.z, heading.z, 10, dt);
    previous.copy(p);
    moveHero(actor, actor.motion.x * dt, actor.motion.z * dt, world, options);
    actor.motion.subVectors(p, previous).setY(0).multiplyScalar(1 / dt);
    actor.speed = actor.motion.length();
  }

  function present(actor, dt, state, extras = {}) {
    actor.update(dt, {
      state, speed: actor.speed, look: actor.alert > 0 || actor.notice > 0 ? actor.look : undefined,
      onStep: (point, foot, weight) => {
        foley(actor, "footstep", point, weight);
        if (state === "hurt_walk" && foot === 1) foley(actor, "gear-rustle", point, .24);
      },
      ...extras,
    });
  }

  function stop(actor) {
    actor.motion.set(0, 0, 0);
    actor.speed = 0;
  }

  function startLunge(actor, point, bash) {
    const p = actor.root.position;
    actor.lunge = {
      age: 0, bash, resolved: false, missed: false,
      yaw: Math.atan2(point.x - p.x, point.z - p.z),
      hands: actor.hands.map(hand => hand.getWorldPosition(new Vector3())),
    };
    actor.behavior = bash ? "bash" : "reach";
  }

  function lunge(actor, dt, bodyEye, options) {
    const attack = actor.lunge;
    attack.age += dt;
    const p = actor.root.position;
    const duration = .92;
    const phase = attack.age / duration;
    actor.root.rotation.y += clamp(angleDiff(actor.root.rotation.y, attack.yaw), -3.2 * dt, 3.2 * dt);
    const drive = smoothstep(phase, .19, .33) * (1 - smoothstep(phase, .62, .83));
    previous.copy(p);
    moveHero(actor, Math.sin(attack.yaw) * drive * 1.62 * dt, Math.cos(attack.yaw) * drive * 1.62 * dt, world, options);
    actor.motion.subVectors(p, previous).setY(0).multiplyScalar(1 / dt);
    actor.speed = actor.motion.length();
    present(actor, dt, "lunge_reach", { barrier: wallHit, rate: actor.duration("lunge_reach") / duration });
    let damage;
    const sameFloor = Math.abs(player.y - p.y) < .42;
    const reachPhase = phase >= .32 && phase <= .71;
    if (!attack.resolved && reachPhase && attack.bash && world.physics?.door?.latched) {
      const contact = impact.set(clamp(p.x, DOOR.x - .46, DOOR.x + .46), 1.10, DOOR.z);
      if (Math.hypot(contact.x - p.x, contact.z - p.z) < .73) {
        world.physics.bashDoor(contact, heading.set(Math.sin(attack.yaw), .07, Math.cos(attack.yaw)), 1.12, actor.id);
        attack.resolved = true;
      }
    }
    target.copy(bodyEye).y = player.y + clamp(bodyEye.y - player.y - .31, .64, 1.41);
    for (const [index, hand] of actor.hands.entries()) {
      hand.getWorldPosition(impact);
      heading.subVectors(impact, attack.hands[index]);
      const length = heading.length();
      if (!attack.resolved && !attack.bash && sameFloor && reachPhase) {
        attackRay.set(attack.hands[index], heading.normalize());
        const fraction = clamp(heading.dot(aim.subVectors(target, attackRay.origin)), 0, length);
        attackRay.at(fraction, eye);
        if (eye.distanceToSquared(target) < .34 ** 2 && clear(impact, target)) {
          attack.resolved = true;
          damage = { actor, attack, power: 23, bearing: Math.atan2(p.x - player.x, p.z - player.z) };
        }
      }
      attack.hands[index].copy(impact);
    }
    if (phase >= .75 && !attack.resolved) {
      attack.missed = true;
      attack.resolved = true;
    }
    if (phase >= 1) {
      if (attack.missed) {
        actor.recovery = .72;
        actor.missRecovery = true;
        actor.motion.set(Math.sin(attack.yaw) * .65, 0, Math.cos(attack.yaw) * .65);
        foley(actor, "gear-rustle", p, .74);
      }
      actor.cool = attack.bash ? 2.6 : 1.2;
      actor.lunge = null;
    }
    return damage;
  }

  function hit(actor, contact, direction, rifle, beforeImpulse) {
    const injury = recordHeroTrauma(actor.trauma, contact, rifle);
    actor.lunge = null;
    actor.missRecovery = false;
    actor.injuryClip = injury.clip;
    actor.recovery = injury.part === "leg" ? .70 : .42;
    actor.cool = .92;
    actor.alert = 5.8;
    actor.remembered.copy(player);
    actor.look.copy(player).y += 1.4;
    actor.motion.multiplyScalar(.56).addScaledVector(direction, injury.dead ? 1.15 : .46).setY(0);
    beforeImpulse?.(injury);
    if (injury.dead) {
      actor.behavior = "collapse";
      if (injury.part === "head") actor.impulse(contact, direction, "hit_head", .50);
      actor.hp = 0;
      collapses.push({ actor, contact, direction, strength: rifle ? 29 : 21 });
      stop(actor);
    } else actor.impulse(contact, direction, injury.clip);
    return injury;
  }

  function tick(dt, viewer, floor, bodyEye, onLand) {
    if (!(dt > 0)) return [];
    player.copy(floor);
    playerKnown = true;
    if (scareAge >= 0) scareAge += dt;
    const damage = [];
    levelGI?.advance?.(dt);
    ragdolls.advance(dt, foley, (actor, point) => {
      if (actor.landed) return;
      actor.landed = true;
      actor.behavior = "down";
      point.y = houseActorGround.surfaceAt(point.x, point.z, point.y) + .05;
      if (!actor.ragdoll.impacted) foley(actor, "infected-stumble", point, .85);
      onLand?.(actor, point);
    });
    // The hit frame already projects entry, exit and airborne effects.
    // Allocate the captured pose's Rapier bodies on the next tick, after
    // the physics step so joint setup still happens on a separate tick.
    const collapse = collapses.shift();
    if (collapse) {
      collapse.actor.die(ragdolls, collapse.contact, collapse.direction, collapse.strength);
    }
    for (const actor of units) {
      const p = actor.root.position;
      const options = units.filter(peer => peer !== actor);
      options.push(guard);
      if (!actor.hp) {
        actor.illuminateCorpse(dt);
        continue;
      }
      if (actor === custodian && scareAge >= 0 && scareAge < 1.5 && doorIntent === "closed") {
        actor.behavior = "cctv-pass";
        if (scareAge < .36) {
          approach(actor, cameraMark, 2.36, dt, options, true, 7);
        } else if (scareAge < .97) {
          stop(actor);
          const bearing = Math.atan2(cameraWatch.x - p.x, cameraWatch.z - p.z);
          actor.root.rotation.y += clamp(angleDiff(actor.root.rotation.y, bearing), -11 * dt, 11 * dt);
        } else {
          const { x, y, z } = actor.spec;
          approach(actor, actor.goal.set(x, y, z), 1.7, dt, options, true);
        }
        if (scareAge >= .39 && scareAge < .93)
          present(actor, dt, "lunge_reach", { rate: actor.duration("lunge_reach") / .54 });
        else present(actor, dt, actor.speed > .12 ? "stalk_limp" : "idle_sway");
        continue;
      }
      for (const timer of ["alert", "listen", "hold", "retreat", "recovery", "cool", "notice", "breath"])
        actor[timer] = Math.max(0, actor[timer] - dt);
      senseActor(actor, dt, viewer, bodyEye);
      if (actor.breath === 0) {
        actor.breath = actor.alert ? 2.65 : 4.1;
        if (actor.head.getWorldPosition(eye).distanceToSquared(viewer) < 64) {
          foley(actor, "infected-breath", eye, actor.alert ? .69 : .53);
          if (actor.behavior === "behind-door") foley(actor, "gear-rustle", eye, .25);
        }
      }
      if (actor.lunge) {
        const strike = lunge(actor, dt, bodyEye, options);
        if (strike) damage.push(strike);
        continue;
      }
      if (actor.recovery > 0) {
        actor.behavior = "recover";
        actor.motion.multiplyScalar(Math.exp(-4.4 * dt));
        moveHero(actor, actor.motion.x * dt, actor.motion.z * dt, world, options);
        actor.speed = actor.motion.length();
        present(actor, dt, actor.missRecovery ? "stumble_reel" : actor.injuryClip,
          { rate: actor.missRecovery ? actor.duration("stumble_reel") / .72 : 1 });
        continue;
      }
      const distance = Math.hypot(p.x - player.x, p.z - player.z);
      const sameFloor = Math.abs(p.y - player.y) < .43;
      const inside = actor.downstairs && p.z < DOOR.z - .11;
      const playerOutside = player.z > DOOR.z && sameFloor && Math.abs(player.x - DOOR.x) < 1.30;
      const atDoor = inside && !actor.crossedDoor && p.z > DOOR.z - 1.25;
      const shut = world.physics?.door?.latched ?? doorIntent === "closed";
      let goal = null;
      let pace = .84;
      if (actor.calledToGallery) {
        actor.behavior = "carrier-pursuit";
        actor.reachedGallery ||= p.y >= RISE - .02 && p.x < -2.05;
        actor.look.copy(viewer);
        if ((actor.visible || actor.glare) && sameFloor && distance < 1.34 && !actor.cool) {
          startLunge(actor, player, false);
        } else if (!sameFloor || distance >= .87 || !actor.visible) {
          goal = actor.reachedGallery ? player : receiver;
          pace = actor.downstairs ? 2.22 : 1.78;
        }
        if (actor.downstairs && p.y < .2 && p.z > DOOR.z && goal && !world.doorPassable)
          world.forceFireDoor(actor.id);
      } else if (inside && !actor.crossedDoor && doorIntent === "open" && (world.doorOpening ?? 1) < .85) {
        actor.behavior = "clear-door";
        const beyondSweep = DOOR.z - DOOR.w - .34;
        if (p.z > beyondSweep && p.x > DOOR.x - DOOR.w / 2 - .22)
          goal = actor.goal.set(p.x, p.y, beyondSweep);
        pace = .88;
      } else if (atDoor && !world.doorPassable && (doorIntent !== "closed" || actor.alert > 0)) {
        actor.behavior = "peek";
        goal = doorIntent === "closed" ? doorStrike : doorPeek;
        pace = .57;
        if (shut && playerOutside && actor.alert > 0 && !actor.cool && p.distanceTo(doorStrike) < .25) {
          startLunge(actor, impact.set(DOOR.x, 0, DOOR.z + .15), true);
        }
      } else if (atDoor && !world.doorPassable) {
        actor.behavior = "behind-door";
        goal = p.distanceTo(actor.goal.set(actor.spec.x, actor.spec.y, actor.spec.z)) > .10 ? actor.goal : null;
        pace = .43;
      } else if (actor === staff && stairEngaged && player.y >= .42) {
        actor.behavior = "stair-stalk";
        staffAtStairs ||= p.distanceTo(stairTop) < .43;
        actor.look.copy(viewer);
        if ((actor.visible || actor.glare) && sameFloor && distance < 1.28 && !actor.cool) {
          startLunge(actor, player, false);
        } else if (!sameFloor || distance >= .88 || !actor.visible) {
          goal = staffAtStairs ? player : stairTop;
          pace = 1.02;
        }
      } else if (!actor.downstairs && actor.notice > 0 && !actor.visible) {
        actor.behavior = actor.listen || p.distanceTo(landing) < .21 ? "listen" : "rail";
        if (actor.behavior === "rail") goal = landing;
        pace = .74;
      } else if (actor.listen || actor.hold) {
        actor.behavior = "listen";
      } else if ((actor.visible || actor.glare) && sameFloor && distance < 1.28 && !actor.cool) {
        startLunge(actor, player, false);
      } else if (actor.alert > 0) {
        actor.behavior = "stalk";
        goal = actor.remembered;
        pace = actor.visible ? 1.19 : .91;
        if ((actor.visible || actor.glare) && sameFloor && distance < .88) goal = null;
        if (goal && !actor.visible && p.distanceTo(goal) < .21) {
          actor.alert = 0;
          actor.retreat = 1.7;
        }
      } else if (!actor.downstairs) {
        actor.behavior = actor.retreat > 0 ? "retreat" : "patrol";
        goal = patrol[actor.patrolIndex];
        if (p.distanceTo(goal) < .24) {
          actor.patrolIndex = (actor.patrolIndex + 1) % patrol.length;
          actor.hold = .45;
          goal = null;
        }
        pace = .72;
      } else {
        actor.behavior = "listen";
      }
      if (actor.lunge) {
        lunge(actor, dt, bodyEye, options);
        continue;
      }
      if (goal) {
        const injured = actor.trauma.leg >= .32 || actor.trauma.torso >= .48;
        approach(actor, goal, pace * (injured ? .72 : 1), dt, options,
          actor.behavior === "peek" || actor.behavior === "clear-door");
      } else stop(actor);
      if (actor.downstairs && p.z > DOOR.z + .33) actor.crossedDoor = true;
      const wounded = actor.trauma.leg >= .32 || actor.trauma.torso >= .48;
      const idle = atDoor || actor.visible || actor.behavior === "behind-door" ? "idle_sway" : "look_around";
      const clip = actor.speed > .12 ? wounded ? "hurt_walk" : "stalk_limp" : idle;
      present(actor, dt, clip, atDoor ? { barrier: wallHit } : undefined);
    }
    return damage;
  }

  reset();
  return {
    reset, tick, hear, hearInteraction, hit,
    prepareScare() {
      if (custodian.hp && doorIntent === "closed") scareAge = 0;
    },
    scare() {
      if (!custodian.hp || scareAge < 0 || doorIntent !== "closed") return;
      world.playCrtScare(custodian.id);
    },
    stairEncounter() { stairEngaged = true; },
    pursue(actors) {
      for (const actor of actors) {
        actor.calledToGallery = true;
        actor.alert = 5.8;
        actor.listen = actor.hold = actor.notice = 0;
      }
    },
    openDoor(point) {
      doorIntent = "open";
      const actor = custodian;
      actor.alert = Math.max(actor.alert, 3.4);
      actor.hold = .32;
      actor.remembered.copy(point);
      actor.look.copy(point).y += 1.4;
    },
    crackDoor() { doorIntent = "ajar"; },
    closeDoor() { doorIntent = "closed"; },
  };
}
