// Analytic damped spring: returns to rest consistently at different refresh rates.
export function spring(frequency, decay) {
  let value = 0,
    velocity = 0;
  return {
    get value() {
      return value;
    },
    impulse(amount) {
      velocity = Math.max(-100, Math.min(100, velocity + amount));
    },
    advance(dt) {
      const angle = frequency * dt,
        c = Math.cos(angle),
        s = Math.sin(angle),
        e = Math.exp(-decay * dt);
      const b = (velocity + decay * value) / frequency;
      velocity =
        e *
        ((b * frequency - decay * value) * c -
          (value * frequency + decay * b) * s);
      value = e * (value * c + b * s);
    },
    reset() {
      value = velocity = 0;
    },
  };
}

// Called once by the accepted local shot, before scene queries or visual effects.
export function kickShot(shoulder, chest, roll, slot, aim, quarters = false) {
  const force = (aim ? 0.82 : 1) * (slot ? 1 : 0.88);
  shoulder.impulse((quarters ? 57 : 46) * force);
  chest.impulse((quarters ? 24 : 27) * force);
  roll.impulse((Math.random() - 0.55) * (quarters ? 16 : 17) * force);
}

export function presentShot(audio, rig, shoulder, chest, roll, slot, aim, source) {
  audio.report(slot,source);
  kickShot(shoulder, chest, roll, slot, aim);
  rig.shoot();
}

export function feelSwipe(layer, chest, roll, fromYaw, cameraYaw) {
  const angle = fromYaw - cameraYaw;
  const side = Math.sin(angle), front = -Math.cos(angle);
  layer.dataset.swipe = "";
  layer.style.setProperty("--contact-x", (50 + 49 * side).toFixed(1) + "%");
  layer.style.setProperty("--contact-y", (50 - 49 * front).toFixed(1) + "%");
  chest.impulse(-8 * front);
  roll.impulse(17 * side);
  return side;
}
