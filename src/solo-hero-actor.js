import {
  AnimationMixer, Box3, BufferAttribute, DynamicDrawUsage, Group, LoopOnce, MathUtils, Quaternion,
  Raycaster, Triangle, Vector3,
} from "three/webgpu";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { houseActorGround } from "./solo-actor-ground.js";
import { legContact } from "./leg-contact.js";
import { heroClothMaterial, heroSkinMaterial, upgradeHeroMaterials } from "./character-shaders.js";
import { createRagdollRig } from "./ragdoll-rapier.js";
import { newHeroTrauma, traceHeroCapsule } from "./solo-hero-physics.js";

const { clamp, damp } = MathUtils;
const clipNames = {
  idle_sway: ["idle"], look_around: ["look", "idle"],
  stalk_limp: ["zombie_shamble", "walk"], hurt_walk: ["limp", "walk"],
  lunge_reach: ["lunge_grab", "attack"], stumble_reel: ["stumble", "idle"],
  hit_head: ["hithead", "idle"], hit_chest: ["hitchest", "idle"],
  collapse_death: ["death01", "death"], get_up: ["getup", "collapse_death", "death"],
};
const gaitStates = new Set(["stalk_limp", "hurt_walk"]);
const oneShots = new Set(["lunge_reach", "stumble_reel", "hit_head", "hit_chest", "collapse_death", "get_up"]);
const clean = name => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const up = new Vector3(0, 1, 0);
const lateral = new Vector3(1, 0, 0);

export function resolveHeroClips(clips) {
  const byName = new Map(clips.map(clip => [clean(clip.name), clip]));
  return Object.fromEntries(Object.entries(clipNames).map(([state, aliases]) => {
    const clip = [state, ...aliases].map(name =>
      byName.get(clean(name)) ?? clips.find(clip => clean(clip.name.split(/[|:]/).at(-1)) === clean(name))
    ).find(Boolean);
    if (!clip) throw new Error(`Solo hero is missing animation ${state}`);
    return [state, clip];
  }));
}

function inPlace(source, pelvis, state) {
  const clip = source.clone();
  clip.name = state;
  const parent = pelvis.parent;
  const base = new Vector3(), sample = new Vector3();
  for (const track of clip.tracks) {
    if (track.name !== pelvis.name + ".position" || track.getValueSize() !== 3) continue;
    base.fromArray(track.values);
    parent.localToWorld(base);
    for (let i = 0; i < track.values.length; i += 3) {
      sample.fromArray(track.values, i);
      parent.localToWorld(sample);
      sample.set(base.x, sample.y, base.z);
      parent.worldToLocal(sample).toArray(track.values, i);
    }
  }
  // A legacy asset can recover by reversing its complete fall.
  if (state === "get_up" && /death/i.test(source.name)) {
    for (const track of clip.tracks) {
      const stride = track.getValueSize();
      const times = track.times.slice();
      const values = track.values.slice();
      for (let i = 0, last = times.length - 1; i <= last; i++) {
        track.times[i] = clip.duration - times[last - i];
        track.values.set(values.subarray((last - i) * stride, (last - i + 1) * stride), i * stride);
      }
    }
  }
  return clip;
}

function gaitProfile(mixer, action, feet, root) {
  const samples = feet.map(() => []);
  const n = 48, duration = action.getClip().duration;
  const point = new Vector3();
  action.reset().play();
  for (let i = 0; i < n; i++) {
    action.time = duration * i / n;
    mixer.update(0);
    root.updateMatrixWorld(true);
    feet.forEach((foot, k) => samples[k].push(foot.bone.getWorldPosition(point).clone()));
  }
  mixer.stopAllAction();
  const ranges = samples.map(track => Math.min(...track.map(p => p.y)));
  const velocities = [];
  for (const [k, track] of samples.entries()) {
    for (const [i, p] of track.entries()) {
      const next = track[(i + 1) % n];
      const dz = (p.z - next.z) * n / duration;
      if (p.y < ranges[k] + .048 && next.y < ranges[k] + .05 && dz > .15) velocities.push(dz);
    }
  }
  velocities.sort((a, b) => a - b);
  return { ranges, strideSpeed: clamp(velocities[Math.floor(velocities.length / 2)] ?? .95, .35, 2.2) };
}

function makeVolumes(find, optional) {
  const head = find("Head"), neck = find("Neck");
  const chest = find("Chest", "Spine3", "Spine2", "Spine1", "UpperBack", "Thorax");
  const hips = find("Hips", "Pelvis");
  const capsule = (region, part, bone, endBone, radius, start = 0, end = 1) =>
    ({ region, part, bone, endBone, radius, start, end, a: new Vector3(), b: new Vector3() });
  const core = [
    { ...capsule("Head", "head", neck, head, .103, 1.36, 2.68), impulseBone: head },
    capsule("Neck", "head", neck, head, .067, .16, .95),
    capsule("Chest", "torso", chest, neck, .185, -.48, .57),
    capsule("Abdomen", "torso", hips, chest, .154, .18, .8),
  ];
  for (const side of ["Left", "Right"]) {
    const upperArm = find(side + "Arm", side + "UpperArm");
    const elbow = find(side + "ForeArm", side + "LowerArm");
    const hand = find(side + "Hand", side + "Wrist");
    const thigh = find(side + "UpLeg", side + "Thigh");
    const shin = find(side + "Leg", side + "Shin", side + "LowerLeg");
    const foot = find(side + "Foot", side + "Ankle");
    const toe = optional(side + "ToeBase", side + "Toe");
    core.push(capsule(side + "Arm", "arm", upperArm, elbow, .071),
      capsule(side + "Arm", "arm", elbow, hand, .057, 0, 1.08),
      capsule(side + "Leg", "leg", thigh, shin, .093),
      capsule(side + "Leg", "leg", shin, foot, .061));
    if (toe) core.push(capsule(side + "Leg", "leg", foot, toe, .068, 0, 1.18));
  }
  return { volumes: core, head, neck, chest, hips };
}

function createBloodSoak(root, meshes) {
  const receivesSoak = material => heroSkinMaterial.test(material.name) || heroClothMaterial.test(material.name);
  const receivers = meshes.filter(mesh => [mesh.material].flat().some(receivesSoak));
  for (const mesh of receivers) {
    mesh.geometry = mesh.geometry.clone();
    for (const material of [mesh.material].flat().filter(receivesSoak)) material.vertexColors = true;
    const colors = new Float32Array(mesh.geometry.attributes.position.count * 3).fill(1);
    mesh.geometry.setAttribute("color", new BufferAttribute(colors, 3).setUsage(DynamicDrawUsage));
    mesh.computeBoundingSphere();
    mesh.boundingSphere.radius += .65;
  }
  const cast = new Raycaster(), contacts = [];
  const center = new Vector3(), normal = new Vector3(), point = new Vector3(), offset = new Vector3();
  function stamp(localPoint, localNormal) {
    const direction = cast.ray.direction.copy(localNormal).transformDirection(root.matrixWorld);
    if (direction.lengthSq() < .9) return;
    root.localToWorld(cast.ray.origin.copy(localPoint)).addScaledVector(direction, .16);
    direction.negate();
    cast.near = 0;
    cast.far = .39;
    contacts.length = 0;
    const hit = cast.intersectObjects(receivers, false, contacts).find(({ object, face }) =>
      receivesSoak(Array.isArray(object.material) ? object.material[face.materialIndex] : object.material));
    if (!hit) return;
    const { position, normal: normals, color } = hit.object.geometry.attributes;
    const { a, b, c } = hit.face;
    Triangle.getInterpolatedAttribute(position, a, b, c, hit.barycoord, center);
    Triangle.getInterpolatedAttribute(normals, a, b, c, hit.barycoord, normal).normalize();
    const material = Array.isArray(hit.object.material) ? hit.object.material[hit.face.materialIndex] : hit.object.material;
    const radius = heroSkinMaterial.test(material.name) ? .082 : .145;
    for (let i = 0; i < position.count; i++) {
      offset.fromBufferAttribute(position, i).sub(center);
      if (Math.abs(offset.dot(normal)) > radius * .32) continue;
      const strength = (1 - MathUtils.smoothstep(offset.length(), radius * .13, radius)) *
        MathUtils.smoothstep(point.fromBufferAttribute(normals, i).dot(normal), .05, .7);
      if (!strength) continue;
      color.setXYZ(i, Math.min(color.getX(i), 1 - strength * .53),
        Math.min(color.getY(i), 1 - strength * .86), Math.min(color.getZ(i), 1 - strength * .78));
    }
    color.needsUpdate = true;
    return hit.point;
  }
  function reset() {
    for (const { geometry: { attributes: { color } } } of receivers) {
      color.array.fill(1);
      color.needsUpdate = true;
    }
  }
  return { stamp, reset };
}

const facialNames = [
  "blink_L", "blink_R", "eyeWide_L", "eyeWide_R", "browDown_L", "browDown_R", "browInnerUp",
  "noseSneer_L", "noseSneer_R", "cheekSquint_L", "cheekSquint_R", "jawOpen", "mouthSnarl",
  "mouthOpenFrown", "painWince", "headTwitchOffset",
];

export function createHeroExpressions(meshes, seed = 29) {
  const targets = facialNames.flatMap(name => {
    const matches = meshes.flatMap(mesh => {
      const index = mesh.morphTargetDictionary?.[name];
      return Number.isInteger(index) && mesh.morphTargetInfluences?.[index] !== undefined
        ? [{ influences: mesh.morphTargetInfluences, index }] : [];
    });
    return matches.length ? [{ name, matches }] : [];
  });
  let age, blinkAt, random, hitAge, tension, attack, stare, dead;

  function nextBlink() {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    return 2.4 + random / 4294967296 * 2.4;
  }

  function update(dt, { alert = false, wide = false, lunge = false } = {}) {
    if (!targets.length) return;
    age += dt;
    hitAge += dt;
    tension = damp(tension, alert ? 1 : 0, 11, dt);
    attack = damp(attack, lunge ? 1 : 0, lunge ? 26 : 13, dt);
    stare = damp(stare, wide ? 1 : 0, 16, dt);
    const breath = .5 + .5 * Math.sin(age * 2.8);
    let blink = 0;
    if (age >= blinkAt) {
      const since = age - blinkAt;
      if (since > .185) blinkAt += nextBlink();
      else if (!lunge && !wide && !dead)
        blink = since < .060 ? MathUtils.smoothstep(since, 0, .060) :
          1 - MathUtils.smoothstep(since, .073, .185);
    }
    const wince = 1 - MathUtils.smoothstep(hitAge, 0, .35);
    const twitch = wince > 0 ? Math.sin(hitAge * 37) * wince : 0;
    const weights = dead ? {
      blink_L: .45, blink_R: .45, jawOpen: .35, mouthOpenFrown: .5, headTwitchOffset: .4,
    } : {
      blink_L: Math.max(blink, wince * .85), blink_R: Math.max(blink * .965, wince * .85),
      eyeWide_L: Math.max(.78 * stare, .32 * attack) * (1 - wince),
      eyeWide_R: Math.max(.73 * stare, .29 * attack) * (1 - wince),
      browDown_L: Math.max(.56 * tension, .91 * attack),
      browDown_R: Math.max(.50 * tension, .89 * attack),
      browInnerUp: .22 * stare + .34 * wince,
      noseSneer_L: .12 * tension * (1 - attack) + .72 * attack,
      noseSneer_R: .09 * tension * (1 - attack) + .69 * attack,
      cheekSquint_L: Math.max(.41 * tension, .62 * wince) * (1 - .88 * stare),
      cheekSquint_R: Math.max(.38 * tension, .60 * wince) * (1 - .88 * stare),
      jawOpen: clamp(MathUtils.lerp(.08 + .18 * breath, .76 + .16 * breath, attack) + .29 * wince, 0, 1),
      mouthSnarl: MathUtils.lerp(.16 * tension, .85, attack),
      mouthOpenFrown: .10 + .16 * breath + .16 * wince,
      painWince: .95 * wince,
      headTwitchOffset: Math.max(0, twitch * .44),
    };
    for (const { name, matches } of targets)
      for (const { influences, index } of matches) influences[index] = weights[name] ?? 0;
  }

  function reset() {
    age = tension = attack = stare = 0;
    hitAge = Infinity;
    dead = false;
    random = seed;
    blinkAt = nextBlink();
    update(0);
  }
  reset();
  return {
    update, reset,
    hit() { hitAge = 0; update(0); },
    die() { dead = true; update(0); },
  };
}

export function createHeroActor(spec, asset, fallback = false, levelGI) {
  const root = new Group();
  root.name = spec.id;
  const body = clone(asset.scene);
  root.add(body);
  const bones = new Map();
  const meshes = [];
  body.traverse(node => {
    if (node.isBone) bones.set(clean(node.name).replace(/^mixamorig/, ""), node);
    if (!node.isSkinnedMesh) return;
    node.castShadow = node.receiveShadow = true;
    node.frustumCulled = false;
    meshes.push(node);
  });
  const optional = (...names) => names.map(name => bones.get(clean(name))).find(Boolean);
  const find = (...names) => {
    const bone = optional(...names);
    if (!bone) throw new Error(`${spec.id}: missing bone ${names.join("/")}`);
    return bone;
  };
  const lighting = upgradeHeroMaterials(root, { levelGI });
  const expressions = createHeroExpressions(meshes, Array.from(spec.id).reduce((seed, letter) =>
    (Math.imul(seed, 31) + letter.charCodeAt(0)) >>> 0, 7));
  const { volumes, head, neck, chest, hips } = makeVolumes(find, optional);
  const eyes = ["Left", "Right"].map(side => optional(side + "Eye", "Porter" + side + "Eye")).filter(Boolean);
  const hands = ["Left", "Right"].map(side => find(side + "Hand", side + "Wrist"));
  const arms = ["Left", "Right"].map((side, index) => {
    const shoulder = find(side + "Arm", side + "UpperArm");
    const elbow = find(side + "ForeArm", side + "LowerArm");
    return { shoulder, contact: legContact(shoulder, elbow, hands[index]) };
  });
  const feet = ["Left", "Right"].map(side => {
    const bone = find(side + "Foot", side + "Ankle");
    const thigh = find(side + "UpLeg", side + "Thigh");
    const shin = find(side + "Leg", side + "Shin", side + "LowerLeg");
    return {
      bone, toe: optional(side + "ToeBase", side + "Toe"), pin: legContact(thigh, shin, bone),
      point: new Vector3(), previous: new Vector3(), anchor: new Vector3(),
      speedY: 0, armed: false, planted: false,
    };
  });
  root.updateMatrixWorld(true);
  const forward = feet.reduce((sum, { bone, toe }) => {
    if (toe) sum.add(toe.getWorldPosition(new Vector3()).sub(bone.getWorldPosition(new Vector3())));
    return sum;
  }, new Vector3());
  if (Math.hypot(forward.x, forward.z) > .015) body.rotation.y -= Math.atan2(forward.x, forward.z);
  const bounds = new Box3().setFromObject(body, true);
  const height = bounds.max.y - bounds.min.y;
  if (!(height > .1)) throw new Error(`${spec.id}: invalid fitted bounds`);
  const fittedHeight = spec.role === "hero_downstairs" ? (fallback ? 1.78 : 1.76) : (fallback ? 1.73 : 1.84);
  const scale = fittedHeight / height;
  body.scale.multiplyScalar(scale);
  body.position.y -= bounds.min.y * scale;
  root.updateMatrixWorld(true);
  const ragdollBone = (name, ...aliases) => ({
    Hips: hips, Spine1: chest, Head: head, Neck: neck,
  })[name] ?? optional(name, ...aliases);
  const rig = createRagdollRig(root, ragdollBone, meshes);
  const soak = createBloodSoak(root, fallback ? [] : meshes);
  const mixer = new AnimationMixer(body);
  const actions = Object.fromEntries(Object.entries(resolveHeroClips(asset.animations)).map(([state, source]) => {
    const action = mixer.clipAction(inPlace(source, hips, state));
    if (oneShots.has(state)) {
      action.setLoop(LoopOnce, 1);
      action.clampWhenFinished = true;
    }
    return [state, action];
  }));
  const gait = Object.fromEntries([...gaitStates].map(state => [state, gaitProfile(mixer, actions[state], feet, root)]));
  const saved = new Map(), springs = new Map();
  const rotation = new Quaternion(), axis = new Vector3(), inv = new Quaternion();
  const scratch = new Vector3(), boneA = new Vector3(), boneB = new Vector3();
  const target = new Vector3(), gaze = [0, 0, 0];
  let action, state, age, scanPitch;

  function refreshVolumes() {
    root.updateMatrixWorld(true);
    for (const volume of volumes) {
      volume.bone.getWorldPosition(boneA);
      volume.endBone.getWorldPosition(boneB);
      volume.a.lerpVectors(boneA, boneB, volume.start);
      volume.b.lerpVectors(boneA, boneB, volume.end);
    }
  }

  function rotateLocal(bone, axis, angle) {
    if (!saved.has(bone)) saved.set(bone, bone.quaternion.clone());
    bone.quaternion.multiply(rotation.setFromAxisAngle(axis, angle));
  }

  function rotateWorld(bone, worldAxis, angle) {
    bone.getWorldQuaternion(inv).invert();
    rotateLocal(bone, axis.copy(worldAxis).applyQuaternion(inv), angle);
  }

  function clearLayers() {
    for (const foot of feet) foot.pin.restore();
    for (const arm of arms) arm.contact.restore();
    for (const [bone, base] of saved) bone.quaternion.copy(base);
    saved.clear();
  }

  function layers(dt, point) {
    age += dt;
    target.set(0, 0, 1);
    if (point) target.subVectors(point, head.getWorldPosition(scratch));
    else target.applyAxisAngle(up, root.rotation.y + Math.sin(age * .78) * .18);
    const yaw = Math.atan2(target.x, target.z) - root.rotation.y;
    const turn = clamp(Math.atan2(Math.sin(yaw), Math.cos(yaw)), -.96, .96);
    gaze[0] = damp(gaze[0], turn, 24, dt);
    gaze[1] = damp(gaze[1], gaze[0], 9, dt);
    gaze[2] = damp(gaze[2], gaze[1], 4.8, dt);
    scanPitch = damp(scanPitch, clamp(Math.atan2(-target.y, Math.hypot(target.x, target.z)), -.28, .28), 7, dt);
    const attention = state === "lunge_reach" ? .24 : 1;
    for (const eye of eyes) rotateWorld(eye, up, gaze[0] * .21 * attention);
    rotateWorld(head, up, gaze[1] * .25 * attention);
    rotateWorld(neck, up, gaze[1] * .23 * attention);
    rotateWorld(chest, up, gaze[2] * .19 * attention);
    rotateWorld(neck, scratch.copy(lateral).applyAxisAngle(up, root.rotation.y), scanPitch * attention);
    rotateWorld(chest, scratch.copy(lateral).applyAxisAngle(up, root.rotation.y),
      Math.sin(age * 2.8) * .012 + (state === "hurt_walk" ? .034 : 0));
    for (const [bone, spring] of springs) {
      spring.age += dt;
      const amplitude = spring.strength * Math.exp(-spring.age * 13) *
        (Math.cos(spring.age * 23) + .45 * Math.sin(spring.age * 23));
      if (spring.age > .55) springs.delete(bone);
      else rotateLocal(bone, spring.axis, amplitude);
    }
    refreshVolumes();
  }

  function select(next, fade = .24, restart = false) {
    if (next === state && !restart) return;
    const incoming = actions[next];
    if (incoming === action) incoming.reset().setEffectiveWeight(1).play();
    else {
      incoming.reset().setEffectiveWeight(1).play();
      if (action) incoming.crossFadeFrom(action, fade, false);
    }
    state = next;
    action = incoming;
  }

  function contact(dt, speed, onStep) {
    const profile = gait[state];
    const active = speed >= .12 && profile && dt > 0;
    const p = root.position, floor = houseActorGround.surfaceAt;
    const stairs = houseActorGround.nearStairs(p.x, p.z, .20);
    for (const [i, foot] of feet.entries()) {
      foot.point.copy(foot.pin.capture());
      const localY = foot.point.y - p.y;
      const dy = dt > 0 ? (localY - foot.previous.y) / dt : 0;
      const low = active && localY <= profile.ranges[i] + .062;
      if (!active) foot.armed = false;
      else if (!low && dy < -.035) foot.armed = true;
      else if (low && foot.armed && (dy > -.075 || (localY < profile.ranges[i] + .015 && foot.speedY < -.12))) {
        foot.armed = false;
        foot.planted = true;
        foot.anchor.copy(foot.point);
        const sole = foot.point.clone();
        const ground = floor(sole.x, sole.z, p.y);
        foot.anchor.y = ground + Math.max(.045, profile.ranges[i]);
        sole.y = ground;
        onStep?.(sole, i, state === "hurt_walk" ? .8 : .69);
      }
      if (!low || foot.anchor.distanceToSquared(foot.point) > .22 ** 2) foot.planted = false;
      const soleRise = stairs ? rig.soleLift(foot.bone, floor, p.y) : 0;
      if (foot.planted) {
        foot.anchor.y = Math.max(foot.anchor.y, foot.point.y + soleRise);
        foot.pin.pin(foot.anchor, 1, (x, z) => floor(x, z, p.y) + .06);
      } else if (active || soleRise > .003) {
        const rise = Math.max(soleRise, floor(foot.point.x, foot.point.z, p.y) + .045 - foot.point.y);
        if (rise > 0) foot.pin.apply(true, 0, Math.min(.23, rise + .002), 0, false);
      }
      foot.previous.set(foot.point.x, localY, foot.point.z);
      foot.speedY = dy;
    }
    if (active || stairs) refreshVolumes();
  }

  const actor = {
    id: spec.id, spec, root, body, fallback, meshes, volumes, hands, head,
    applyBloodSoak: soak.stamp,
    ragdollRig: rig, ragdollBone, refreshVolumes,
    get clip() { return actor.hp === 0 ? "collapse_death" : state; },
    get phase() { return actor.hp === 0 ? Math.min(1, actor.ragdoll?.age ?? 0) :
      (action?.time ?? 0) / (action?.getClip().duration || 1); },
    duration(next) { return actions[next].getClip().duration; },
    reset() {
      clearLayers();
      mixer.stopAllAction();
      springs.clear();
      rig.restore();
      expressions.reset();
      soak.reset();
      state = action = undefined;
      age = scanPitch = 0;
      gaze.fill(0);
      root.position.set(spec.x, spec.y, spec.z);
      root.rotation.set(0, spec.yaw, 0);
      for (const foot of feet) {
        foot.armed = foot.planted = false;
        foot.previous.set(0, 0, 0);
        foot.speedY = 0;
      }
      Object.assign(actor, { hp: 1, sleeping: false, speed: 0, trauma: newHeroTrauma(), landed: false, ragdoll: null, alert: 0, glare: false });
      actor.update(0, { state: "idle_sway" });
    },
    update(dt, { state: next, speed = 0, look, onStep, rate, barrier } = {}) {
      if (actor.ragdoll) return;
      clearLayers();
      select(next ?? state ?? "idle_sway");
      const profile = gait[state];
      if (profile) action.timeScale = clamp(speed / profile.strideSpeed, 0, 1.55);
      else if (rate) action.timeScale = rate;
      mixer.update(dt);
      layers(dt, look);
      contact(dt, speed, onStep);
      if (barrier) {
        for (const { shoulder, contact } of arms) {
          shoulder.getWorldPosition(boneA);
          boneB.copy(contact.capture());
          scratch.subVectors(boneB, boneA);
          const reach = scratch.length();
          if (reach < .04) continue;
          const hit = barrier(boneA, scratch.multiplyScalar(1 / reach), reach + .055);
          if (!Number.isFinite(hit?.distance)) continue;
          const retraction = Math.min(0, hit.distance - reach - .06);
          contact.apply(true, scratch.x * retraction, scratch.y * retraction, scratch.z * retraction, false);
        }
        refreshVolumes();
      }
      expressions.update(dt, { alert: actor.alert > 0 || actor.behavior === "peek" || gaitStates.has(state),
        wide: actor.glare, lunge: state === "lunge_reach" });
      lighting.update(root.position, dt);
      rig.capture(dt);
    },
    die(physics, hit, direction, strength) {
      actor.ragdoll = physics.spawn(actor, hit, direction, strength);
      actor.hp = 0;
      expressions.die();
    },
    illuminateCorpse(dt) {
      lighting.update(hips.getWorldPosition(scratch), dt);
    },
    trace(ray, maxDistance) {
      let closest = null;
      for (const capsule of volumes) {
        const hit = traceHeroCapsule(ray, capsule, closest?.distance ?? maxDistance);
        if (hit) closest = hit;
      }
      return closest;
    },
    impulse(hit, direction, clip, strength = 1) {
      clearLayers();
      const { part, bone: joint, impulseBone = joint } = hit.capsule;
      const bone = impulseBone;
      const magnitude = part === "head" ? .32 : part === "torso" ? .27 : .29;
      refreshVolumes();
      scratch.subVectors(hit.point, bone.getWorldPosition(boneA)).cross(direction);
      if (scratch.lengthSq() < .0001) scratch.crossVectors(up, direction);
      if (scratch.lengthSq() < .0001) scratch.copy(lateral);
      const impulseAxis = scratch.normalize().applyQuaternion(bone.getWorldQuaternion(inv).invert()).clone();
      springs.set(bone, { axis: impulseAxis, age: 0, strength: magnitude * strength });
      select(clip, .06, true);
      mixer.update(0);
      layers(0);
      expressions.hit();
      rig.capture(0, true);
    },
  };
  actor.reset();
  return actor;
}
