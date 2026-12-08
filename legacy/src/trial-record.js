// A local, bounded history for one tab's cooperative playtest. Times in both files can
// be aligned using the public session id and the server clock while both seats are online.
const storageKey = "latchlight-coop-trial-v1";
const limit = 360;
const round = n => Math.round(n * 100) / 100;

export function trialRecord(storage, clock = Date.now) {
  let data = null, previous = null, interval = null, stateKey = "", graphics = null, tracking = false;
  try {
    const raw = storage?.getItem(storageKey);
    if (raw && raw.length < 400000) {
      const saved = JSON.parse(raw);
      if (saved.version === 1 && Number.isFinite(saved.startedAt) && Array.isArray(saved.events)
        && Array.isArray(saved.windows) && Number.isInteger(saved.omittedEvents) && Number.isInteger(saved.omittedWindows))
        data = saved;
    }
  } catch { /* Storage is optional. */ }
  function persist() {
    if (!data) return;
    try { storage?.setItem(storageKey, JSON.stringify(data)); }
    catch { /* The open tab can still export. */ }
  }
  const elapsed = () => Math.max(0, clock() - data.startedAt);
  function append(list, row, omitted) {
    if (list.length >= limit) { list.shift(); data[omitted]++; }
    list.push(row);
  }
  function flush() {
    if (!interval) return;
    const { frames, durationMs, longestMs, over50, fromMs, fromServer } = interval;
    append(data.windows, {
      fromMs, untilMs: interval.untilMs, fromServer, untilServer: interval.untilServer,
      ...interval.context, frames, durationMs: round(durationMs), fps: round(1000 * frames / durationMs),
      longestMs: round(longestMs), over50,
      ...(interval.longestFrame && {longestFrame: interval.longestFrame}),
    }, "omittedWindows");
    interval = null;
  }
  function cut() { flush(); previous = null; }
  let attemptAt = 0, link = "未连接";
  function event(kind, detail, continuous = false) {
    if (!data || !tracking) return;
    if (!continuous) cut();
    append(data.events, {atMs: elapsed(), serverSeconds: data.serverSeconds, kind, link, ...data.state, ...detail}, "omittedEvents");
    persist();
  }
  function fresh() {
    previous = interval = null;
    stateKey = "";
    data = { version:1, startedAt:clock(), session:null, build:null, seat:null, graphics,
      serverSeconds:null, state:null, events:[], windows:[], omittedEvents:0, omittedWindows:0 };
  }
  function connect(resuming, monoMs = performance.now()) {
    if (!data || !resuming) fresh();
    tracking = true;
    link = "连接中"; attemptAt = monoMs;
    event(resuming ? "尝试重连" : "连接房间");
  }
  function seat(message, resuming, pageLoadMs, readyMs) {
    if (!data || (data.session && data.session !== message.trial)) fresh();
    data.session = message.trial ?? null;
    data.build = message.build ?? null;
    data.seat = message.id;
    data.firstPageToSeatMs ??= Math.round(pageLoadMs);
    data.latestPageReadyMs = Math.round(readyMs);
    data.firstPageReadyMs ??= data.latestPageReadyMs;
    if (graphics) data.graphics = graphics;
    link = "已连接";
    event(resuming ? "恢复席位" : "取得席位", {handshakeMs: Math.max(0, Math.round(pageLoadMs-attemptAt))});
  }
  function frameState(now, chapter, epoch, stage, area, selfAlive, peerAlive, connection) {
    if (!data) return;
    data.serverSeconds = round(now);
    const key = [chapter,epoch,stage,area,selfAlive,peerAlive,connection].join("|");
    if (key === stateKey) return;
    stateKey = key;
    data.state = { chapter, epoch, stage, area, selfAlive, peerAlive, serverConnection:connection };
    event("现场变化", undefined, connection === "双人在线");
  }
  function display(backend, preset, width, height) {
    if (graphics && graphics.backend === backend && graphics.preset === preset &&
      graphics.width === width && graphics.height === height) return;
    graphics = {backend,preset,width,height};
    if (tracking && data && data.session && stateKey) { data.graphics = graphics; event("画面设置变化", undefined, true); }
  }
  let previousState, previousGraphics, previousServer, previousElapsed;
  function render(now, playing) {
    if (!playing || !data?.state || !graphics) {
      if (previous !== null) cut();
      return;
    }
    const untilMs = elapsed();
    if (previous !== null && now > previous) {
      // Attribute the full interval to the preceding drawn frame, even across a doorway.
      const dt = now - previous;
      if (interval && (interval.state !== previousState || interval.graphics !== previousGraphics)) flush();
      if (!interval) interval = {fromMs:previousElapsed, fromServer:previousServer,
        state:previousState, graphics:previousGraphics, context:{...previousState, ...previousGraphics},
        frames:0, longestMs:0, durationMs:0, over50:0};
      interval.frames++;
      interval.durationMs += dt;
      if (dt > interval.longestMs) {
        interval.longestMs = dt;
        if (dt > 50) interval.longestFrame = {
          atMs: previousElapsed, fromServer: previousServer, untilServer: data.serverSeconds,
        };
      }
      if (dt > 50) interval.over50++;
      interval.untilMs = untilMs;
      interval.untilServer = data.serverSeconds;
      if (interval.durationMs >= 10000) { flush(); persist(); }
    }
    previous = now;
    previousElapsed = untilMs;
    previousState = data.state;
    previousGraphics = graphics;
    previousServer = data.serverSeconds;
  }
  function snapshot() {
    cut(); persist();
    return data && { ...data, exportedAt: new Date(clock()).toISOString() };
  }
  function disconnect() { link = "已断开"; event("连接断开"); }
  function leave() { link = "已离房"; event("主动离房"); tracking = false; }
  return {connect, seat, leave, disconnect, event, frameState, display, render, snapshot, get available() {return !!data;}};
}

export function downloadTrial(record) {
  const data = record.snapshot();
  if (!data) return;
  const blob = new Blob([JSON.stringify(data,null,2)+"\n"], {type:"application/json"});
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = "Latchlight-" + (data.session?.slice(0,8) || "未入房") + "-" +
    (data.seat === null ? "本机" : (data.seat+1)+"号") + "-试玩记录.json";
  document.body.append(link);
  link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
