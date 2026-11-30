import test from "node:test";
import assert from "node:assert/strict";
import { Quaternion, Vector3 } from "three";
import { makeInfected } from "../src/infected.js";
import { infectedState } from "../src/infected-state.js";
import { floorAt } from "../src/route.js";
import { Campaign } from "../tools/campaign.mjs";
import { infectionRigs } from "../tools/infected-rigs.mjs";

const tick = 1 / 30;
const point = bone => bone.getWorldPosition(new Vector3());
const rotation = bone => bone.getWorldQuaternion(new Quaternion());
const ankle = (actor, side) => actor.volumes.find(v => v.side === side && v.end?.name.endsWith("Foot")).end;
const head = actor => actor.volumes.find(v => v.part === "head").bone;
const flatDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const opposite = side => side === "left" ? "right" : "left";

function relativeYaw(active, idle) {
  const delta = rotation(active).multiply(rotation(idle).invert());
  const yaw = 2 * Math.atan2(delta.y, delta.w);
  return Math.atan2(Math.sin(yaw), Math.cos(yaw));
}

function closeEncounter(kind, direction) {
  const game = new Campaign(), victim = game.add(), partner = game.add();
  const enemy = game.enemies.find(e => e.kind === kind && !e.sleeping);
  game.enemies = [enemy];
  Object.assign(enemy, {x:0, z:-5, yaw:0, alert:true, speed:0, cool:0});
  Object.assign(victim, {x:direction * .60, z:-5.86});
  Object.assign(partner, {x:0, z:4.70});
  return { game, victim, partner, enemy };
}

function pose(actor, wire, time, corner, dt, hydrate = false) {
  actor.root.position.set(wire.x, floorAt(wire.x, wire.z), wire.z);
  actor.root.rotation.y = wire.yaw;
  actor.update(dt, { ...infectedState(wire, time), poseTime:time, poseAge:0,
    clipTime:wire.clipTime, corner, hydrate });
}

for (const [kind, asset] of infectionRigs.entries()) {
  for (const direction of [-1, 1]) {
    test("close pivot reconstructs both loaded shoes and the turn toward the target, rig " + kind + " direction " + direction, () => {
      const { game, enemy } = closeEncounter(kind, direction);
      const actor = makeInfected(asset, enemy.id), neutral = makeInfected(asset, enemy.id);
      const plants = new Map(), turns = [];
      let previousHead;
      for (let i = 0; i < 24; i++) {
        game.tick(tick);
        const wire = JSON.parse(JSON.stringify(game.snapshot().campaign.enemies[0]));
        const cue = wire.corner ?? null;
        pose(actor, wire, game.now, cue, tick, i === 0);
        pose(neutral, wire, game.now, null, tick, i === 0);
        const nowHead = rotation(head(actor));
        if (previousHead && !wire.attack)
          assert(nowHead.angleTo(previousHead) < 21 * Math.PI / 180,
            "head advanced over 21 degrees in one 30 Hz turn frame");
        previousHead = nowHead;
        if (!cue || cue.releaseAt !== undefined || wire.attack > 0) continue;
        turns.push({time:game.now, head:direction * relativeYaw(head(actor), head(neutral)),
          chest:direction * relativeYaw(head(actor).parent, head(neutral).parent)});
        assert.equal(cue.pivot, true);
        assert.equal(Math.sign(cue.bend), direction);
        assert.deepEqual(cue, enemy.corner);
        const support = point(ankle(actor, cue.side));
        const free = opposite(cue.side);
        if (!plants.has(cue.at)) {
          assert.equal(game.now, cue.at);
          plants.set(cue.at, { start:support, freeStart:point(ankle(actor, free)), side:cue.side,
            anchor:structuredClone(cue), frames:0 });
        }
        const plant = plants.get(cue.at);
        const age = game.now - cue.at;
        if (age > .100001) continue;
        plant.frames++;
        assert.deepEqual(cue, plant.anchor, "host changed the support anchor during contact");
        assert(flatDistance(support, cue) <= .030 && flatDistance(support, plant.start) <= .030);
        if (age < .09999) continue;
        const raised = point(ankle(actor, free));
        assert(raised.y - plant.freeStart.y > .045, "the unweighted shoe stayed on the floor");
        assert(raised.y - point(ankle(neutral, free)).y > .045);
        // Rebuild an actor from this single serialized snapshot, with no earlier turn history.
        const joined = makeInfected(asset, enemy.id);
        pose(joined, wire, game.now, cue, 0, true);
        assert(point(ankle(joined, cue.side)).distanceTo(support) < .01);
        assert(point(ankle(joined, free)).distanceTo(raised) < .015);
        assert(rotation(ankle(joined, cue.side)).angleTo(rotation(ankle(actor, cue.side))) < .025);
        assert(rotation(head(joined)).angleTo(rotation(head(actor))) < .03);
      }
      const held = [...plants.values()].filter(p => p.frames === 4);
      assert(held.length >= 2, "turn must contain two 100 ms world-space contacts");
      assert.notEqual(held[0].side, held[1].side);
      const first = held[0].anchor, second = held[1].anchor;
      assert.equal(first.turnAt, first.at);
      assert.equal(second.turnAt, first.turnAt);
      const early = turns.find(s => Math.abs(s.time - first.turnAt - 2*tick) < 1e-5);
      const later = turns.find(s => Math.abs(s.time - first.turnAt - 4*tick) < 1e-5);
      assert(early && later);
      assert(early.head > .12 && Math.abs(early.chest) < .025,
        "the eyes should acquire the flank while the chest is still forward at 67 ms");
      assert(later.chest > .075 && later.chest > early.chest + .06,
        "the chest should follow into the turn by 133 ms");
      const recovery = turns.filter(s => s.time >= second.at);
      assert(recovery.length >= 5 && recovery[0].head > .3);
      for (let i = 1; i < recovery.length; i++)
        assert(recovery[i].head <= recovery[i-1].head + .015, "the second shoe restarted the head turn");
      assert(recovery.at(-1).head < .06, "head should settle toward the root heading");
    });

    test("turning delays commitment until facing and preserves the attack contact tick, rig " + kind + " direction " + direction, () => {
      const { game, victim, enemy } = closeEncounter(kind, direction);
      const hp = victim.hp;
      const aim = Math.atan2(victim.x - enemy.x, victim.z - enemy.z);
      const expectedCommit = Math.ceil(Math.abs(aim) / (4.8 * tick));
      const expectedHit = expectedCommit + Math.ceil((.64 - .28) / tick);
      let hitCount = 0, lastPlant;
      for (let i = 1; i <= expectedCommit + Math.ceil(.64 / tick); i++) {
        game.tick(tick);
        const frame = game.snapshot();
        const wire = frame.campaign.enemies[0];
        if (i < expectedCommit) {
          assert.equal(wire.attack, 0);
          if (wire.corner) lastPlant = wire.corner.at;
        } else {
          assert(Math.abs(wire.yaw - aim) < 1e-6);
          if (i === expectedCommit) assert(Math.abs(wire.attack - .64) < 1e-6);
          if (wire.corner) assert.equal(wire.corner.at, lastPlant, "attack created a new turning step");
          if (i >= expectedHit) assert(!wire.corner, "old pivot remained at claw contact");
        }
        const contacts = frame.events.filter(event => event.kind === "swipe-hit" || event.kind === "swipe-miss");
        assert.equal(contacts.length, i === expectedHit ? 1 : 0);
        if (contacts.length) {
          assert.equal(contacts[0].kind, "swipe-hit");
          assert.equal(contacts[0].target, victim.id);
          assert.equal(contacts[0].infectedId, enemy.id);
          hitCount++;
        }
        assert.equal(victim.hp, i < expectedHit ? hp : hp - (kind ? 11 : 16));
      }
      assert.equal(hitCount, 1);
    });
  }
}

test("losing the nearer survivor releases the old boot and replants toward the other survivor", () => {
  for (const kind of [0, 1]) for (const direction of [-1, 1]) {
    const { game, victim, partner, enemy } = closeEncounter(kind, direction);
    Object.assign(partner, { x:-direction * 1.15, z:-4.80 });
    for (let i = 0; i < 3; i++) game.tick(tick);
    assert.equal(enemy.pursuedId, victim.id);
    const before = structuredClone(game.snapshot().campaign.enemies[0].corner);
    assert(before.pivot && Math.sign(before.bend) === direction && before.releaseAt === undefined);
    // Both survivors stay in place; a downed target leaves the ordinary pursuit selection.
    Object.assign(victim, { hp:0, downAt:game.now, respawnAt:Infinity });
    const start = game.now + tick;
    for (let frame = 0; frame <= Math.ceil(.11 / tick); frame++) {
      const priorYaw = enemy.yaw;
      game.tick(tick);
      const wire = game.snapshot().campaign.enemies[0];
      assert.equal(enemy.pursuedId, partner.id);
      assert.equal(Math.sign(wire.yaw - priorYaw), -direction);
      assert.equal(wire.attack, 0);
      if (game.now < start + .11) {
        assert.deepEqual(wire.corner, { ...before, releaseAt:start });
      } else {
        assert(wire.corner?.pivot && wire.corner.at > before.at);
        assert.equal(wire.corner.turnAt, wire.corner.at, "a change of target starts its own turn");
        assert.equal(wire.corner.side, opposite(before.side));
        assert.equal(Math.sign(wire.corner.bend), -direction);
        assert.equal(wire.corner.releaseAt, undefined);
      }
    }
  }
});
