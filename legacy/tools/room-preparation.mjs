// Loading observers never enter the Arena/Campaign, receive seat tokens, or
// reserve a slot. The private page tag only retires the observer on admission.
const tagPattern = /^latchlight-prep-[0-9a-f]{32}$/;
const heartbeatLimit = 15_000, sessionLimit = 180_000, perModeLimit = 8;
export const preparationMode = path => path === "/preparing/coop" ? "coop"
  : path === "/preparing/duel" ? "duel" : null;

export function roomPreparation(now = Date.now) {
  const pending = {coop:new Map(),duel:new Map()};
  const seated = {coop:new Set(),duel:new Set()};
  let nextSweep = 0;
  function expire() {
    const t = now();
    if (t<nextSweep) return;
    nextSweep=t+500;
    for (const room of Object.values(pending)) for (const [tag,entry] of room) {
      if (t<entry.until) continue;
      room.delete(tag);
      entry.socket.terminate();
    }
  }
  function observe(mode,socket) {
    const room=pending[mode], tag=socket.protocol;
    socket.on("error",()=>socket.terminate());
    expire();
    if (!tagPattern.test(tag) || room.has(tag) || [...seated[mode]].some(peer=>peer.protocol===tag)) {
      socket.close(1008);
      return;
    }
    if (room.size>=perModeLimit) { socket.close(1013); return; }
    const started=now();
    const entry={socket,phase:null,until:started+heartbeatLimit};
    room.set(tag,entry);
    function forget() {
      if (room.get(tag)===entry) room.delete(tag);
    }
    socket.once("close",forget);
    let received=0, windowAt=started;
    socket.on("message",(raw,binary)=>{
      if (room.get(tag)!==entry) return;
      const t=now();
      if (t>=entry.until) {forget();socket.terminate();return;}
      if (t-windowAt>=1000) {received=0;windowAt=t;}
      const phase=!binary && raw.length<=7 && raw.toString();
      if (++received>12 || (phase!=="loading" && phase!=="ready")) {
        forget();socket.close(1008);return;
      }
      // A single load can move forwards to ready once. A stalled tab cannot
      // keep either phase advertised after its bounded lease.
      if (entry.phase!=="ready") entry.phase=phase;
      entry.until=Math.min(t+heartbeatLimit,started+sessionLimit);
    });
  }
  function admit(mode,socket) {
    if (!tagPattern.test(socket.protocol)) return;
    const room=pending[mode], old=room.get(socket.protocol);
    if (old) {room.delete(socket.protocol);old.socket.close(1000);}
    const live=seated[mode];
    live.add(socket);
    socket.once("close",()=>live.delete(socket));
  }
  function phase(mode) {
    const t=now();
    let found;
    for (const entry of pending[mode].values()) {
      if (t>=entry.until || !entry.phase) continue;
      if (entry.phase==="ready") return "ready";
      found="loading";
    }
    return found;
  }
  function close() {
    for (const room of Object.values(pending)) {
      for (const entry of room.values()) entry.socket.terminate();
      room.clear();
    }
  }
  return {observe,admit,phase,expire,close};
}
