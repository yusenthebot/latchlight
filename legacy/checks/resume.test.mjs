import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import WebSocket from "ws";
import { ROLLER } from "../src/transfer-gallery.js";
import { attachRoom } from "../tools/lan.mjs";

async function room(t, graceMs = 1200) {
  const server = http.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port,
    { rooms, status } = attachRoom(server, port, { graceMs }),
    clients = [];
  t.after(async () => {
    for (const s of clients)
      if (s.readyState !== WebSocket.CLOSED) {
        const closed = once(s, "close");
        s.terminate();
        await closed;
      }
    await new Promise((resolve) => server.close(resolve));
  });
  async function join(token, kind = "join", binding, attempt, autoPong = true) {
    const s = new WebSocket("ws://127.0.0.1:" + port + "/coop", {
      origin: "http://127.0.0.1:" + port,
      autoPong,
    });
    clients.push(s);
    const events = [];
    s.on("message", (data) => events.push(JSON.parse(data)));
    async function get(pred, timeoutMs = 2200) {
      const until = Date.now() + timeoutMs;
      while (Date.now() < until) {
        const index = events.findIndex(pred);
        if (index !== -1) return events.splice(0, index + 1).at(-1);
        await new Promise((resolve) => setTimeout(resolve, 8));
      }
      throw Error("Expected room message within timeout");
    }
    await once(s, "open");
    s.send(JSON.stringify({ kind, token, binding, attempt }));
    const seat = await get((m) => m.type !== "frame");
    return {
      s,
      seat,
      get,
      send: (m) => s.send(JSON.stringify(m)),
      close: async (code = 1000) => {
        const closed = once(s, "close");
        s.close(code);
        await closed;
      },
    };
  }
  return { join, game: rooms.get("/coop"), status };
}
test("lost carrier keeps exclusive seat; pause freezes state, resume restores sequence and shot history", async (t) => {
  const { join, game } = await room(t),
    a = await join(),
    b = await join(),
    p = game.players.get(a.seat.id);
  const duplicate = await join(a.seat.token);
  assert.equal(duplicate.seat.type, "busy");
  game.emit("shot", {
    origin: [0, 1, 0],
    point: [-2, 2, 3],
    normal: [1, 0, 0],
    surface: "stone",
  });
  a.send({
    kind: "input",
    life: p.life,
    seq: 25,
    dx: 0,
    dz: 0,
    yaw: 0,
    pitch: 0,
  });
  await b.get((m) => m.events?.some((e) => e.kind === "shot"));
  await a.close();
  await b.get((m) => m.reconnect?.ids.includes(p.id));
  const now = game.now,
    epoch = game.epoch;
  const stranger = await join();
  assert.equal(stranger.seat.type, "full");
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.equal(game.now, now);
  const resumed = await join(a.seat.token);
  assert.equal(resumed.seat.id, p.id);
  assert.equal(resumed.seat.seq, 25);
  const frame = await resumed.get((m) => m.type === "frame");
  assert.equal(frame.campaign.epoch, epoch);
  assert.equal(frame.reconnect, null);
  assert.equal(frame.restoreDamage.length, 1);
  resumed.send({
    kind: "input",
    seq: 26,
    life: p.life,
    dx: 1,
    dz: 0,
    yaw: 0,
    pitch: 0,
  });
  await resumed.get((m) => m.players?.find((q) => q.id === p.id)?.vx > 0);
  await resumed.close(4001);
  await b.get((m) => m.campaign?.stage === "waiting");
  assert.equal((await join(a.seat.token)).seat.type, "expired");
});
test("both absent seats expire on wall time, allowing a fresh pair to start", async (t) => {
  const { join, game, status } = await room(t, 160),
    a = await join(),
    b = await join();
  await Promise.all([a.close(), b.close()]);
  await new Promise((r) => setTimeout(r, 260));
  assert.deepEqual(status(), {
    occupied: { coop: 0, duel: 0 },
    reconnect: null,
    companion: null,
    campaignBrief: { liveChapter: null, savedChapter: null },
    campaignStage: null,
  });
  assert.equal(game.players.size, 0);
  assert.equal((await join(b.seat.token)).seat.type, "expired");
  const c = await join(),
    d = await join();
  assert.equal(c.seat.type, "seat");
  assert.equal(d.seat.type, "seat");
  assert.equal(game.stage, "search");
  assert.notEqual(c.seat.token, a.seat.token);
});

test("offline leave releases a reserved seat and wakes the partner; an old credential cannot release a live replacement", async (t) => {
  const { join, game } = await room(t),
    a = await join(),
    b = await join();
  assert.equal(
    (await join(a.seat.token, "leave", a.seat.binding)).seat.type,
    "busy",
  );
  await a.close();
  await b.get((m) => m.reconnect);
  assert.equal(
    (await join(a.seat.token, "leave", a.seat.binding)).seat.type,
    "left",
  );
  await b.get((m) => m.campaign?.stage === "waiting");
  const c = await join();
  assert.equal(
    (await join(a.seat.token, "leave", a.seat.binding)).seat.type,
    "left",
  );
  assert.equal(game.players.size, 2);
  assert.equal(c.seat.type, "seat");
});
test("both absent players can return in reverse order; the first alone cannot unpause or fire", async (t) => {
  const { join, game, status } = await room(t),
    a = await join(),
    b = await join();
  const player = game.players.get(b.seat.id);
  await Promise.all([a.close(), b.close()]);
  await t.waitFor(() => status().reconnect?.count === 2, {interval:8,timeout:900});
  const back = await join(b.seat.token),
    f = await back.get((m) => m.type === "frame");
  assert.deepEqual(f.reconnect.ids, [a.seat.id]);
  assert.equal(status().reconnect.count, 1);
  back.send({ kind: "shot", seq: 10, life: player.life });
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(game.now, f.now);
  assert.equal(player.fireEvent, 0);
  const other = await join(a.seat.token);
  assert.equal(other.seat.id, a.seat.id);
  assert.equal(status().reconnect,null);
  await back.get((m) => m.type === "frame" && !m.reconnect);
});

test("delayed offline cancellation from an earlier binding cannot clear a later reservation", async (t) => {
  const { join, game } = await room(t),
    a = await join(),
    b = await join();
  await a.close();
  await b.get((m) => m.reconnect);
  const newer = await join(a.seat.token);
  assert.ok(newer.seat.binding > a.seat.binding);
  await newer.close();
  await b.get((m) => m.reconnect);
  assert.equal(
    (await join(a.seat.token, "leave", a.seat.binding)).seat.type,
    "superseded",
  );
  assert.equal(game.players.size, 2);
  assert.equal((await join(a.seat.token)).seat.id, a.seat.id);
});

test("lost rebind acknowledgement can be cancelled using the pending attempt", async (t) => {
  const { join, game } = await room(t),
    a = await join(),
    b = await join();
  const attempt = "a".repeat(32);
  await a.close();
  await b.get((m) => m.reconnect);
  const pending = await join(a.seat.token, "join", a.seat.binding, attempt);
  await pending.close();
  await b.get((m) => m.reconnect);
  assert.equal(
    (await join(a.seat.token, "leave", a.seat.binding, "b".repeat(32))).seat
      .type,
    "superseded",
  );
  assert.equal(game.players.size, 2);
  assert.equal(
    (await join(a.seat.token, "leave", a.seat.binding, attempt)).seat.type,
    "left",
  );
  await b.get((m) => m.campaign?.stage === "waiting");
  assert.equal(game.players.size, 1);
});

test("connection loss freezes the caller's inhale and restoration never repeats its cue", async (t) => {
  const { join, game } = await room(t, 4500),
    a = await join(),
    b = await join();
  const p = game.players.get(a.seat.id),
    q = game.players.get(b.seat.id);
  Object.assign(p, { x: 1, z: -15.28 });
  Object.assign(q, { x: 1.52, z: -15.28 });
  game.stage = "extract";
  game.tick(1 / 30);
  game.startRelay();
  const caller = game.enemies.find((e) => e.call);
  Object.assign(q, { x: caller.x, z: caller.z + 2.3 });
  Object.assign(p, { x: 33.15, z: -14.8 });
  game.command(p, {
    kind: "input",
    seq: p.seq + 1,
    life: p.life,
    yaw: 0,
    pitch: 0,
    dx: 0,
    dz: 0,
    use: true,
  });
  await b.get((m) =>
    m.events?.some((e) => e.kind === "caller" && e.cue === "inhale"),
  );
  await a.close();
  const paused = await b.get((m) => m.reconnect?.ids.includes(p.id));
  const state = (m) => m.campaign.enemies.find((e) => e.call);
  assert.equal(state(paused).call, "winding");
  await new Promise((r) => setTimeout(r, 260));
  assert.equal(caller.callLeft, state(paused).callLeft);
  const back = await join(a.seat.token);
  const restored = await back.get((m) => m.type === "frame");
  assert.equal(state(restored).call, "winding");
  assert.equal(state(restored).callLeft, state(paused).callLeft);
  assert.ok(!restored.events.some((e) => e.kind === "caller"));
  await back.get(
    (m) => m.events?.some((e) => e.kind === "caller" && e.cue === "cry"),
    6000,
  );
  const warning = await back.get(m => m.events?.some(e => e.kind === "response" && e.cue === "answer"), 4000);
  const plan = warning.campaign.cargo.response;
  assert(plan.at < plan.strikeAt && plan.strikeAt < plan.arrival);
  assert(!warning.campaign.enemies.some(e => e.responder));
  await back.close();
  const waiting = await b.get(m => m.reconnect?.ids.includes(p.id) && m.now >= warning.now);
  const frozen = game.now;
  await new Promise(resolve => setTimeout(resolve, 230));
  assert.equal(game.now, frozen);
  assert.deepEqual(waiting.campaign.cargo.response, plan);
  const returned = await join(a.seat.token);
  const resumed = await returned.get(m => m.type === "frame");
  assert.deepEqual(resumed.campaign.cargo.response, plan);
  assert(!resumed.events.some(e => e.kind === "response"));
  await returned.get(m => m.events?.some(e => e.kind === "response" && e.cue === "strike"), 2500);
  const arrival = await returned.get(m => m.campaign?.cargo?.response?.phase === "entered" && m.campaign.enemies.filter(e => e.responder).length === 2, 2500);
  assert.equal(arrival.campaign.cargo.response.gate, plan.gate);
  assert.equal(game.enemies.filter((e) => e.responder).length, 2);
});

test("上行中失联冻结货梯，原席重连后两端同一次到站结算", async (t) => {
  const { LIFT } = await import("../src/annex.js");
  const { join, game } = await room(t, 5000);
  const a = await join(),
    b = await join();
  const crew = [...game.players.values()];
  for (const [i, p] of crew.entries())
    Object.assign(p, { x: 1 + i * 0.52, z: -15.28 });
  game.enterSafehouse(crew);
  game.startRelay();
  game.stage = "egress";
  game.cargo.finalCourier = 1;
  for (const [i, p] of crew.entries())
    Object.assign(p, { x: LIFT.x - 0.55 + i * 1.1, z: LIFT.z });
  await a.get(
    (m) => m.campaign?.stage === "lift" && m.campaign.progress > 0.08,
  );
  await b.close();
  const freeze = await a.get((m) => m.reconnect?.ids.includes(b.seat.id));
  const progress = freeze.campaign.progress;
  await new Promise((ok) => setTimeout(ok, 380));
  assert.equal(game.progress, progress);
  const back = await join(b.seat.token);
  const resumed = await back.get((m) => m.campaign?.stage === "lift");
  assert.equal(resumed.campaign.cargo.boarded, 3);
  const results = await Promise.all(
    [a, back].map((c) => c.get((m) => m.campaign?.stage === "won", 5500)),
  );
  assert.deepEqual(results[0].campaign.report, results[1].campaign.report);
  assert.deepEqual(
    results[0].campaign.report.crew.map((p) => p.role),
    ["operator", "courier"],
  );
});


test("two missed probes keep a live seat, a silent link freezes the campaign and can reclaim it", { timeout: 12500 }, async (t) => {
  const { join } = await room(t, 4000);
  const observer = await join();
  const guest = await join(undefined, "join", undefined, undefined, false);
  let probes = 0;
  const thirdProbe = new Promise((resolve) => {
    guest.s.on("ping", (bytes) => {
      if (++probes === 3) {
        guest.s.pong(bytes);
        resolve();
      }
    });
  });
  await thirdProbe;
  const active = await observer.get((m) => m.players?.length === 2 && !m.reconnect);
  const stopped = await observer.get((m) => m.reconnect?.ids.includes(guest.seat.id), 5200);
  assert.ok(stopped.now > active.now);
  assert.ok(probes >= 6);
  const resumed = await join(guest.seat.token);
  assert.equal(resumed.seat.binding, guest.seat.binding + 1);
  assert.equal(resumed.seat.trial, guest.seat.trial);
  const next = await observer.get((m) => m.players?.length === 2 && !m.reconnect);
  assert.equal(next.campaign.epoch, stopped.campaign.epoch);
});
test("画面恢复确认只随请求席位的新快照发送一次，可同时恢复破坏记录", async (t) => {
  const { join, game } = await room(t);
  const first = await join(), partner = await join();
  await first.get(m => m.players?.length === 2);
  // Force history on each frame during this exchange, independent of the 30 Hz timer.
  const snapshot = game.snapshot.bind(game);
  game.snapshot = () => { game.damageRevision++; return snapshot(); };
  first.send({ kind: "sync-view", probe: 23 });
  const frame = await first.get(m => m.viewProbe === 23);
  game.snapshot = snapshot;
  assert.equal(frame.type, "frame");
  assert.equal(frame.players.length, 2);
  assert(Array.isArray(frame.restoreDamage));
  const simultaneous = await partner.get(m => m.type === "frame" && m.now === frame.now);
  assert.equal(simultaneous.viewProbe, undefined);
  first.send({ kind: "sync-view", probe: -1 });
  const next = await first.get(m => m.type === "frame" && m.now > frame.now);
  assert.equal(next.viewProbe, undefined);
});
test("结算保席重连仅撤掉失联者的票，在线搭档的选择保留", async t => {
  const {join,game}=await room(t);
  const online=await join(), missing=await join();
  const epoch=game.epoch;
  game.finishChapter("lost");
  const vote=(client,kind)=>client.send({kind,epoch,life:game.players.get(client.seat.id).life,
    seq:game.players.get(client.seat.id).seq+1});
  vote(online,"retry");
  await missing.get(m=>m.campaign?.votes.includes(online.seat.id));
  await missing.close();
  const waiting=await online.get(m=>m.reconnect);
  assert.deepEqual(waiting.campaign.votes,[online.seat.id]);
  const restored=await join(missing.seat.token);
  await restored.get(m=>m.type==="frame" && !m.reconnect);
  vote(online,"cancel-ready");
  await restored.get(m=>m.campaign?.votes.length===0);
  vote(restored,"retry");
  await online.get(m=>m.campaign?.votes.includes(missing.seat.id));
  await restored.close();
  const second=await online.get(m=>m.reconnect);
  assert.deepEqual(second.campaign.votes,[]);
  assert.equal(second.campaign.stage,"lost");
  assert.equal(second.campaign.epoch,epoch);
});

test("a disconnected pump operator releases the valve, freezing the warning until the original seat returns",async t=>{
  const {join,game}=await room(t,3000);
  const host=await join(),guest=await join();
  const operator=game.players.get(host.seat.id), scavenger=game.players.get(guest.seat.id);
  const {newPumpRelief}=await import("../src/pump-relief.js");
  game.stage="extract";
  game.pump=newPumpRelief();
  game.enemies=[];
  Object.assign(operator,{x:25.06,z:8.56});
  Object.assign(scavenger,{x:26.43,z:12.38});
  for(const [socket,p] of [[host,operator],[guest,scavenger]])
    socket.send({kind:"input",life:p.life,seq:p.seq+1,dx:0,dz:0,yaw:0,pitch:0,use:true});
  await guest.get(m=>m.campaign?.pump?.phase==="held" && m.campaign.pump.progress>0);
  await host.close();
  const paused=await guest.get(m=>m.reconnect && m.campaign?.pump?.phase==="warning");
  const frozen=await guest.get(m=>m.reconnect && m.campaign?.pump?.time===paused.campaign.pump.time);
  assert.equal(frozen.campaign.pump.holder,null);
  assert.equal(frozen.campaign.pump.taker,null);
  assert.equal(frozen.campaign.pump.progress,0);
  const back=await join(host.seat.token);
  assert.equal(back.seat.id,host.seat.id);
  const resumed=await back.get(m=>m.campaign?.pump?.time>paused.campaign.pump.time);
  assert.equal(resumed.campaign.pump.claimedBy,null);
  assert.deepEqual(resumed.players.map(p=>p.patches),[0,0]);
});

test("a missing seat pauses an in-flight case and both clients resume the same run", async (t) => {
  const {join, game} = await room(t, 1800);
  const sender = await join(), receiver = await join();
  game.enterSafehouse([...game.players.values()]);
  game.startRelay();
  game.enemies = [];
  game.stage = "deliver";
  game.cargo.ambushed = true;
  const at = game.now - 1.6;
  game.cargo.roller = {at, ready: false, from: {...ROLLER.loadAccess, y: .69, yaw: 0}};
  await receiver.get(m => m.campaign?.cargo?.roller?.at === at);
  await sender.close();
  const paused = await receiver.get(m => m.reconnect?.ids.includes(sender.seat.id));
  const frozen = await receiver.get(m => m.reconnect && m.now === paused.now);
  assert.deepEqual(frozen.campaign.cargo, paused.campaign.cargo);
  const back = await join(sender.seat.token);
  assert.equal(back.seat.id, sender.seat.id);
  for (const peer of [back, receiver]) {
    const advancing = await peer.get(m => !m.reconnect && m.campaign?.cargo?.x < paused.campaign.cargo.x);
    assert.equal(advancing.campaign.cargo.roller.at, at);
    assert.equal(advancing.campaign.cargo.carrier, null);
    assert.equal(advancing.campaign.cargo.roller.ready, false);
    assert.ok(!advancing.events.some(e => e.kind === "case-roller" && e.cue === "load"));
  }
});
