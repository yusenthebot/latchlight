const bufferWindow = .09;
const bufferLimit = 4;

// Mouse and keyboard share one latch. All times are on the capped play clock.
export function createSoloTrigger() {
  const held = new Set(), edges = [];
  let automatic = false, blocked = false, sequence = 0;
  let state = "ready", until = 0, nextShot = 0, repeatingLast = false;
  function inhibit() {
    blocked = held.size > 0;
    edges.length = 0;
    repeatingLast = false;
  }
  return {
    get automatic() { return automatic; },
    get state() { return state; },
    get remainingUntil() { return until; },
    press(source, time = 0) {
      const edge = !held.size;
      held.add(source);
      if (state !== "ready" && state !== "fire") {
        blocked = true;
        return false;
      }
      if (!edge || blocked) return false;
      if (edges.length < bufferLimit) edges.push({ id: ++sequence, time });
      return true;
    },
    release(source) {
      held.delete(source);
      if (!held.size) blocked = repeatingLast = false;
    },
    repeating(capable) { return capable && automatic && held.size > 0 && !blocked; },
    inhibit,
    transition(next, time, duration = 0) {
      inhibit();
      state = next;
      until = time + duration;
    },
    advance(time) {
      const expired = state !== "ready" && state !== "radio" && time >= until;
      if (!expired) return null;
      const completed = state;
      state = "ready";
      return completed;
    },
    take(time, interval, capable) {
      while (edges.length && time - edges[0].time > bufferWindow) edges.shift();
      if (state !== "ready" || time + 1e-8 < nextShot) return false;
      const repeating = this.repeating(capable);
      if (!edges.length && !repeating) return false;
      edges.shift();
      // Preserve phase across frame jitter with at most one emission per tick.
      const due = repeatingLast && repeating ? Math.max(nextShot,time-interval*.45) : time;
      nextShot = due + interval;
      repeatingLast = repeating;
      state = "fire";
      until = time;
      return true;
    },
    toggle() {
      automatic = !automatic;
      inhibit();
    },
    clear() {
      held.clear();
      inhibit();
    },
    reset() {
      this.clear();
      automatic = false;
      sequence = 0;
      state = "ready";
      until = nextShot = 0;
    },
  };
}
