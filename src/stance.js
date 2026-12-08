// Standing and crouched dimensions of the inspection crew, measured from the floor.
export function eyeHeight(crouched) {
  return crouched ? 1.07 : 1.6;
}
export function crewHeight(crouched) {
  return crouched ? 1.24 : 1.78;
}

export function infectedHeight(id) {
  return 1.7 + (id % 3) * 0.065;
}

const evadeTime = .21;
const evadeCost = .39;

export function tacticalStance() {
  const stance = { stamina:1, focus:0, lean:0, dodge:0, side:0 };
  return Object.assign(stance, {
    evade(side, grounded, busy) {
      if (!grounded || busy || stance.stamina < evadeCost || stance.dodge > 0) return false;
      stance.stamina -= evadeCost;
      stance.dodge = evadeTime;
      stance.side = side < 0 ? -1 : 1;
      return true;
    },
    advance(dt, listening, side) {
      const before = stance.dodge;
      stance.dodge = Math.max(0, before - dt);
      stance.focus += ((listening && !before ? 1 : 0) - stance.focus) * (1 - Math.exp(-dt * 12));
      stance.lean += ((before ? 0 : side) - stance.lean) * (1 - Math.exp(-dt * 13));
      if (!before) stance.stamina = Math.min(1, stance.stamina + dt * .32);
      // An integrated decelerating step keeps the same distance at different refresh rates.
      return stance.side * .76 * (before ** 2 - stance.dodge ** 2) / evadeTime ** 2;
    },
    reset() {
      stance.stamina = 1;
      stance.focus = stance.lean = stance.dodge = stance.side = 0;
    },
  });
}

export function tacticalPace({crouch, aim, sprint, retreat, listening}) {
  const pace = crouch ? 1.02 : aim ? 1.35 : sprint && !retreat ? 3.55 : 2.28;
  return listening ? 0 : pace * (retreat ? .62 : 1);
}
