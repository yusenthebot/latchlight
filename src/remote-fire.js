// Keep a short interruption from playing several accepted reports on one screen frame.
export function shotCadence(onDiscard) {
  const pending = [];
  let lastPlayed = -Infinity, lastStamp = -Infinity;
  let lastFrame = null, lastHostTime = 0, catchupUntil = -Infinity, oldest = -Infinity;
  function observe(hostTime, now, continuous = true) {
    if (!continuous) {
      lastFrame = null;
      catchupUntil = -Infinity;
      return;
    }
    if (lastFrame !== null && hostTime >= lastHostTime) {
      const elapsed = now - lastFrame;
      const missing = elapsed - (hostTime - lastHostTime) * 1000;
      if (missing > 320) {
        // The first overdue packet may render before the remaining ordered packets arrive.
        oldest = lastHostTime + (elapsed - 320) / 1000;
        catchupUntil = now + 100;
      }
    } else catchupUntil = -Infinity;
    lastFrame = now;
    lastHostTime = hostTime;
  }
  function discard() {
    const {event} = pending.shift();
    onDiscard?.(event);
  }
  function clear() {
    while (pending.length) discard();
    lastPlayed = lastStamp = -Infinity;
  }
  function enqueue(event, stamp, now) {
    // Beyond this window the newest shot represents the current pose.
    if (now < catchupUntil && stamp < oldest) return;
    if (pending.length === 3) discard();
    pending.push({ event, stamp, received: now });
  }
  function take(now, hostTime) {
    while (pending.length && (now - pending[0].received > 320 ||
        hostTime - pending[0].stamp > 0.32)) discard();
    if (!pending.length) return null;
    const { event, stamp } = pending[0];
    // A little timing headroom lets a delayed burst catch up with a steady stream.
    const spacing = Math.min(240, Math.max(0, (stamp - lastStamp) * 900));
    if (now - lastPlayed < spacing) return null;
    pending.shift();
    lastStamp = stamp;
    lastPlayed = now;
    return event;
  }
  return { observe, clear, enqueue, take, contains: test => pending.some(p=>test(p.event)), get pendingCount() { return pending.length; } };
}

export { shotCadence as remoteFireCadence };
