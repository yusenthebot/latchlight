// The heel contacts the floor at 0 / .5 in both authored locomotion cycles.
// Keep only the loaded part of that step fixed; the push-off belongs to the clip.
import { MathUtils, Vector3 } from "three/webgpu";

export function stridePlant(feet, terrain) {
  const anchor = {x: 0, y: 0, z: 0, rotation: [0, 0, 0, 1]};
  const previous = new Vector3();
  let lastClip = "", lastPhase = 0, lastYaw = 0, support = null;

  function reset() {
    lastClip = "";
    support = null;
  }

  function pose(dt, root, key, phase, speed, eligible) {
    if (!eligible || (key !== "walk" && key !== "run") ||
        !Number.isFinite(phase) || !(dt > 0 && dt <= .12)) {
      reset();
      return;
    }
    const {x, y, z} = root.position, yaw = root.rotation.y;
    const dx = x - previous.x, dz = z - previous.z;
    const distance = Math.hypot(dx, dz);
    const turn = yaw - lastYaw;
    const advance = MathUtils.euclideanModulo(phase - lastPhase + .5, 1) - .5;
    const continuous = key === lastClip && advance >= 0 && advance < .23 &&
      Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) < 1.6 * dt &&
      Math.abs(y - previous.y) < .15 &&
      distance < Math.min(.36, speed * dt * 2 + .035) &&
      dx * Math.sin(yaw) + dz * Math.cos(yaw) >= .85 * distance;
    const side = phase < .5 ? "left" : "right";
    const crossed = (lastPhase < .5) !== (phase < .5);
    previous.copy(root.position);
    lastYaw = yaw;
    lastPhase = phase;
    lastClip = key;
    if (!continuous || distance < .00001) {
      support = null;
      return;
    }

    const age = phase < .5 ? phase : phase - .5;
    const release = key === "run" ? .34 : .39;
    if (age >= release || !feet.has(side)) { support = null; return; }
    // Never acquire a mid-stride anchor on a reconnect, phase seek or turn.
    if (!crossed && support !== side) return;
    const foot = feet.get(side), ankle = foot.capture();
    if (crossed) {
      support = side;
      anchor.x = ankle.x;
      anchor.y = ankle.y;
      anchor.z = ankle.z;
      foot.orientation.toArray(anchor.rotation);
      if (terrain) {
        const tread = terrain.surfaceAt(ankle.x,ankle.z,y);
        if (Math.abs(tread-y) < .38) {
          anchor.y = MathUtils.clamp(ankle.y,tread+.067,tread+.139);
          const change = Math.abs(anchor.y-ankle.y);
          if (change > .001 && change < .14) foot.pin(anchor,1);
          else anchor.y = ankle.y;
        }
      }
      return;
    }
    // A corrected root or unexpected change of ground must release the shoe
    // before it can straighten the knee to reach an obsolete contact.
    const error = ankle.distanceTo(anchor);
    if (error > .21) { support = null; return; }
    const weight = 1 - MathUtils.smoothstep(age, .20, release);
    foot.pin(anchor, weight * (1 - MathUtils.smoothstep(error, .14, .21)));
  }
  return {pose, reset};
}
