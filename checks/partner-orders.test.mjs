import assert from "node:assert/strict";
import test from "node:test";
import { Campaign } from "../tools/campaign.mjs";
import { activePartnerHold, orderPartner } from "../tools/partner-orders.mjs";

function encounter() {
  const room = new Campaign(), human = room.add(), bot = room.add();
  function message(extra = {}) {
    return {kind:"partner-order", seq:human.seq + 1, life:human.life, epoch:room.epoch,
      companion:bot.id, targetLife:bot.life, ...extra};
  }
  return {room, human, bot, message};
}

test("two successive key presses toggle on the host even before a reply is received", () => {
  const {room, human, bot, message} = encounter();
  const first = message(), second = message({seq:first.seq + 1});
  assert.equal(orderPartner(room, human, bot, first), true);
  const anchor = {x:bot.x, z:bot.z, at:room.now, epoch:room.epoch};
  assert.deepEqual(activePartnerHold(room, bot), anchor);
  assert.equal(orderPartner(room, human, bot, first), false);
  bot.x += .5;
  assert.deepEqual(activePartnerHold(room, bot), anchor);
  assert.equal(orderPartner(room, human, bot, second), true);
  assert.equal(activePartnerHold(room, bot), null);
});

test("commands are bound to current seats, both lives, epoch and command order", () => {
  const {room, human, bot, message} = encounter();
  for (const invalid of [
    {seq:human.seq}, {seq:1.5}, {epoch:room.epoch - 1}, {life:human.life + 1},
    {targetLife:bot.life - 1}, {companion:human.id}, {hold:"yes"},
  ]) assert.equal(orderPartner(room, human, bot, message(invalid)), false);
  assert.equal(orderPartner(room, {...human}, bot, message()), false);
  assert.equal(orderPartner(room, human, {...bot}, message()), false);
  assert.equal(orderPartner(room, human, null, message()), false);
  assert.equal(activePartnerHold(room, bot), null);
});

test("disconnection, casualties, objectives and chapter changes clear the hold", () => {
  for (const change of [
    ({room}) => room.epoch++, ({room}) => {room.stage = "hold";},
    ({room}) => {room.stage = "safehouse";}, ({room}) => {room.chapter = 2;},
    ({room,human}) => {room.starterSeat = human.id;}, ({bot}) => {bot.looting = .3;},
    ({human}) => {human.hp = 0;}, ({bot}) => {bot.hp = 0;},
    ({room,bot}) => {room.players.delete(bot.id);},
  ]) {
    const setup = encounter(), {room, human, bot, message} = setup;
    assert.equal(orderPartner(room, human, bot, message()), true);
    change(setup);
    assert.equal(activePartnerHold(room, bot), null);
  }
  const {room, human, bot, message} = encounter();
  assert.equal(orderPartner(room, human, bot, message()), true);
  assert.equal(activePartnerHold(room, bot, false), null);
  assert.equal(activePartnerHold(room, bot), null);
});

test("repeated explicit hold preserves its original location and confirmation time", () => {
  const {room, human, bot, message} = encounter();
  orderPartner(room, human, bot, message({hold:true}));
  const anchor = {...bot.partnerHold};
  bot.z += 1;
  room.now += 1;
  orderPartner(room, human, bot, message({hold:true}));
  assert.deepEqual(bot.partnerHold, anchor);
  orderPartner(room, human, bot, message({hold:false}));
  assert.equal(bot.partnerHold, null);
});
