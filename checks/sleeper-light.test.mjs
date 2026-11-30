import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";

function encounter() {
  const game = new Campaign(), a = game.add(), b = game.add();
  const sleeper = game.enemies.find(e => e.sleeping);
  for (const enemy of game.enemies) if (enemy !== sleeper) enemy.hp = 0;
  const place = (p, x, z) => {
    Object.assign(p, { x, z, yaw: Math.atan2(x - sleeper.x, z - sleeper.z), pitch: 0 });
    p.input = { dx:0, dz:0, yaw:p.yaw, pitch:0 };
  };
  place(a, 11.1, -14.4);
  place(b, 11.1, -12);
  function tick(frames) {
    for (let i = 0; i < frames; i++) game.tick(1/30);
  }
  const toggle = p => game.command(p, {kind:"lamp", life:p.life, seq:p.seq + 1});
  return { game, a, b, sleeper, place, tick, toggle };
}

test("silent partner can withdraw the beam during warning, then trigger pursuit from their own seat", () => {
  const { game, a, b, sleeper, tick, toggle } = encounter();
  toggle(b); tick(18);
  assert.ok(sleeper.sleeping && sleeper.dazzled && sleeper.listening);
  assert.ok(game.snapshot().campaign.enemies.find(e => e.id === sleeper.id).dazzled);
  toggle(b); tick(90);
  assert.equal(sleeper.suspicion, 0);
  assert.ok(sleeper.sleeping && !sleeper.dazzled && !sleeper.listening);
  toggle(b); tick(130);
  assert.equal(sleeper.sleeping,false);
  assert.equal(sleeper.heardId,b.id);
  assert.equal(a.lamp,false);
  assert.equal(game.events.filter(e => e.cue === "wake").length,1);
});
test("the same lit shoulder sees through the receiving doorway but not masonry, across the room or out of the cone", () => {
  const { a, sleeper, tick, place, toggle } = encounter();
  toggle(a);
  for (const [x,z,yawOffset,pitch] of [[14.4,-7.4,0,0],[11.1,-4,0,0],[11.1,-14.4,Math.PI,0],[11.1,-14.4,0,1.2]]) {
    place(a,x,z); a.yaw+=yawOffset; a.pitch=pitch; tick(150);
    assert.equal(sleeper.suspicion,0);
  }
  place(a,11.1,-7.4); tick(160);
  assert.ok(sleeper.dazzled && sleeper.sleeping);
});
test("two lamps share one warning and a downed wearer cannot sustain exposure", () => {
  const { game, a, b, sleeper, tick, toggle } = encounter();
  toggle(a); toggle(b); tick(18);
  assert.equal(game.events.filter(e => e.cue === "stir").length,1);
  const both = sleeper.suspicion;
  const solo = encounter(); solo.toggle(solo.a); solo.tick(18);
  assert.equal(both,solo.sleeper.suspicion);
  toggle(b); a.hp=0; tick(120);
  assert.ok(sleeper.sleeping && !sleeper.dazzled && !sleeper.suspicion);
});
test("light interrupts the bell investigation and the sleeper resumes it when the beam moves away", () => {
  const { game, a, sleeper, tick, toggle } = encounter();
  game.ringBell();
  toggle(a);
  tick(19);
  assert.ok(sleeper.sleeping && sleeper.dazzled && sleeper.investigation === "outbound");
  assert.equal(sleeper.speed,0);
  const z = sleeper.z;
  a.pitch = 1.2;
  tick(20);
  assert.ok(!sleeper.dazzled && sleeper.sleeping && sleeper.z > z + 0.3);
});
