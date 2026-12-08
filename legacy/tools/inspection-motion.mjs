// In-place motion authored for the inspection suit. Angles are in radians, distances in metres.
import {
  AnimationClip,
  Quaternion,
  Euler,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack,
} from "three";
const tau = 2 * Math.PI;
function pose(name, t) {
  const crouch = name.includes("crouching"),
    run = name.startsWith("run_");
  const moving = /^(walk|run)_/.test(name),
    fallen = name.startsWith("death");
  const phase = tau * t,
    wave = Math.sin(phase);
  const side = name.endsWith("right") ? 1 : name.endsWith("left") ? -1 : 0;
  const travel = side ? 0 : name.endsWith("backward") ? -1 : 1;
  const pulse = moving ? Math.cos(2 * phase) : Math.sin(phase);
  const height = crouch ? 0.41 : run ? 0.865 : 0.92;
  const rot = {},
    pos = [
      moving ? 0.018 * wave : 0,
      height + (moving ? -0.013 : 0.003) * pulse,
      0,
    ];
  const fall = t * t * (3 - 2 * t);
  if (fallen) {
    const right = name.endsWith("right");
    pos[1] = 0.92 - fall * (right ? 0.72 : 0.76);
    pos[2] = -0.1 * fall;
    rot.Hips = [
      right ? -0.42 * fall : -1.55 * fall,
      0.16 * fall,
      right ? 1.49 * fall : 0.14 * fall,
    ];
  } else rot.Hips = [0, moving ? 0.085 * wave : 0, moving ? 0.023 * wave : 0];
  rot.Spine2 = [
    (crouch ? 0.49 : run ? 0.16 : 0.035) + 0.013 * pulse,
    moving ? -0.13 * wave : -0.055,
    0,
  ];
  rot.Head = [-0.05 - 0.55 * rot.Spine2[0], 0.04 + 0.025 * wave, 0];
  for (const [label, sign] of [
    ["Right", -1],
    ["Left", 1],
  ]) {
    const s = Math.sin(phase + (sign < 0 ? 0 : Math.PI)),
      c = Math.cos(phase + (sign < 0 ? 0 : Math.PI));
    const step = (run ? 0.31 : crouch ? 0.12 : 0.18) * s;
    const lift = moving
      ? Math.max(0, c) * (run ? 0.16 : crouch ? 0.055 : 0.082)
      : 0;
    const legHeight = pos[1] - 0.088 - lift;
    const z = moving ? step * travel : crouch ? -0.055 : 0.025;
    const x = moving ? step * side : 0;
    const distance = Math.min(0.837, Math.hypot(legHeight, x, z));
    const knee = 2 * Math.acos(distance / 0.84);
    const thigh = -Math.atan2(z, legHeight) - knee / 2;
    rot[label + "UpLeg"] = [thigh, 0, Math.atan2(x, legHeight)];
    rot[label + "Leg"] = [knee, 0, 0];
    rot[label + "Foot"] = [
      -thigh - knee + 0.11 * (moving ? Math.max(0, -c) : 0),
      0,
      -Math.atan2(x, legHeight),
    ];
    rot[label + "Arm"] = [
      -0.56 + (moving ? 0.09 * s : 0.018 * pulse),
      sign * 0.09,
      sign * 0.16,
    ];
    rot[label + "ForeArm"] = [-1.14, sign * 0.05, -sign * 0.31];
    rot[label + "Hand"] = [0.17, 0, sign * 0.08];
    if (name === "idle") {
      rot[label + "Arm"][0] += 0.19;
      rot[label + "ForeArm"][0] += 0.14;
      rot.Head[1] = 0.12 + 0.07 * Math.sin(phase);
    }
    if (fallen) {
      const sideFall = name.endsWith("right"),
        lower = sign < 0;
      const reach = sideFall ? (lower ? -0.78 : -1.0) : -0.12;
      rot[label + "Arm"] = [
        -0.56 + (reach + 0.56) * fall,
        sign * 0.09,
        sign * 0.16 + (sideFall ? -sign * 0.37 : sign * 0.45) * fall,
      ];
      rot[label + "ForeArm"] = [
        -1.14 + (sideFall ? 0.38 : 0.98) * fall,
        sign * 0.05,
        -sign * (0.31 + 0.32 * fall),
      ];
      rot[label + "UpLeg"] = [
        -(sideFall && !lower ? 0.65 : 0.18) * fall,
        0,
        sign * 0.11 * fall,
      ];
      rot[label + "Leg"] = [(sideFall && !lower ? 1.13 : 0.27) * fall, 0, 0];
      rot[label + "Foot"] = [0.1 * fall, 0, 0];
    }
  }
  if (name === "injured_crawl" || name === "injured_rest") {
    const effort = name === "injured_crawl" ? 1 : 0;
    pos[0] = 0.025 * wave * effort;
    pos[1] = 0.266 + 0.014 * Math.cos(phase * 2) * effort;
    pos[2] = -0.27;
    rot.Hips = [1.52, 0.07 * wave * effort, 0.04];
    rot.Spine2 = [-0.24, -0.12 * wave * effort, 0.01];
    rot.Head = [-0.65, 0.06 * wave, 0];
    for (const [label, sign] of [
      ["Right", -1],
      ["Left", 1],
    ]) {
      const stroke = sign * wave * effort;
      rot[label + "Arm"] = [-1.93 + 0.43 * stroke, 0.1 * sign, 0.22 * sign];
      rot[label + "ForeArm"] = [
        -0.89 - 0.38 * stroke,
        0.05 * sign,
        -0.09 * sign,
      ];
      rot[label + "Hand"] = [0.16, 0, 0.04 * sign];
      rot[label + "UpLeg"] = [
        -0.13 + 0.12 * stroke,
        0,
        sign * (0.13 + 0.04 * stroke),
      ];
      rot[label + "Leg"] = [0.4 - 0.24 * stroke, 0, 0];
      rot[label + "Foot"] = [-0.14, 0, 0];
    }
  }
  if (name === "rescue_kneel") {
    pos[1] = 0.51 + 0.014 * wave;
    rot.Hips = [0.16, 0, 0];
    rot.Spine2 = [0.59, 0.035 * wave, 0];
    rot.Head = [0.15, 0, 0];
    rot.LeftUpLeg = [-1.47, 0, 0.12];
    rot.LeftLeg = [1.62, 0, 0];
    rot.LeftFoot = [-0.23, 0, 0];
    rot.RightUpLeg = [-0.18, 0, -0.14];
    rot.RightLeg = [1.59, 0, 0];
    rot.RightFoot = [-0.45, 0, 0];
    for (const [label, sign] of [
      ["Right", -1],
      ["Left", 1],
    ]) {
      rot[label + "Arm"] = [-1.54 + 0.11 * wave + sign * 0.12, sign * 0.05, sign * 0.22];
      rot[label + "ForeArm"] = [-0.45 - 0.08 * wave, 0, -sign * 0.3];
      rot[label + "Hand"] = [0.2, 0, 0];
    }
  }
  return { rot, pos };
}
export function inspectionClips() {
  const names = [
    "idle",
    "idle_aiming",
    "idle_crouching_aiming",
    "death_from_the_front",
    "death_from_right",
    "injured_crawl",
    "injured_rest",
    "rescue_kneel",
  ];
  for (const type of ["walk", "run", "walk_crouching"])
    for (const dir of ["forward", "backward", "left", "right"])
      names.push(type + "_" + dir);
  return names.map((name) => {
    const duration = name.startsWith("death")
      ? 1.05
      : name.startsWith("idle")
        ? 2.8
        : name.startsWith("run")
          ? 0.64
          : 1.02;
    const times = [],
      translations = [],
      rotations = new Map();
    for (let i = 0; i <= 32; i++) {
      times.push((duration * i) / 32);
      const { rot, pos } = pose(name, i / 32);
      translations.push(...pos);
      for (const [joint, angles] of Object.entries(rot)) {
        if (!rotations.has(joint)) rotations.set(joint, []);
        rotations
          .get(joint)
          .push(
            ...new Quaternion()
              .setFromEuler(new Euler(...angles, "YXZ"))
              .toArray(),
          );
      }
    }
    return new AnimationClip(name, duration, [
      new VectorKeyframeTrack("Hips.position", times, translations),
      ...Array.from(
        rotations,
        ([joint, v]) =>
          new QuaternionKeyframeTrack(joint + ".quaternion", times, v),
      ),
    ]);
  });
}
