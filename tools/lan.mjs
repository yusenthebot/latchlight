import { objectiveKey } from "../src/campaign-objective.js";
import { releasePumpControls } from "../src/pump-relief.js";
import { releasePress } from "../src/dispatch.js";
import { randomUUID } from "node:crypto";
import { networkInterfaces, hostname } from "node:os";
import { WebSocketServer, WebSocket } from "ws";
import { Campaign } from "./campaign.mjs";
import { activePartnerHold, orderPartner } from "./partner-orders.mjs";
import { drivePartner } from "./crew-partner.mjs";
import { clearCasePass } from "../src/case-pass.js";
import { Arena } from "./arena.mjs";
import { preparationMode, roomPreparation } from "./room-preparation.mjs";

export function interfaces() {
  return Object.entries(networkInterfaces())
    .flatMap(([name, rows]) =>
      rows
        .filter(
          (row) =>
            row.family === "IPv4" &&
            !row.internal &&
            !/^(utun|tun|wg|tailscale|docker|veth)/i.test(name) &&
            /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(
              row.address,
            ),
        )
        .map((row) => ({ name, ip: row.address, mask: row.netmask })),
    )
    .sort(
      (a, b) =>
        Number(!/^en\d+$/.test(a.name)) - Number(!/^en\d+$/.test(b.name)),
    );
}
function ipv4(value) {
  return value.split(".").reduce((n, octet) => (n << 8) | Number(octet), 0);
}
export function localPeer(address) {
  const ip = (address || "").replace(/^::ffff:/, "");
  if (ip === "127.0.0.1" || ip === "::1") return true;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return false;
  return interfaces().some(
    (i) => (ipv4(ip) & ipv4(i.mask)) === (ipv4(i.ip) & ipv4(i.mask)),
  );
}
export function allowedHost(header, port) {
  try {
    const host = new URL("http://" + header);
    return (
      Number(host.port || 80) === port &&
      [
        "localhost",
        "127.0.0.1",
        hostname().toLowerCase(),
        ...interfaces().map((i) => i.ip),
      ].includes(host.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}
export function attachRoom(
  server,
  port,
  { graceMs = 60000, store = null, build = null } = {},
) {
  const rooms = new Map([
    ["/duel", new Arena()],
    ["/coop", new Campaign(store)],
  ]);
  const ws = new WebSocketServer({
    noServer: true,
    maxPayload: 1024,
    perMessageDeflate: false,
  });
  const peers = new Map();
  const preparation=roomPreparation();
  server.on("upgrade", (req, socket, head) => {
    const preparing=preparationMode(req.url);
    if (
      !localPeer(req.socket.remoteAddress) ||
      (!rooms.has(req.url) && !preparing) ||
      !allowedHost(req.headers.host, port) ||
      req.headers.origin !== "http://" + req.headers.host
    ) {
      socket.destroy();
      return;
    }
    ws.handleUpgrade(req,socket,head,client=>{
      if (preparing) preparation.observe(preparing,client);
      else ws.emit("connection",client,rooms.get(req.url));
    });
  });
  const coop = rooms.get("/coop"),
    seats = new Map();
  let trial = null;
  let companion = null;
  let partnerEnabled = false;
  const missing = () => [...seats.values()].filter((seat) => seat.until);
  function graceSeconds(absent) {
    return Math.max(0, Math.ceil((Math.min(...absent.map((r) => r.until)) - Date.now()) / 1000));
  }
  function status() {
    const absent = missing();
    const campaignBrief = coop.lobbyBrief();
    const coopPhase=seats.size<2 && !absent.length ? preparation.phase("coop") : undefined;
    const duelPhase=rooms.get("/duel").players.size<2 ? preparation.phase("duel") : undefined;
    return {
      occupied: { coop: seats.size, duel: rooms.get("/duel").players.size },
      ...(coopPhase || duelPhase ? {preparing:{
        ...(coopPhase && {coop:coopPhase}),...(duelPhase && {duel:duelPhase}),
      }} : {}),
      campaignBrief,
      campaignStage: campaignBrief.liveChapter ? objectiveKey(coop) : null,
      companion: companion?.id ?? null,
      reconnect: absent.length ? { count: absent.length, seconds: graceSeconds(absent) } : null,
    };
  }
  function clearControls(player) {
    clearCasePass(coop.cargo);
    player.partnerHold = null;
    player.input = { dx: 0, dz: 0 };
    player.vx = player.vz = 0;
    player.useLatch = false;
    player.looting = player.patching = player.fieldPatching = 0;
    coop.votes.delete(player.id);
    coop.yardVotes.delete(player.id);
    if (coop.stage === "departure" && coop.saveChoices[player.id] !== null) {
      coop.saveChoices[player.id] = null;
      coop.saveRevision++;
    }
  }
  function release(seat) {
    seats.delete(seat.player.id);
    // A human may still own a disconnected seat. Keep that run frozen until
    // they return or their personal reservation expires.
    if (partnerEnabled && seats.size) {
      companion = seat.player;
      clearControls(companion);
      return;
    }
    if (companion) coop.remove(companion);
    companion = null;
    partnerEnabled = false;
    coop.remove(seat.player);
  }
  function releaseAbsent() {
    for (const seat of missing()) release(seat);
  }
  function broadcast(arena) {
    const frame = arena.snapshot(),
      absent = arena === coop ? missing() : [];
    if (arena.players.size===1 && !absent.length) {
      const phase=preparation.phase(arena===coop?"coop":"duel");
      if (phase) frame.preparing=phase;
    }
    if (arena === coop) {
      frame.companion = companion?.id ?? null;
      frame.partnerHold = activePartnerHold(coop, companion, !absent.length);
      frame.reconnect = absent.length
        ? {
            ids: absent.map((r) => r.player.id),
            seconds: graceSeconds(absent),
          }
        : null;
    }
    const live = JSON.stringify(frame);
    for (const [s, room] of peers) {
      if (room !== arena || s.readyState !== WebSocket.OPEN) continue;
      const restore = arena === coop && s.revision !== coop.damageRevision;
      if (!restore && s.viewProbe === undefined) {
        s.send(live);
        continue;
      }
      const personal = { ...frame };
      if (restore) {
        s.revision = coop.damageRevision;
        const current = new Set(frame.events.map((e) => e.eid));
        personal.restoreDamage = coop.damageHistory.filter(e => !current.has(e.eid));
      }
      if (s.viewProbe !== undefined) {
        personal.viewProbe = s.viewProbe;
        delete s.viewProbe;
      }
      s.send(JSON.stringify(personal));
    }
  }
  function expire() {
    if (missing().some((r) => r.until <= Date.now())) {
      if (partnerEnabled) {
        for (const seat of missing()) if (seat.until <= Date.now()) release(seat);
      } else releaseAbsent();
      broadcast(coop);
    }
  }
  ws.on("connection", (s, arena) => {
    const cooperative = arena === coop;
    let player = null,
      seat = null,
      messages = 0,
      windowAt = Date.now(),
      hello;
    function reject(type) {
      s.send(JSON.stringify({ type }));
      s.close(1000, type);
    }
    function bind(token, attempt) {
      clearTimeout(hello);
      expire();
      if (cooperative && token !== undefined) {
        seat = [...seats.values()].find((r) => r.token === token);
        if (!seat) return reject("expired");
        if (seat.socket) return reject("busy");
        player = seat.player;
        seat.until = 0;
        seat.socket = s;
      } else {
        if (cooperative && !seats.size) trial = randomUUID();
        if (cooperative && companion) {
          // A disconnected human's reservation freezes the whole run.
          if (missing().length) return reject("full");
          player = companion;
          companion = null;
          clearControls(player);
        } else player = arena.add();
        if (!player) return reject("full");
        if (cooperative) {
          seat = { player, socket: s, until: 0, token: randomUUID() };
          seats.set(player.id, seat);
        }
      }
      if (cooperative) {
        seat.binding = (seat.binding ?? 0) + 1;
        seat.attempt = attempt;
      }
      peers.set(s, arena);
      preparation.admit(cooperative?"coop":"duel",s);
      s.send(
        JSON.stringify({
          type: "seat",
          id: player.id,
          ...(cooperative
            ? {
                trial, build, companion: companion?.id ?? null,
                token: seat.token,
                binding: seat.binding,
                seq: player.seq,
                graceMs,
              }
            : {}),
        }),
      );
      broadcast(arena);
    }
    s.unansweredPings = 0;
    if (cooperative) hello = setTimeout(() => s.close(1008), 5000);
    else bind();
    s.on("message", (raw, binary) => {
      if (s.readyState !== WebSocket.OPEN) return;
      if (binary) return s.close(1003);
      if (Date.now() - windowAt > 1000) {
        windowAt = Date.now();
        messages = 0;
      }
      if (++messages > 180) return s.close(1008);
      try {
        const m = JSON.parse(raw);
        if (!player) {
          if (
            cooperative &&
            m?.kind === "leave" &&
            typeof m.token === "string"
          ) {
            clearTimeout(hello);
            const old = [...seats.values()].find((r) => r.token === m.token);
            if (
              old &&
              old.binding !== m.binding &&
              !(old.attempt && old.attempt === m.attempt)
            ) {
              reject("superseded");
              return;
            }
            if (old?.socket) {
              reject("busy");
              return;
            }
            if (old) {
              release(old);
              if (!partnerEnabled) releaseAbsent();
              broadcast(coop);
            }
            reject("left");
          } else if (
            cooperative &&
            m?.kind === "join" &&
            (m.token === undefined || typeof m.token === "string") &&
            (m.attempt === undefined ||
              (typeof m.attempt === "string" &&
                /^[a-f0-9]{32}$/.test(m.attempt)))
          )
            bind(m.token, m.attempt);
          else s.close(1003);
        } else if (cooperative && seat.socket === s && m?.kind === "add-partner") {
          if (coop.stage === "waiting" && coop.players.size === 1 && !missing().length &&
              m.life === player.life && Number.isSafeInteger(m.seq) && m.seq > player.seq) {
            player.seq = m.seq;
            companion = coop.add();
            partnerEnabled = true;
            broadcast(coop);
          }
        } else if (cooperative && seat.socket === s && m?.kind === "partner-order") {
          if (!missing().length && orderPartner(coop, player, companion, m)) broadcast(coop);
        } else if (cooperative && seat.socket === s && m?.kind === "sync-view") {
          if (Number.isSafeInteger(m.probe) && m.probe > 0) s.viewProbe = m.probe;
        } else if (!cooperative || (seat.socket === s && !missing().length))
          arena.command(player, m);
      } catch {
        s.close(1003);
      }
    });
    s.on("pong", () => (s.unansweredPings = 0));
    s.on("error", () => s.terminate());
    s.on("close", (code) => {
      clearTimeout(hello);
      peers.delete(s);
      if (!player) return;
      if (cooperative) {
        if (seat?.socket !== s) return;
        seat.socket = null;
        if (companion) companion.partnerHold = null;
        if (code === 4001 || coop.players.size < 2) {
          release(seat);
          if (!partnerEnabled) releaseAbsent();
        } else {
          seat.until = Date.now() + graceMs;
          if (coop.stage === "won" || coop.stage === "lost") {
            coop.votes.delete(player.id);
            coop.yardVotes.delete(player.id);
          }
          for (const p of coop.players.values()) {
            p.input = { dx: 0, dz: 0 };
            p.vx = p.vz = 0;
            p.aid = p.looting = p.patching = p.fieldPatching = 0;
          }
          coop.starterSeat = null;
          releasePumpControls(coop.pump);
          clearCasePass(coop.cargo);
          releasePress(coop.cargo?.dispatch);
          if (coop.stage === "search" || coop.stage === "deliver")
            coop.progress = 0;
          if (coop.cargo) coop.cargo.operating = coop.cargo.docking = false;
        }
      } else arena.remove(player);
      broadcast(arena);
    });
  });
  const tick = setInterval(() => {
    preparation.expire();
    expire();
    for (const arena of rooms.values())
      if (arena.players.size) {
        if (arena !== coop || !missing().length) {
          if (arena === coop && companion) {
            activePartnerHold(coop, companion);
            drivePartner(coop, companion, coop.players.get(1 - companion.id), 1 / 30);
          }
          arena.tick(1 / 30);
        }
        broadcast(arena);
      }
  }, 1000 / 30);
  // Count probes that were actually sent. A host waking from sleep should give
  // its peers a chance to answer before declaring their seats disconnected.
  function heartbeat(room, intervalMs, unansweredLimit) {
    const timer = setInterval(() => {
      for (const [socket, arena] of peers) {
        if (arena !== room || socket.readyState !== WebSocket.OPEN) continue;
        if (socket.unansweredPings >= unansweredLimit) socket.terminate();
        else {
          socket.unansweredPings++;
          socket.ping();
        }
      }
    }, intervalMs);
    return timer.unref();
  }
  const coopHeartbeat = heartbeat(coop, 800, 3);
  const duelHeartbeat = heartbeat(rooms.get("/duel"), 6000, 1);
  tick.unref();
  server.on("close", () => {
    preparation.close();
    clearInterval(tick);
    clearInterval(coopHeartbeat);
    clearInterval(duelHeartbeat);
    ws.close();
  });
  return { rooms, status };
}
