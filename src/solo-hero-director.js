import { MathUtils, Ray, Vector3 } from "three/webgpu";
import { houseSoundRoute } from "./acoustics-indoor.js";
import { houseActorGround } from "./solo-actor-ground.js";
import { DOOR, RISE, STAIRS, houseNext } from "./solo-layout.js";
import { moveHero, recordHeroTrauma } from "./solo-hero-physics.js";

const { clamp, damp, smoothstep } = MathUtils;
const landing = new Vector3(2.82, RISE, -3.77);
const doorPeek = new Vector3(.87, 0, -2.11);
const doorStrike = new Vector3(1.26, 0, -1.97);
const patrol = [
  new Vector3(2.84, RISE, -4.10),
  new Vector3(.86, RISE, -4.23),
  new Vector3(1.37, RISE, -2.50),
  new Vector3(1.43, RISE, -.60),
  new Vector3(1.37, RISE, -2.50),
];
const angleDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

export function createSoloHeroDirector(units, world, interactions, wallHit, lamp) {
  const player = new Vector3(), eye = new Vector3(), aim = new Vector3(), beam = new Vector3();
  const target = new Vector3(), heading = new Vector3(), previous = new Vector3();
  const impact = new Vector3(), attackRay = new Ray();
  const guard = { hp: 1, root: { position: player } };
  let doorIntent, playerKnown;

  function foley(actor, type, point, intensity) {
    const floorY = houseActorGround.surfaceAt(point.x, point.z, actor.root.position.y);
    const surface = world.surfaceAt({ x: point.x, y: floorY, z: point.z }).surface;
    interactions.emitInteraction({
      type, surface, floorY, actorId: actor.id, intensity,
      position: { x: point.x, y: Math.max(point.y, floorY + .065), z: point.z },
    });
  }

  function reset() {
    doorIntent = "closed";
    playerKnown = false;
    for (const actor of units) {
      actor.reset();
      const downstairs = actor.spec.role === "hero_downstairs";
      Object.assign(actor, {
        behavior: downstairs ? "behind-door" : "patrol",
        downstairs, visible: false, glare: false, alert: 0, listen: 0, hold: 0, retreat: 0,
        recovery: 0, cool: 0, notice: 0, sense: 0, breath: downstairs ? .9 : 2.25,
        patrolIndex: 0, crossedDoor: false, lunge: null, fallAge: 0,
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

  function approach(actor, goal, pace, dt, options, direct = false) {
    const p = actor.root.position;
    const next = direct ? goal : houseNext(p, goal, world.doorPassable);
    heading.set(0, 0, 0);
    if (next) heading.set(next.x - p.x, 0, next.z - p.z);
    const distance = heading.length();
    if (distance > .025) {
      const yaw = Math.atan2(heading.x, heading.z);
      const error = angleDiff(actor.root.rotation.y, yaw);
      actor.root.rotation.y += clamp(error, -2.35 * dt, 2.35 * dt);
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
    if (injury.dead) {
      actor.hp = 0;
      actor.behavior = "collapse";
      // Death footage rolls back from its forward axis. Align that axis into the impact.
      actor.fallYaw = Math.atan2(-actor.motion.x, -actor.motion.z);
      const p = actor.root.position;
      if (p.x >= STAIRS.minX && p.x <= STAIRS.maxX && p.z >= STAIRS.far && p.z <= STAIRS.near) {
        // On the flight, let the body fall along the treads. A sideways fall
        // would bridge the entire stair and force the limbs into the walls.
        actor.fallYaw = actor.motion.z > 0 ? Math.PI : 0;
        actor.motion.x *= .18;
      }
      actor.fallDuration = clamp(actor.duration("collapse_death"), .85, 1.50);
    }
    beforeImpulse?.(injury);
    actor.impulse(contact, direction, injury.clip);
    return injury;
  }

  function tick(dt, viewer, floor, bodyEye, onLand) {
    if (!(dt > 0)) return [];
    player.copy(floor);
    playerKnown = true;
    const damage = [];
    for (const actor of units) {
      const p = actor.root.position;
      const options = units.filter(peer => peer !== actor);
      options.push(guard);
      if (!actor.hp) {
        if (actor.landed) continue;
        actor.fallAge += dt;
        actor.motion.multiplyScalar(Math.exp(-3.8 * dt));
        moveHero(actor, actor.motion.x * dt, actor.motion.z * dt, world, options);
        actor.root.rotation.y += clamp(angleDiff(actor.root.rotation.y, actor.fallYaw), -dt * 2, dt * 2);
        const phase = actor.fallAge / actor.fallDuration;
        present(actor, dt, "collapse_death", {
          rate: actor.duration("collapse_death") / actor.fallDuration,
          fallWorld: world, fallBlend: smoothstep(phase, .45, .96),
        });
        if (phase >= 1) {
          actor.settleFall(world);
          actor.landed = true;
          actor.behavior = "down";
          stop(actor);
          const settling = actor.volumes.find(volume => volume.region === "Abdomen").a;
          impact.copy(settling).y = houseActorGround.surfaceAt(settling.x, settling.z, p.y) + .05;
          foley(actor, "infected-stumble", impact, 1);
          foley(actor, "gear-rustle", impact, .63);
          onLand?.(actor, impact);
        }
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
      if (inside && !actor.crossedDoor && doorIntent === "open" && (world.doorOpening ?? 1) < .85) {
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
        if (!actor.visible && p.distanceTo(goal) < .21) {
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
    openDoor(point) {
      doorIntent = "open";
      const actor = units[0];
      actor.alert = Math.max(actor.alert, 3.4);
      actor.hold = .32;
      actor.remembered.copy(point);
      actor.look.copy(point).y += 1.4;
    },
    crackDoor() { doorIntent = "ajar"; },
    closeDoor() { doorIntent = "closed"; },
  };
}
