import assert from "node:assert/strict";
import test from "node:test";
import { Campaign } from "../tools/campaign.mjs";
import { Arena } from "../tools/arena.mjs";

function setup(room = new Campaign()) {
  const donor = room.add(), buddy = room.add();
  Object.assign(donor, { x: 0, z: 4, yaw: 0 });
  Object.assign(buddy, { x: 0, z: 3.2 });
  return [room, donor, buddy];
}
function request(room, donor, buddy, extra = {}) {
  const message = { kind: "field-ammo", seq: donor.seq + 1,
    epoch: room.epoch, life: donor.life, targetLife: buddy.life, ...extra };
  room.command(donor, message);
  return message;
}

test("field pouch conserves reserve and honors partial stock, recipient cap and command identity", () => {
  const [room, a, b] = setup();
  a.reserve[1] = 17; b.reserve[1] = 997;
  const wrong = [-1, a.life + 1, -1];
  request(room, a, b, { epoch: wrong[0] });
  request(room, a, b, { life: wrong[1] });
  request(room, a, b, { targetLife: wrong[2] });
  assert.deepEqual([a.reserve[1],b.reserve[1]], [17,997]);
  const first = request(room, a, b, { amount: 1000 });
  assert.deepEqual([a.reserve[1],b.reserve[1]], [14,1000]);
  assert.equal(room.snapshot().players[0].fieldAmmo,0);
  request(room, a, b);
  b.reserve[1] = 5;
  room.command(a, first);
  assert.equal(b.reserve[1],5);
  a.reserve[1] = 2;
  request(room, a, b);
  request(room, a, b);
  const snap = room.snapshot();
  assert.deepEqual(snap.players.map(p => [p.reserve[0],p.reserve[1],...p.ammo]), [[4,0,6,12],[4,7,6,12]]);
  assert.deepEqual(snap.events.filter(e => e.kind === "field-ammo").map(e => e.amount),[2]);
});

test("field transfer obeys reach, room and occupation restrictions for both teammates", () => {
  const [room, a, b] = setup();
  const blocked = () => {
    assert.equal(room.fieldAmmoCount(a,b),0);
    request(room,a,b);
    assert.equal(a.reserve[1],6);
  };
  for (const stage of ["departure","waiting","lift","safehouse","won","lost"]) {
    room.stage = stage; blocked();
  }
  for (const stage of ["search","hold","extract","recover","deliver","egress"]) {
    room.stage = stage; assert.equal(room.fieldAmmoCount(a,b),6);
  }
  for (const p of [a,b]) {
    for (const key of ["hp","reloadAt","fieldPatching","aid","interrupted","vx","shoveAt"]) {
      const old = p[key]; p[key] = key === "hp" ? 0 : 1; blocked(); p[key] = old;
    }
    for (const key of ["trigger","use","patch","patchOther"]) {
      p.input[key] = true; blocked(); p.input[key] = false;
    }
    room.cargo = { carrier: p.id }; blocked(); room.cargo = null;
  }
  a.yaw = Math.PI; blocked();
  a.yaw = 0; b.z = 2.8; blocked();
  Object.assign(a, {x:1.72,z:-6,yaw:-Math.PI/2});
  Object.assign(b, {x:2.55,z:-6}); blocked();
});

test("second chapter retry restores the original checkpoint inventory after a field transfer", () => {
  const [room, a, b] = setup();
  room.enterSafehouse([a,b]);
  room.startRelay();
  request(room,a,b);
  assert.deepEqual([a.reserve[1],b.reserve[1]], [0,12]);
  assert.deepEqual([room.checkpoint.get(0).reserve[1],room.checkpoint.get(1).reserve[1]], [6,6]);
  room.stage = "lost";
  room.startRelay();
  assert.deepEqual([a.reserve[1],b.reserve[1]], [6,6]);
});

test("duel mode ignores the campaign pouch command", () => {
  const [room,a,b] = setup(new Arena());
  const old = [a,b].map(p=>[...p.ammo]); request(room,a,b);
  assert.deepEqual([a.ammo,b.ammo],old);
  assert.deepEqual(room.events,[]);
});
