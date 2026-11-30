import assert from "node:assert/strict";
import test from "node:test";
import { LIFT, aboardLift } from "../src/annex.js";
import { DOCK, SWITCH } from "../src/chapter.js";
import { ROVER_RADIUS, ROVER_ROUTE, blocksRoverGuide, roverGuideFrame, newRoverGuide, stepRoverGuide } from "../src/rover-guide.js";
import { blocksPumpFixture } from "../src/pump-relief.js";
import { placeResponseFixtures } from "../src/response-fixtures.js";
import { canStep, floorAt } from "../src/route.js";
import { Campaign } from "../tools/campaign.mjs";

const dt = 1 / 30;
const crewAt = (...places) => places.map(p => ({ ...p, hp: 100 }));
const idleCrew = () => crewAt(LIFT, LIFT);
const fixtures = placeResponseFixtures();

test("折线路径每 3 cm 都有可旋转底盘净空，终点给两人留出登梯通道", () => {
  // canStep already inflates a body by .22 m. Sample another 0.08 m of clearance.
  const ring = ROVER_RADIUS + 0.08 - 0.22;
  for (let i = 1; i < ROVER_ROUTE.length; i++) {
    const a = ROVER_ROUTE[i - 1], b = ROVER_ROUTE[i];
    const count = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.03);
    for (let j = 0; j <= count; j++) {
      const x = a.x + (b.x - a.x) * j / count, z = a.z + (b.z - a.z) * j / count;
      assert.equal(floorAt(x, z), 0);
      assert(!blocksPumpFixture(x, z, ROVER_RADIUS + 0.08));
      assert(!fixtures.blocks(x, z, ROVER_RADIUS + 0.08));
      for (let k = 0; k < 32; k++) {
        const theta = k * Math.PI / 16, px = x + ring * Math.sin(theta), pz = z + ring * Math.cos(theta);
        assert(canStep({x,z}, px, pz), `底盘碰撞 ${px},${pz}`);
        assert.equal(floorAt(px, pz), 0);
      }
    }
  }
  const parked = ROVER_ROUTE.at(-1);
  assert(!aboardLift({ ...parked, hp: 100 }));
  assert(blocksRoverGuide(parked, parked.x + .50, parked.z));
  assert(!blocksRoverGuide(parked, parked.x + .55, parked.z));
  for (const x of [9.13, 9.87]) {
    for (let z = 7.1; z <= LIFT.z; z += 0.05) {
      assert(canStep({x,z}, x, z));
      assert(!blocksRoverGuide(parked, x, z));
    }
  }
});

test("前方队友和感染者让机器人停车，停后绕开可以继续，不追赶或惊醒敌人", () => {
  const guide = newRoverGuide(), crew = idleCrew(), anchor = { x:guide.x, z:guide.z };
  const person = { x: anchor.x + 0.08, z: anchor.z + 0.76, hp: 100 };
  const sleeper = { ...person, sleeping: true };
  for (let i = 0; i < 40; i++) stepRoverGuide(guide, [crew[0], person], [], dt);
  assert.equal(guide.phase, "yield");
  assert.equal(guide.z, anchor.z);
  for (let i = 0; i < 40; i++) stepRoverGuide(guide, crew, [sleeper], dt);
  assert.equal(guide.phase, "yield");
  assert.equal(guide.z, anchor.z);
  assert.deepEqual(sleeper, { ...person, sleeping: true });
  sleeper.hp = 0;
  for (let i = 0; i < 40; i++) stepRoverGuide(guide, crew, [sleeper], dt);
  assert(guide.z > anchor.z + 0.7);
});

test("落后的同伴、倒地和救起、已登梯的先行者与末端停靠", () => {
  const guide = newRoverGuide(), crew = crewAt(DOCK, LIFT);
  for (let i = 0; i < 280; i++) stepRoverGuide(guide, crew, [], dt);
  assert.equal(guide.phase, "wait");
  const waitAt = roverGuideFrame(guide);
  for (let i = 0; i < 40; i++) stepRoverGuide(guide, crew, [], dt);
  assert.deepEqual(roverGuideFrame(guide), waitAt);
  Object.assign(crew[0], { x:guide.x - 1.1, z:guide.z, hp: 0 });
  stepRoverGuide(guide, crew, [], dt);
  assert.deepEqual(roverGuideFrame(guide), waitAt);
  crew[0].hp = 100;
  let pivot = false;
  for (let i = 0; i < 1900 && guide.phase !== "parked"; i++) {
    const prev = roverGuideFrame(guide);
    const target = ROVER_ROUTE[guide.next] || LIFT;
    const heading = Math.atan2(target.x - guide.x, target.z - guide.z);
    Object.assign(crew[0], { x:guide.x - Math.sin(heading) * 1.2, z:guide.z - Math.cos(heading) * 1.2 });
    stepRoverGuide(guide, crew, [], dt);
    const delta = Math.hypot(guide.x - prev.x, guide.z - prev.z);
    assert(delta < 1.26 * dt);
    assert(Math.abs(Math.atan2(Math.sin(guide.yaw - prev.yaw), Math.cos(guide.yaw - prev.yaw))) <= 1.56 * dt);
    if (delta < 0.0001 && Math.abs(guide.yaw - prev.yaw) > 0.03) pivot = true;
  }
  const berth = ROVER_ROUTE.at(-1);
  assert.equal(guide.phase, "parked");
  assert.deepEqual([guide.x, guide.z], [berth.x, berth.z]);
  assert(pivot);
  assert.equal(guide.speed, 0);
  assert(Math.abs(guide.yaw - Math.atan2(LIFT.x - berth.x, LIFT.z - berth.z)) < 0.015);
});

test("主机交箱后才引导，提前登梯独立结算，失败重开及离房会重置", () => {
  const game = new Campaign(), a = game.add(), b = game.add();
  assert.equal(game.snapshot().campaign.guide, null);
  game.enterSafehouse([a,b]);
  game.startRelay();
  assert.deepEqual(game.snapshot().campaign.guide, roverGuideFrame(newRoverGuide()));
  for (const e of game.enemies) e.hp = 0;
  Object.assign(a, DOCK);
  Object.assign(b, SWITCH);
  game.stage = "deliver";
  game.cargo.carrier = a.id;
  game.cargo.ambushed = true;
  for (let i = 0; i < 55 && game.stage === "deliver"; i++) {
    game.relayTick([a, b], new Set([a.id,b.id]), dt);
  }
  assert.equal(game.stage, "egress");
  for (let i = 0; i < 40; i++) game.tick(dt);
  assert(game.snapshot().campaign.guide.z > ROVER_ROUTE[0].z);
  assert(game.blocksMovement(game.guide.x, game.guide.z));
  const held = { x: game.guide.x, z: game.guide.z };
  Object.assign(a, LIFT, { x: LIFT.x - 0.45 });
  Object.assign(b, LIFT, { x: LIFT.x + 0.45 });
  game.tick(dt);
  assert.equal(game.stage, "lift");
  assert.equal(game.snapshot().campaign.guide.phase, "stopped");
  for (let i = 0; i < 85; i++) game.tick(dt);
  assert.equal(game.stage, "won");
  assert.deepEqual([game.guide.x,game.guide.z], [held.x,held.z]);
  game.startRelay();
  assert.deepEqual(game.snapshot().campaign.guide, roverGuideFrame(newRoverGuide()));
  game.stage = "egress";
  Object.assign(a, DOCK); Object.assign(b, SWITCH);
  for (let i = 0; i < 35; i++) game.tick(dt);
  a.hp = b.hp = 0;
  a.respawnAt = b.respawnAt = Infinity;
  game.tick(dt);
  assert.equal(game.stage, "lost");
  assert.equal(game.snapshot().campaign.guide.speed, 0);
  game.startRelay();
  assert.deepEqual(game.snapshot().campaign.guide, roverGuideFrame(newRoverGuide()));
  game.remove(b);
  assert.equal(game.snapshot().campaign.guide, null);
});

test("ROVER 胸壳按随包模型拦下命中，驶离后射线能再次抵达后墙", () => {
  const game = new Campaign(), a=game.add(), b=game.add();
  game.enterSafehouse([a,b]); game.startRelay();
  for(const e of game.enemies)e.hp=0;
  const g=game.guide;
  Object.assign(a,{x:g.x,z:g.z+2,yaw:0,pitch:Math.atan2(.92-1.58,2)});
  game.shoot(a);
  const hit=game.events.at(-1);
  assert.equal(hit.surface,"metal");
  assert.equal(hit.movingFixture,true);
  assert(Math.abs(hit.point[2]-g.z)<.26);
  assert.equal(game.damageHistory.at(-1).surface,null);
  g.x+=1.4;
  game.now+=1; game.shoot(a);
  const wall=game.events.at(-1);
  assert.equal(wall.movingFixture,undefined);
  assert(wall.point[2]<g.z-1);
});
