import { deathBlendSeconds } from "./infected-state.js";

// Cross-fades live on the room clock. Source clips keep the speed and weight
// they had at the switch, including when a second switch interrupts the first.
export function infectedClips(actions) {
  const entries = Object.entries(actions);
  let active = null;
  function reset() {
    active = null;
    // Quaternion accumulation depends on layer order when three clips overlap.
    for (const [, action] of entries) {
      action.reset().setEffectiveWeight(0).play();
      action.enabled = false;
    }
  }
  function start(to, at, immediate) {
    const from = [];
    if (!immediate) {
      for (const [key, action] of entries) {
        const weight = action.getEffectiveWeight();
        if (action.enabled && weight > 0)
          from.push({key, time:action.time, rate:action.timeScale, weight});
      }
    }
    active = from.length ? {at, duration:to === "death" ? deathBlendSeconds : .16, to, from} : null;
  }
  function sample(key, now, received) {
    if (received !== undefined) active = received;
    // An older packet can still be on display after its transition finishes.
    if (active && (active.to !== key || now >= active.at + active.duration)) active = null;
    const age = active ? Math.max(0, now - active.at) : 0;
    const mix = active ? Math.min(1, age / active.duration) : 1;
    for (const [name, action] of entries) {
      const layer = active?.from.find(source => source.key === name);
      const target = name === key;
      const weight = (target ? mix : 0) + (layer?.weight ?? 0) * (1 - mix);
      action.enabled = target || weight > 0;
      action.setEffectiveWeight(weight);
      if (!target && layer && weight > 0) {
        const duration = action.getClip().duration;
        const time = layer.time + age * layer.rate;
        action.time = name === "attack" || name === "death"
          ? Math.min(duration, time) : time % duration;
        action.timeScale = layer.rate;
        // The outgoing time above already includes this frame or seek.
        action.paused = true;
      }
    }
  }
  return {reset, start, sample, get active() { return active; }};
}
