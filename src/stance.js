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

export function locomotion() {
  const velocity = { x: 0, z: 0 };
  const displacement = { x: 0, z: 0 };
  function reset() {
    velocity.x = velocity.z = displacement.x = displacement.z = 0;
  }
  function advance(x, z, dt, friction = .8, grounded = true, bracing = false) {
    const grip = Math.max(.35, Math.min(1, friction));
    const driving = x*x + z*z > .0001;
    const rate = !grounded ? 2.2 : (bracing ? 34 : driving ? 17 : 22) * grip;
    const change = -Math.expm1(-rate*dt);
    // Integrate the response over the tick so short inputs cover the same
    // distance at different render rates.
    displacement.x = x*dt + (velocity.x-x)*change/rate;
    displacement.z = z*dt + (velocity.z-z)*change/rate;
    velocity.x += (x-velocity.x)*change;
    velocity.z += (z-velocity.z)*change;
    return displacement;
  }
  function constrain(actualX, actualZ) {
    if (Math.abs(actualX-displacement.x) > .0001) velocity.x=0;
    if (Math.abs(actualZ-displacement.z) > .0001) velocity.z=0;
  }
  return { velocity, reset, advance, constrain };
}
