// This temporary connection describes an open room page. Only the game socket
// can claim a seat. Share the page tag with that socket while switching over.
export function createArrivalPresence(env = globalThis) {
  let tag, mode, phase, connection, pulse, expiry, retry;
  let away = false, retryDelay = 1000, deadline = 0;
  function disconnect() {
    env.clearTimeout(retry);
    retry = undefined;
    env.clearInterval(pulse);
    pulse = undefined;
    const previous = connection;
    connection = null;
    if (previous && previous.readyState < 2) previous.close();
  }
  function finish() {
    const protocol = tag;
    tag = mode = phase = undefined;
    env.clearTimeout(expiry);
    disconnect();
    env.removeEventListener("pagehide", hide);
    env.removeEventListener("online", resume);
    env.removeEventListener("pageshow", restore);
    return protocol;
  }
  function sendPhase() {
    if (connection?.readyState === 1) connection.send(phase);
  }
  function open() {
    const url = new URL("/preparing/" + mode, env.location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const ws = new env.WebSocket(url.href, tag);
    connection = ws;
    ws.onopen = () => {
      if (connection !== ws) return;
      sendPhase();
      pulse = env.setInterval(sendPhase, 4000);
    };
    ws.onclose = (event) => {
      if (connection !== ws) return;
      env.clearInterval(pulse);
      connection = null;
      if (event?.code === 1000 || event?.code === 1008 || event?.code === 1013) {
        finish();
      } else if (tag && !away) {
        retry = env.setTimeout(resume, retryDelay);
        retryDelay = Math.min(12000, retryDelay * 2);
      }
    };
  }
  function hide() {
    away = true;
    disconnect();
  }
  function resume() {
    if (!tag || away || connection) return;
    if (Date.now() >= deadline) { finish(); return; }
    env.clearTimeout(retry);
    retry = undefined;
    try { open(); } catch { finish(); }
  }
  function restore(event) {
    if (event.persisted) { away = false; resume(); }
  }
  function begin(selectedMode) {
    finish();
    if (selectedMode !== "coop" && selectedMode !== "duel") return;
    try {
      const bytes = env.crypto.getRandomValues(new Uint8Array(16));
      tag = "latchlight-prep-" + Array.from(bytes, byte => byte.toString(16).padStart(2,"0")).join("");
      mode = selectedMode;
      phase = "loading";
      away = false;
      retryDelay = 1000;
      deadline = Date.now() + 180000;
      open();
      expiry = env.setTimeout(finish, 180000);
      env.addEventListener("pagehide", hide);
      env.addEventListener("online", resume);
      env.addEventListener("pageshow", restore);
    } catch {
      // Presence is optional on a browser that cannot announce its arrival.
      finish();
    }
  }
  function ready() {
    if (!tag || phase === "ready") return;
    phase = "ready";
    resume();
    sendPhase();
  }
  return {begin, ready, finish};
}
export const roomArrival = createArrivalPresence();
