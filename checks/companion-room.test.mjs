import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";
import { RECORDER } from "../src/chapter.js";
import { attachRoom } from "../tools/lan.mjs";

async function openRoom(t, graceMs = 2500) {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const { rooms, status } = attachRoom(server, port, { graceMs, build:"companion-test" });
  const clients = new Set();
  t.after(async () => {
    for (const s of clients) if (s.readyState !== WebSocket.CLOSED) {
      const closing = once(s, "close");
      s.terminate();
      await closing;
    }
    await new Promise(resolve => server.close(resolve));
  });
  async function join(token) {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/coop`, { origin:`http://127.0.0.1:${port}` });
    clients.add(socket);
    const queue = [];
    socket.on("message", raw => queue.push(JSON.parse(raw)));
    const get = async predicate => {
      await t.waitFor(() => assert(queue.some(predicate)), {interval:8,timeout:2400});
      return queue.splice(0,queue.findIndex(predicate)+1).at(-1);
    };
    const send = message => socket.send(JSON.stringify(message));
    const close = async code => {
      const closing = once(socket,"close");
      socket.close(code);
      await closing;
    };
    await once(socket,"open");
    send({ kind:"join",token });
    const seat = await get(m=>m.type!=="frame");
    return { get,send,close,seat };
  }
  async function start() {
    const host = await join();
    const frame = await host.get(m=>m.type==="frame");
    assert.equal(frame.companion, null);
    host.send({kind:"add-partner",seq:1,life:frame.players[0].life});
    const begun = await host.get(m=>m.type==="frame" && Number.isInteger(m.companion));
    assert.equal(begun.campaign.stage,"search");
    return {host,begun};
  }
  return { game:rooms.get("/coop"),status,join,start };
}

test("a newcomer takes the computer courier with its case, equipment and campaign clock", async t => {
  const { game,status,join,start } = await openRoom(t);
  const {host,begun} = await start();
  const bot = game.players.get(begun.companion);
  assert.equal(status().occupied.coop,1);
  assert.equal(status().companion,bot.id);
  game.enterSafehouse([...game.players.values()]);
  game.startRelay();
  Object.assign(bot,RECORDER,{hp:67,patches:3});
  bot.ammo[0]=4;
  game.command(bot,{kind:"input",life:bot.life,seq:bot.seq+1,dx:0,dz:0,yaw:0,pitch:0,use:true});
  game.tick(1/30);
  assert.equal(game.cargo.carrier,bot.id);
  const epoch=game.epoch, life=bot.life, pos={x:bot.x,z:bot.z};
  const seats=await Promise.all([join(),join()]);
  const guest=seats.find(s=>s.seat.type==="seat");
  assert.equal(seats.filter(s=>s.seat.type==="full").length,1);
  assert.equal(guest.seat.id,bot.id);
  assert.equal(guest.seat.trial,host.seat.trial);
  assert.notEqual(guest.seat.token,host.seat.token);
  const frame=await guest.get(m=>m.type==="frame");
  assert.equal(frame.companion,null);
  assert.equal(frame.campaign.cargo.carrier,bot.id);
  assert.equal(frame.campaign.epoch,epoch);
  assert.equal(game.players.get(bot.id),bot);
  assert.equal(bot.life,life);
  assert.equal(bot.patches,3);
  assert.equal(bot.ammo[0],4);
  assert.equal(bot.hp,67);
  assert(Math.hypot(pos.x-bot.x,pos.z-bot.z)<.6);
  assert.ok(!bot.input.use && !bot.input.trigger);
  guest.send({kind:"input",life,seq:guest.seat.seq+1,dx:1,dz:0,yaw:0,pitch:0});
  await host.get(m=>m.companion===null && m.players?.some(p=>p.id===bot.id && p.vx>0));
  await guest.close(4001);
  const back=await host.get(m=>m.companion===bot.id);
  assert.equal(back.campaign.epoch,epoch);
  assert.equal(back.campaign.cargo.carrier,bot.id);
  assert.equal((await join(guest.seat.token)).seat.type,"expired");
  const next=await join();
  assert.equal(next.seat.id,bot.id);
  assert.notEqual(next.seat.token,guest.seat.token);
  await host.close(4001);
  assert.equal((await next.get(m=>m.companion===host.seat.id)).campaign.epoch,epoch);
  await next.close(4001);
  await t.waitFor(()=>assert.equal(game.players.size,0));
  assert.equal(status().companion,null);
  const fresh=await join();
  assert.notEqual(fresh.seat.trial,next.seat.trial);
  assert.equal((await fresh.get(m=>m.type==="frame")).campaign.stage,"waiting");
});

test("a lone human can reconnect to the same frozen AI run, which closes after a reservation expires", async t => {
  const {game,status,join,start}=await openRoom(t,400);
  const {host,begun}=await start();
  await host.close();
  await t.waitFor(()=>assert.equal(status().reconnect?.count,1),{interval:5});
  const now=game.now;
  assert.equal((await join()).seat.type,"full");
  await delay(50);
  assert.equal(game.now,now);
  const resumed=await join(host.seat.token);
  assert.equal(resumed.seat.id,host.seat.id);
  assert.equal(resumed.seat.companion,begun.companion);
  const frame=await resumed.get(m=>m.type==="frame");
  assert.equal(frame.campaign.epoch,begun.campaign.epoch);
  assert.equal(frame.reconnect,null);
  await resumed.close();
  await t.waitFor(()=>assert.equal(game.players.size,0),{interval:15,timeout:2500});
  assert.deepEqual(status(), {
    occupied: { coop: 0, duel: 0 },
    reconnect: null,
    companion: null,
    campaignBrief: { liveChapter: null, savedChapter: null },
    campaignStage: null,
  });
});

test("a human relieves a holding AI, moves independently and retains the seat through reconnect grace", async t => {
  const {game,status,join,start}=await openRoom(t,400);
  const {host,begun}=await start();
  const owner=begun.players.find(p=>p.id===host.seat.id);
  const bot=begun.players.find(p=>p.id===begun.companion);
  const order={kind:"partner-order",seq:2,epoch:begun.campaign.epoch,life:owner.life,
    companion:bot.id,targetLife:bot.life};
  host.send(order);
  const guarding=await host.get(m=>m.type==="frame" && m.partnerHold);
  const anchor=guarding.partnerHold;
  assert.deepEqual([anchor.x,anchor.z],[bot.x,bot.z]);
  assert.equal(anchor.epoch,begun.campaign.epoch);
  assert(anchor.at>=begun.now && anchor.at<=guarding.now);

  const guest=await join();
  assert.equal(guest.seat.id,bot.id);
  const player=game.players.get(guest.seat.id);
  const claimed=await guest.get(m=>m.type==="frame");
  const announced=await host.get(m=>m.type==="frame" && m.companion===null);
  for (const frame of [claimed,announced]) {
    assert.equal(frame.companion,null);
    assert.equal(frame.partnerHold,null);
  }
  assert.equal(player.partnerHold,null);
  host.send({...order,seq:3,hold:true});
  host.send({kind:"sync-view",probe:1});
  assert.equal((await host.get(m=>m.viewProbe===1)).partnerHold,null);

  const takeover=claimed.players.find(p=>p.id===guest.seat.id);
  guest.send({kind:"input",seq:guest.seat.seq+1,life:takeover.life,dx:0,dz:-1,yaw:0,pitch:0});
  const moved=await host.get(m=>m.players?.some(p=>p.id===bot.id && p.z<anchor.z-.30));
  assert.equal(moved.partnerHold,null);
  assert.equal(player.partnerHold,null);
  await guest.close();
  const held=await host.get(m=>m.reconnect);
  assert.equal(held.companion,null);
  host.send({kind:"add-partner",life:held.players[0].life,seq:1000});
  assert.equal((await join()).seat.type,"full");
  assert.equal(status().companion,null);
  const resumed=await join(guest.seat.token);
  assert.equal(resumed.seat.id,player.id);
  assert.equal(resumed.seat.companion,null);
  await resumed.close();
  const handed=await host.get(m=>m.companion===player.id && !m.reconnect);
  assert.equal(handed.campaign.epoch,begun.campaign.epoch);
  assert.equal(game.players.get(player.id),player);
  assert.equal(handed.partnerHold,null);
  assert.equal(player.partnerHold,null);
  assert.equal((await join(guest.seat.token)).seat.type,"expired");
});
