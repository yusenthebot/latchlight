import { once } from "node:events";
import { createServer as createSocketServer } from "node:net";
async function portState(candidate, health, ip = "127.0.0.1") {
  try {
    const response = await fetch("http://" + ip + ":" + candidate + "/health", {
      signal: AbortSignal.timeout(900),
      redirect: "manual",
    });
    if (
      response.ok &&
      response.headers.get("content-length") === String(health.length)
    ) {
      const instance = response.headers.get("x-latchlight-room");
      return instance && (await response.text()) === health
        ? { instance }
        : "occupied";
    }
    await response.body?.cancel();
    return "occupied";
  } catch (error) {
    return error.cause?.code === "ECONNREFUSED" ? "free" : "occupied";
  }
}
async function interfaceAvailable(ip, candidate) {
  // Test the local bind without sending packets through a network adapter.
  const probe = createSocketServer();
  try {
    const ready = once(probe, "listening");
    probe.listen(candidate, ip);
    await ready;
    await new Promise((resolve) => probe.close(resolve));
    return true;
  } catch (error) {
    if (error.code === "EADDRINUSE") return false;
    throw error;
  }
}

export async function bindRoom(
  server,
  { firstPort, lastPort, host, addresses, health },
) {
  const candidates = Array.from(
    { length: lastPort - firstPort + 1 },
    (_, i) => firstPort + i,
  );
  async function probe(port) {
    const local = await portState(port, health);
    if (typeof local === "string") return local;
    const links = await Promise.all(
      addresses.map((ip) => portState(port, health, ip)),
    );
    return links.every((link) => link.instance === local.instance)
      ? "same"
      : "occupied";
  }
  const states = await Promise.all(candidates.map(probe));
  const index = states.indexOf("same");
  if (index >= 0) return { port: candidates[index], reused: true };
  for (const [i, port] of candidates.entries()) {
    if (states[i] !== "free") continue;
    const available = await Promise.all(
      addresses.map((ip) => interfaceAvailable(ip, port)),
    );
    // Allow a concurrent launch to finish its temporary interface reservations.
    if (available.includes(false))
      await new Promise((resolve) => setTimeout(resolve, 140));
    const latest = await probe(port);
    if (latest === "same") return { port, reused: true };
    if (latest !== "free" || available.includes(false)) continue;
    try {
      const ready = once(server, "listening");
      server.listen(port, host);
      await ready;
      return { port, reused: false };
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
      if ((await probe(port)) === "same") return { port, reused: true };
    }
  }
  const range = firstPort === lastPort ? firstPort : firstPort + "–" + lastPort;
  throw Error("端口 " + range + " 已被其他服务占用。");
}
