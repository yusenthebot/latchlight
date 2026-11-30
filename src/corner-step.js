// A pursuit turn is a single loaded step. The host takes the ankle position from
// the animated skeleton and both clients use that same point during the plant.
import { MathUtils } from "three/webgpu";

export const cornerSeconds = .25;

export function cornerStep(feet) {
  let previousYaw, previousX, previousZ, clock, nextPlant, current, previousPivotSide, turnAt;
  function reset() {
    previousYaw = previousPivotSide = turnAt = undefined;
    clock = nextPlant = 0;
    current = null;
  }
  reset();
  function sample(dt, state, root, allowed) {
    clock = state.poseTime ?? clock + dt;
    const yaw = root.rotation.y, {x,z} = root.position;
    const turn = yaw - previousYaw;
    const rate = dt > 0 ? Math.atan2(Math.sin(turn), Math.cos(turn)) / dt : 0;
    const continuous = previousYaw !== undefined && dt > 0 && dt <= .12 &&
      Math.hypot(x-previousX,z-previousZ) < .42;
    previousYaw = yaw;
    previousX = x;
    previousZ = z;
    if (!allowed) { current = null; previousPivotSide = turnAt = undefined; return null; }
    const moving = !state.attacking && state.speed > .12;
    const pivoting = state.turningToSwipe && !state.attacking && !moving;
    if (!pivoting) previousPivotSide = turnAt = undefined;
    if (state.corner !== undefined) {
      current = state.corner;
    } else {
      if (current && (clock-current.at >= cornerSeconds ||
          clock-current.releaseAt >= .11 || state.hydrate)) current = null;
      const reversed = current?.pivot && continuous && rate * current.bend < -1.65;
      if (current && (reversed || !(current.pivot ? pivoting : moving)) && current.releaseAt === undefined) {
        current = {...current, releaseAt:clock};
        if (reversed) { nextPlant = clock + .11; turnAt = undefined; }
      }
      if (!current && (pivoting || moving) && continuous && !state.hydrate && clock >= nextPlant &&
          Math.abs(rate) > 1.65 && (pivoting || state.speed > .65) && feet.size === 2) {
        const left = feet.get("left").capture(), right = feet.get("right").capture();
        let side = left.y <= right.y ? "left" : "right";
        if (pivoting && previousPivotSide) side = previousPivotSide === "left" ? "right" : "left";
        const foot = side === "left" ? left : right;
        // At mid-flight, let the authored stride finish before choosing a support foot.
        if (foot.y - root.position.y < (pivoting ? .24 : .16)) {
          current = {at:clock, side, x:foot.x, y:foot.y, z:foot.z,
            bend:MathUtils.clamp(rate / 4.8, -1, 1), rotation:feet.get(side).orientation.toArray()};
          if (pivoting) {
            current.pivot = true;
            turnAt ??= clock;
            current.turnAt = turnAt;
            previousPivotSide = side;
          }
          nextPlant = clock + cornerSeconds + (pivoting ? 0 : .12);
        }
      }
    }
    if (!current) return null;
    const age = clock - current.at;
    return age >= 0 && age < cornerSeconds ? current : null;
  }
  function pose(plant, body, gait, strength) {
    const age = clock-plant.at;
    const release = plant.releaseAt === undefined ? 1 : 1-MathUtils.smoothstep(clock-plant.releaseAt,0,.11);
    const contact = (1 - MathUtils.smoothstep(age, .103, cornerSeconds)) * release * strength;
    const load = contact * MathUtils.smoothstep(age, 0, .075) * Math.abs(plant.bend);
    const support = feet.get(plant.side);
    if (!support || contact <= 0) return;
    const swing = feet.get(plant.side === "left" ? "right" : "left");
    const ankle = support.capture();
    // A collision correction or very long stride must not pull the knee past its reach.
    const lock = contact * Math.min(1, .24 / Math.max(.001, Math.hypot(ankle.x-plant.x, ankle.z-plant.z)));
    swing.capture();
    body.position.y -= .062 * load;
    if (!plant.pivot) gait.bank(plant.bend, load);
    support.pin(plant, lock);
    if (plant.pivot) {
      const lift = Math.sin(Math.PI * MathUtils.clamp(age / cornerSeconds, 0, 1));
      swing.apply(true, 0, .105 * lift * lift * release * strength);
    } else swing.apply(false);
  }
  function orient(gait, strength) {
    if (!current?.pivot || clock < current.at || clock-current.at > cornerSeconds+.08) return;
    const release = current.releaseAt === undefined ? 1 : 1-MathUtils.smoothstep(clock-current.releaseAt,0,.11);
    gait.pivot(current.bend, clock-(current.turnAt ?? current.at), release * strength);
  }
  return {sample, pose, orient, reset, get current(){return current;}};
}
