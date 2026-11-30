import { Quaternion, Vector3 } from "three/webgpu";
import { braceSeconds } from "./brace-step.js";
import { mateFallDuration } from "./infected-state.js";

// RMS at the centre of each 80 ms PCM window of infected-breath.wav.
// The final window is 10 ms. Silence at both ends keeps the overlay continuous.
const envelope = [0, 31, 116, 325, 794, 1770, 3160, 4606, 4705, 5692, 7970,
  9791, 9771, 7387, 5882, 4134, 2240, 1484, 487, 41, 0];
const windowTimes = [0, ...Array.from({length:18}, (_, i) => .04 + .08 * i), 1.445, 1.45];

export const listenerInhaleRate = .81;

export function breathLevel(age) {
  if (!(age > 0 && age < 1.45)) return 0;
  const i = Math.max(0, Math.min(19, Math.floor((age + .04) / .08)));
  const left = age >= 1.445 ? 19 : i;
  const t = (age - windowTimes[left]) / (windowTimes[left + 1] - windowTimes[left]);
  return (envelope[left] + t * (envelope[left + 1] - envelope[left])) / 9791;
}

// Actors and the headless host sample the same birth-relative room clock.
// Audio may be queued a frame early. Hydration, lost snapshots and rewinds
// can sample the current body pose, but cannot start a stale take.
export function infectedBreath(id) {
  const variety = (id * .61803398875) % 1;
  const first = 1.05 + 2.55 * variety;
  const period = 4.85 + 1.55 * ((id * .41421356237) % 1);
  const pitch = .94 + .12 * variety;
  let latest = -Infinity, played = -1, interrupted = -1, stop;
  function cut() {
    stop?.();
    stop = undefined;
  }
  function reset() {
    cut();
    latest = -Infinity;
    played = interrupted = -1;
  }
  function sample(state, flinch, play) {
    const time = state.poseTime - state.breathOrigin - first;
    if (!Number.isFinite(time)) {
      cut();
      return 0;
    }
    if (Number.isInteger(state.breathCut)) interrupted = Math.max(interrupted, state.breathCut);
    const beat = Math.floor((time + .08) / period);
    const age = time - beat * period;
    const eligible = !state.down && !state.attacking && !state.sleeping &&
      !state.scriptedBreath && state.calling == null && !state.dazzled &&
      !(state.speed > 1.55 || flinch > 0 || state.brace && state.braceAge >= 0 && state.braceAge < braceSeconds ||
        Number.isFinite(state.mateAge) && state.mateAge >= 0 && state.mateAge < mateFallDuration || state.entrySide && state.entryAge < 1.18);
    const fresh = time > latest && time - latest < .18 && !state.hydrate;
    latest = Math.max(latest, time);
    if (!eligible || !play || state.hydrate || beat <= interrupted) cut();
    if (beat < 0 || age * pitch >= 1.45) return 0;
    if (!eligible) {
      interrupted = Math.max(interrupted, beat);
      return 0;
    }
    if (beat > played) {
      played = beat;
      if (beat > interrupted && fresh && age <= .055 && play)
        stop = play(pitch, Math.max(0, -age));
    }
    return beat > interrupted ? breathLevel(age * pitch) : 0;
  }
  return { sample, reset, cut, get interrupted() { return interrupted; } };
}

// The two imported armatures have different rest axes and unit scales. Convert
// displacement in model-space metres into each parent bone's local space once.
export function breathingJoints(spine, neck, shoulders, jaw) {
  const joints = [];
  const centre = spine.getWorldPosition(new Vector3());
  function bind(bone, shift) {
    if (!bone) return;
    const base = new Vector3();
    const delta = bone.parent.worldToLocal(shift).sub(bone.parent.worldToLocal(base));
    joints.push({bone, delta, base});
  }
  bind(spine, new Vector3(0, .009, .014));
  bind(neck, new Vector3(0, .006, -.005));
  for (const shoulder of shoulders) {
    if (!shoulder) continue;
    const side = Math.sign(shoulder.getWorldPosition(new Vector3()).x - centre.x);
    bind(shoulder, new Vector3(side * .009, .016, -.003));
  }
  // Use the skinned jaw hinge when the source character has one.
  const jawBase = jaw?.quaternion.clone();
  const hinge = jaw && new Vector3(1, 0, 0).applyQuaternion(
    jaw.getWorldQuaternion(new Quaternion()).invert(),
  );
  let raised = false;
  function restore() {
    if (!raised) return;
    for (const j of joints) j.bone.position.copy(j.base);
    if (jaw) jaw.quaternion.copy(jawBase);
    raised = false;
  }
  function pose(level) {
    if (!(level > 0)) return;
    for (const j of joints) {
      j.base.copy(j.bone.position);
      // Shoulder and neck recruitment rises more steeply near peak inhalation.
      j.bone.position.addScaledVector(j.delta, j.bone === spine ? level : level * level);
    }
    if (jaw) {
      jawBase.copy(jaw.quaternion);
      jaw.rotateOnAxis(hinge, .205 * level);
    }
    raised = true;
  }
  return { restore, pose };
}
