import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { interfaces } from "../tools/lan.mjs";
import { once } from "node:events";
import { bindRoom } from "../tools/room-port.mjs";

function service(health) {
  const id = randomUUID();
  return http.createServer((req, res) => {
    res.setHeader("X-Latchlight-Room", id);
    res.end(health);
  });
}
const close = (server) => new Promise((resolve) => server.close(resolve));
test("an existing game stays discoverable after its original port conflict disappears", async (t) => {
  const previous = service("older-room"),
    current = service("current-room"),
    next = service("current-room");
  t.after(async () => {
    for (const s of [previous, current, next]) if (s.listening) await close(s);
  });
  previous.listen(0, "127.0.0.1");
  await once(previous, "listening");
  const port = previous.address().port;
  const options = {
    firstPort: port,
    lastPort: Math.min(port + 9, 65535),
    health: "current-room",
    host: "0.0.0.0",
    addresses: [],
  };
  const first = await bindRoom(current, options);
  assert.ok(first.port > port && !first.reused);
  assert.equal(
    await (await fetch("http://127.0.0.1:" + port + "/health")).text(),
    "older-room",
  );
  await close(previous);
  const second = await bindRoom(next, options);
  assert.deepEqual(second, { port: first.port, reused: true });
  assert.equal(next.listening, false);
});

test(
  "a different room shadowing the LAN address makes a loopback match unsafe to reuse",
  { skip: process.platform !== "darwin" || !interfaces().length },
  async (t) => {
    const first = service("game"),
      shadow = service("game"),
      fresh = service("game");
    t.after(async () => {
      for (const s of [shadow, first, fresh]) if (s.listening) await close(s);
    });
    first.listen(0, "0.0.0.0");
    await once(first, "listening");
    const port = first.address().port,
      ip = interfaces()[0].ip;
    shadow.listen(port, ip);
    await once(shadow, "listening");
    const next = await bindRoom(fresh, {
      firstPort: port,
      lastPort: Math.min(65535, port + 9),
      health: "game",
      host: "0.0.0.0",
      addresses: [ip],
    });
    assert.ok(!next.reused && next.port > port);
  },
);
