// A browser that is offline cannot deliver a close frame. Retry the authenticated
// release independently of the next game connection, until the host's seat expires.
export function pendingExit(url) {
  const key = "latchlight-squad-leave";
  let request = null,
    timer,
    active = false;
  try {
    request = JSON.parse(sessionStorage.getItem(key));
  } catch {
    /* Storage is optional. */
  }
  function save(value) {
    request = value;
    try {
      if (value) sessionStorage.setItem(key, JSON.stringify(value));
      else sessionStorage.removeItem(key);
    } catch {
      /* Keep the in-memory request. */
    }
  }
  function flush() {
    clearTimeout(timer);
    if (!request || active) return;
    if (Date.now() >= request.until) {
      save(null);
      return;
    }
    if (!navigator.onLine) {
      timer = setTimeout(flush, 1500);
      return;
    }
    const leaving = request,
      s = new WebSocket(url);
    active = true;
    const timeout = setTimeout(() => s.close(), 3500);
    s.onopen = () =>
      s.send(
        JSON.stringify({
          kind: "leave",
          token: leaving.token,
          attempt: leaving.attempt,
          binding: leaving.binding,
        }),
      );
    s.onmessage = (e) => {
      if (
        ["left", "superseded"].includes(JSON.parse(e.data).type) &&
        request === leaving
      )
        save(null);
    };
    s.onclose = () => {
      clearTimeout(timeout);
      active = false;
      if (request) timer = setTimeout(flush, 1000);
    };
  }
  addEventListener("online", flush);
  flush();
  return (token, binding, attempt, ms) => {
    if (token) {
      save({ token, binding, attempt, until: Date.now() + ms });
      timer = setTimeout(flush, 100);
    }
  };
}
