import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { packStations, PACK } from "../src/chapter.js";
const dt = 1 / 30;
function setup() {
  const c = new Campaign(),
    a = c.add(),
    b = c.add();
  for (const e of c.enemies) e.hp = 0;
  return [c, a, b];
}
function send(c, p, kind, patch = {}) {
  c.command(p, { kind, life: p.life, seq: p.seq + 1, ...patch });
}
function hold(c, users, count) {
  for (let n = 0; n < count; n++) {
    for (const [p, input] of users)
      send(c, p, "input", { dx: 0, dz: 0, yaw: 0, pitch: 0, ...input });
    c.tick(dt);
  }
}
test("partial reload transfers actual reserve only once; interruption preserves the total", () => {
  const [c, p] = setup();
  p.ammo = [0, 0];
  p.reserve = [2, 3];
  send(c, p, "reload");
  send(c, p, "slot", { slot: 0 });
  hold(c, [], 60);
  assert.deepEqual(p.reserve, [2, 3]);
  assert.deepEqual(p.ammo, [0, 0]);
  send(c, p, "reload");
  send(c, p, "reload");
  hold(c, [], 60);
  assert.deepEqual(p.reserve, [0, 3]);
  assert.deepEqual(p.ammo, [2, 0]);
  send(c, p, "reload");
  assert.equal(p.reloadAt, 0);
});
test("two collectors can take their own physical packs once each, interrupted search clears", () => {
  const [c, a, b] = setup();
  Object.assign(a, packStations[0]);
  Object.assign(b,packStations[1]);
  hold(c, [[a, { use: true }]], 15);
  assert.ok(a.looting > 0);
  hold(c, [[a, { use: false }]], 1);
  assert.equal(a.looting, 0);
  hold(
    c,
    [
      [a, { use: true }],
      [b, { use: true }],
    ],
    110,
  );
  for (const p of [a, b]) {
    assert.equal(p.patches, 1);
    assert.deepEqual(p.reserve, [4 + PACK.sidearm, 6 + PACK.rifle]);
  }
  assert.deepEqual(c.snapshot().campaign.collected, [0, 1]);
  c.remove(b);
  c.add();
  assert.deepEqual(c.snapshot().campaign.collected, []);
});
test("rescue comes before looting; repair consumes one kit only on completion", () => {
  const [c, a, b] = setup();
  Object.assign(a, packStations[0]);
  Object.assign(b, {
    ...packStations[1],
    hp: 0,
    respawnAt: Infinity,
  });
  hold(c, [[a, { use: true }]], 120);
  assert.equal(b.hp, 45);
  assert.equal(a.collected, false);
  hold(c, [[a, {}]], 1);
  hold(c, [[a, { use: true }]], 40);
  assert.equal(a.patches, 1);
  a.hp = 60;
  hold(c, [[a, { patch: true }]], 25);
  hold(c, [[a, { patch: true, dx: 1 }]], 1);
  assert.equal(a.patching, 0);
  assert.equal(a.patches, 1);
  hold(c, [[a, { patch: true }]], 55);
  assert.equal(a.hp, 95);
  assert.equal(a.patches, 0);
});
test("an exhausted squad can finish a close encounter without ammo; shove respects direction and cooldown", () => {
  const [c, p] = setup(),
    e = c.enemies[0];
  Object.assign(e, { x: p.x, z: p.z - 1, hp: 2 });
  p.ammo = [0, 0];
  p.reserve = [0, 0];
  p.yaw = Math.PI;
  send(c, p, "shove");
  assert.equal(e.hp, 2);
  hold(c, [[p, {}]], 36);
  send(c, p, "shove");
  send(c, p, "shove");
  assert.equal(e.hp, 1);
  hold(c, [[p, {}]], 36);
  send(c, p, "shove");
  assert.equal(e.hp, 0);
  assert.equal(p.kills, 1);
  assert.deepEqual(p.ammo, [0, 0]);
});
test("a blocked approach cannot loot through the supply cart", () => {
  const [c, a] = setup();
  a.x = 9.05;
  a.z = -17.4;
  hold(c, [[a, { use: true }]], 60);
  assert.equal(a.looting, 0);
  assert.equal(a.collected, false);
});

test("a field repair after revival uses the standing helper's kit once per press", () => {
  const [c,a,b] = setup();
  Object.assign(a,{x:0,z:2,patches:2,hp:82});
  Object.assign(b,{x:0,z:1.2,hp:0,respawnAt:Infinity});
  hold(c,[[a,{patchOther:true}]],51);
  assert.equal(b.hp,0);
  hold(c,[[a,{use:true}]],66);
  assert.equal(b.hp,45);
  hold(c,[[a,{patchOther:true}]],20);
  assert(c.snapshot().players[0].fieldPatching>0);
  hold(c,[[a,{patchOther:true}]],100);
  assert.deepEqual([a.hp,b.hp,a.patches,b.patches],[82,80,1,0]);
  assert.equal(c.snapshot().events.filter(e=>e.kind==="field-repair").length,1);
  hold(c,[[a,{}]],1);
  hold(c,[[a,{patchOther:true}]],50);
  assert.deepEqual([b.hp,a.patches],[100,0]);
});

test("either seat being hit or moving cancels partner work without spending a kit", () => {
  for (const helperSeat of [0,1]) {
    const [c,...crew]=setup(), a=crew[helperSeat],b=crew[1-helperSeat];
    Object.assign(a,{x:0,z:2,patches:1});Object.assign(b,{x:0,z:1.2,hp:45});
    for(const hurt of crew){
      hold(c,[[a,{patchOther:true}]],17);
      assert(a.fieldPatching>0);
      hurt.interrupted=true;
      hold(c,[[a,{patchOther:true}]],1);
      assert.equal(a.fieldPatching,0);
    }
    hold(c,[[a,{patchOther:true}]],15);
    hold(c,[[a,{patchOther:true}],[b,{dx:1}]],2);
    assert.deepEqual([a.fieldPatching,a.patches,b.hp],[0,1,45]);
  }
});

test("self-repair takes precedence and facing away or working through a wall consumes nothing", () => {
  const [c,a,b]=setup();
  Object.assign(a,{x:0,z:2,hp:50,patches:2});
  Object.assign(b,{x:0,z:1.2,hp:50,patches:1});
  hold(c,[[a,{patchOther:true,yaw:Math.PI}]],56);
  assert.equal(a.fieldPatching,0);
  hold(c,[[a,{patchOther:true}],[b,{patch:true}]],46);
  assert.deepEqual([b.hp,b.patches,a.patches],[85,0,2]);
  Object.assign(a,{x:15.55,z:-10.3});Object.assign(b,{x:16.45,z:-10.3});
  hold(c,[[a,{patchOther:true,yaw:-Math.PI/2}]],58);
  assert.deepEqual([a.fieldPatching,b.hp,a.patches],[0,85,2]);
});

test("partner work can buy a short respite before an unannounced reinforcement", () => {
  const [c,a,b]=setup();
  Object.assign(a,{x:0,z:2,patches:1});Object.assign(b,{x:0,z:1.2,hp:45});
  Object.assign(c,{stage:"hold",nextWave:1,waveAt:c.now+0.3});
  hold(c,[[a,{patchOther:true}]],50);
  assert.equal(b.hp,80);assert.equal(c.waveCue,null);
  hold(c,[],91);
  assert.equal(c.waveCue?.wave,1);
  assert(c.waveCue.at<=c.waveAt+7+dt);
});

test("an input timeout does not rearm a kit while X is still held", () => {
  const [c, a, b] = setup();
  Object.assign(a, {x: 0, z: 2, patches: 2});
  Object.assign(b, {x: 0, z: 1.2, hp: 25});
  hold(c, [[a, {patchOther: true}]], 55);
  hold(c, [], 20);
  hold(c, [[a, {patchOther: true}]], 55);
  assert.deepEqual([a.patches, b.hp], [1, 60]);
  hold(c, [[a, {patchOther: false}]], 1);
  hold(c, [[a, {patchOther: true}]], 55);
  assert.deepEqual([a.patches, b.hp], [0, 95]);
});

test("a blocked self-repair does not take priority over an available partner", () => {
  const [c, a, b] = setup();
  Object.assign(a, {x: 0, z: 2, patches: 1});
  Object.assign(b, {x: 0, z: 1.2, hp: 40, patches: 1, ammo: [0,0]});
  hold(c, [[a, {patchOther: true}], [b, {patch: true, trigger: true}]], 52);
  assert.deepEqual([a.patches, b.hp, b.patches], [0, 75, 1]);
});
