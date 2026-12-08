import { MathUtils, Vector3 } from "three/webgpu";

const gestures = {
  breaker: { duration: .55, contact: .17, release: .33 },
  door: { duration: .42, contact: .13, release: .23 },
  radio: { duration: Infinity, contact: .19, release: .46 },
};

export function createWeaponInteractions() {
  const point = new Vector3();
  let action = null;
  let elapsed = 0;

  function contact() {
    const callback = action.onContact;
    action.onContact = null;
    callback?.();
  }

  function cancel(commit = false) {
    if (commit && action && action.kind !== "radio") contact();
    action = null;
    elapsed = 0;
  }

  return {
    get active() { return action?.kind ?? null; },
    trigger(kind, target, onContact, direction = 1) {
      if (!Object.hasOwn(gestures, kind)) return false;
      cancel(true);
      action = { kind, target, onContact, direction };
      return true;
    },
    advance(dt, interrupted = false) {
      if (interrupted) cancel(true);
      if (!action) return null;
      elapsed += dt;
      const { duration, contact: touch, release } = gestures[action.kind];
      if (elapsed >= touch && action.kind !== "radio") contact();
      if (elapsed >= duration) {
        cancel();
        return null;
      }
      action.weight = elapsed < touch
        ? MathUtils.smoothstep(elapsed, 0, touch)
        : action.kind === "radio" ? 1 : 1 - MathUtils.smoothstep(elapsed, release, duration);
      action.stroke = MathUtils.smoothstep(elapsed, touch, release) * action.direction;
      action.point = typeof action.target === "function" ? action.target(point) : action.target;
      return action;
    },
    confirmRadioContact() {
      if (action?.kind === "radio" && elapsed >= gestures.radio.contact) contact();
    },
    cancel,
    reset: cancel,
  };
}
