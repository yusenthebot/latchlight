import { caseGripIK } from "./case-grip.js";
// A presentation snapshot can be driven by a local simulation or an interpolated remote actor.
import * as T from "three/webgpu";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import { isolateWorkingSleeve } from "./working-sleeve.js";
import { makeContactShadow } from "./infected-shadow.js";
import { benchPlaces, benchReach, benchVest } from "./bench-pose.js";
import { rescueLamp, rescueLift } from "./rescue.js";
import { rescueSleeveFit } from "./rescue-sleeve.js";
import { partnerHoldPose } from "./partner-hold-pose.js";

const forward = new T.Vector3(0, 0, 1);
export function createAvatar(
  asset,
  weapon,
  sidearm = null,
  { sleeveOnly = false, rescueBeacon = null } = {},
) {
  const root = new T.Group();
  const body = clone(asset.scene);
  root.add(body);
  const mixer = new T.AnimationMixer(body);
  const clips = new Map(
    asset.animations.map((clip) => [clip.name, mixer.clipAction(clip)]),
  );
  const bone = (suffix) => {
    let result;
    body.traverse((o) => {
      if (o.isBone && o.name.endsWith(suffix)) result = o;
    });
    if (!result) throw new Error("Missing avatar joint " + suffix);
    return result;
  };
  const right = bone("RightHand"),
    left = bone("LeftHand"),
    head = bone("Head");
  const palm = new T.Object3D();
  palm.position.set(0, -0.045, 0.018);
  left.add(palm);
  const pad = new T.Mesh(new T.BoxGeometry(0.165, 0.115, 0.026),
    new T.MeshStandardMaterial({color: 0x6a6451, roughness: 0.97}));
  pad.name = "Repair patch";
  const strap = new T.Mesh(new T.BoxGeometry(0.036, 0.125, 0.032),
    new T.MeshStandardMaterial({color: 0x373c32, roughness: 0.89}));
  strap.position.x = 0.04;
  pad.add(strap);
  root.add(pad);
  pad.visible = false;
  const rifle = weapon.clone(),
    chest = bone("Spine2");
  const pistol = sidearm?.clone(),
    mount = new T.Group();
  mount.add(rifle);
  if (pistol) mount.add(pistol);
  root.add(mount);
  const shadow = makeContactShadow();
  root.add(shadow);
  const upper = bone("LeftArm"),
    savedUpper = new T.Quaternion(),
    forearm = bone("LeftForeArm"),
    savedChest = new T.Quaternion(),
    savedArm = new T.Quaternion();
  const ownRescueSleeve = sleeveOnly ? rescueSleeveFit(upper, left) : null;
  const rightChain = [bone("RightForeArm"), bone("RightArm")];
  const leftChain = [forearm, upper];
  const rightBase = rightChain.map(() => new T.Quaternion());
  const chestPos = new T.Vector3();
  const contactAxis = new T.Vector3(), chestOrientation = new T.Quaternion();
  let carryWeight = 0;
  let liftWeight = 0;
  let hasBase = false,
    pistolActive = false;
  // Measure the neutral skin after applying the rig's bind transforms.
  const idle = clips.get("idle_aiming");
  idle.play();
  mixer.update(0.01);
  body.updateMatrixWorld(true);
  body.traverse((o) => {
    if (o.isSkinnedMesh) {
      o.castShadow = o.receiveShadow = true;
      o.skeleton.update();
      o.frustumCulled = false;
    }
  });
  const bounds = new T.Box3().setFromObject(body, true);
  const scale = 1.78 / (bounds.max.y - bounds.min.y);
  body.scale.multiplyScalar(scale);
  body.position.y -= bounds.min.y * scale;
  let lens;
  if (rescueBeacon) {
    const socket = rescueBeacon.clone();
    socket.name = "Rescue beacon socket";
    socket.position.set(0, .211, 0);
    socket.visible = !sleeveOnly;
    head.add(socket);
    const shell = socket.getObjectByName("BeaconHousing");
    shell.name = "Rescue beacon housing and webbing";
    shell.castShadow = shell.receiveShadow = true;
    lens = socket.getObjectByName("BeaconGuide");
    lens.name = "Helmet rescue lamp";
    lens.receiveShadow = true;
    // The two operator rigs share the hardware and maps but have independent light states.
    lens.material = lens.material.clone();
    lens.material.emissiveIntensity = 0;
  }
  function updateLamp(age, aid, dt = Infinity) {
    if (!lens) return;
    const level = rescueLamp(age, aid), material = lens.material;
    if (!level) {
      // A successful lift leaves a short decay. A rig reset extinguishes it immediately.
      material.emissiveIntensity = Math.max(0, material.emissiveIntensity - dt * 24);
      return;
    }
    if (level === 2) {
      const breath = Math.max(0, -Math.cos(aid * Math.PI * 2));
      material.emissive.setHex(0x69ffd1);
      material.emissiveIntensity = 2.4 - .38 * breath * breath;
    } else {
      material.emissive.setHex(0xff880b);
      material.emissiveIntensity = level * 3.6;
    }
  }
  const showFullBody = sleeveOnly ? isolateWorkingSleeve(body) : null;
  if (sleeveOnly) shadow.visible = false;
  const a = new T.Vector3(),
    b = new T.Vector3(),
    localHead = new T.Vector3();
  let current = "",
    previousFire = -1,
    previousHit = -1,
    impulse = 0,
    flinch = 0,
    contactBearing = 0,
    contactHit = -1,
    face = 0;
  function select(key, dt, speed) {
    if (current !== key) {
      const action = clips.get(key);
      const prior = clips.get(current);
      action.reset().setEffectiveWeight(1).play();
      if (key.startsWith("death")) {
        action.setLoop(T.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      if (prior) {
        const standingUp =
          current.startsWith("injured_") && !key.startsWith("injured_");
        action.crossFadeFrom(
          prior,
          standingUp ? 0.48 : current === "rescue_kneel" ? 0.36 : 0.16,
          false,
        );
      }
      current = key;
    }
    const moving = key.startsWith("walk") || key.startsWith("run");
    clips.get(key).timeScale = moving
      ? T.MathUtils.clamp(
          speed / (key.startsWith("run") ? 2.6 : 1.15),
          0.28,
          1.5,
        )
      : 1;
    mixer.update(dt);
  }
  const grip = new T.Vector3(),
    pivot = new T.Vector3(),
    wrist = new T.Vector3(),
    goal = new T.Vector3();
  const jointFrame = new T.Quaternion(),
    correction = new T.Quaternion();
  function placeHand(hand, chain, target) {
    for (let pass = 0; pass < 5; pass++) {
      for (const joint of chain) {
        joint.getWorldPosition(pivot);
        hand.getWorldPosition(wrist).sub(pivot).normalize();
        goal.copy(target).sub(pivot).normalize();
        joint.parent.getWorldQuaternion(jointFrame).invert();
        correction.setFromUnitVectors(
          wrist.applyQuaternion(jointFrame),
          goal.applyQuaternion(jointFrame),
        );
        joint.quaternion.premultiply(correction);
        joint.updateWorldMatrix(false, true);
      }
    }
  }
  const reachCase = caseGripIK(upper,forearm,palm);
  const holdPose = partnerHoldPose(root, upper, left, point => placeHand(left, leftChain, point));
  const benchTarget = new T.Vector3();
  const backAxis = new T.Vector3(0.41, -0.91, 0).normalize();
  const holsterAxis = new T.Vector3(0, -1, 0);
  function positionBenchHands(state, age, reach, brace) {
    const action = state.benchActions?.[state.id];
    // Both hands hang clear of the stowed weapon. The left hand lifts the pad.
    grip.set(-0.24, 0.94, 0.15);
    grip.y += 0.13 * brace;
    placeHand(right, rightChain, root.localToWorld(grip));
    grip.set(0.22, 1.00, 0.16);
    root.localToWorld(grip);
    const applying = reach > 0;
    if (applying) {
      benchVest(benchTarget, action.target, age);
      grip.lerp(benchTarget, reach);
    }
    placeHand(palm, leftChain, grip);
    pad.visible = applying;
    if (applying) {
      root.worldToLocal(palm.getWorldPosition(pad.position));
      pad.rotation.y = benchPlaces[action.target].heading - state.heading;
    }
    mount.position.set(pistolActive ? -0.25 : 0.01, pistolActive ? 0.90 : 1.20, pistolActive ? -0.055 : -0.265);
    mount.quaternion.setFromUnitVectors(forward, pistolActive ? holsterAxis : backAxis);
    mount.rotateY(Math.PI);
  }
  function updateAtBench(dt, player, actions, time) {
    return update(dt, {...player, ...benchPlaces[player.id], vx:0, vz:0, pitch:0,
      bench:true, benchActions:actions, benchTime:time});
  }
  function update(dt, state) {
    const {
      x,
      z,
      heading,
      vx,
      vz,
      crouched,
      aiming,
      down,
      fireEvent,
      hitEvent,
    } = state;
    ownRescueSleeve?.restore();
    holdPose.restore();
    const bench = !!state.bench;
    if (lens && sleeveOnly) lens.parent.visible = bench;
    updateLamp(down && !bench ? state.downAge : undefined, state.aid, bench ? Infinity : dt);
    showFullBody?.(bench);
    shadow.visible = bench || !sleeveOnly;
    root.position.set(x, state.y || 0, z);
    const caseGrip = !bench && !down && !state.helping && !state.repairing && !state.takingPack && !Number.isFinite(state.startStroke) && !state.reload && !state.trigger && state.casePassGrip;
    const operating =
      (Number.isFinite(state.startStroke) || state.repairing || state.takingPack || !!caseGrip) && !down && !state.helping;
    const speed = Math.hypot(vx, vz);
    const crawlHeading =
      state.prone && speed > 0.03 ? Math.atan2(vx, vz) : heading;
    const delta = Math.atan2(
      Math.sin(crawlHeading - face),
      Math.cos(crawlHeading - face),
    );
    face += delta * (1 - Math.exp(-dt * (aiming ? 11 : 6)));
    if (operating || bench) face = heading;
    root.rotation.y = face;
    const sideways = vx * Math.cos(face) - vz * Math.sin(face),
      along = vx * Math.sin(face) + vz * Math.cos(face);
    const direction =
      Math.abs(sideways) > Math.abs(along)
        ? sideways > 0
          ? "right"
          : "left"
        : along < 0
          ? "backward"
          : "forward";
    let key = crouched
      ? "idle_crouching_aiming"
      : aiming
        ? "idle_aiming"
        : "idle";
    if (speed > 0.19)
      key =
        (crouched ? "walk_crouching_" : speed > 2.8 ? "run_" : "walk_") +
        direction;
    if (down)
      key = state.fallSide ? "death_from_right" : "death_from_the_front";
    if (state.prone) key = speed > 0.03 ? "injured_crawl" : "injured_rest";
    if (state.helping) key = "rescue_kneel";
    mount.visible = (bench || !sleeveOnly) && !state.prone && !state.helping;
    if (fireEvent !== previousFire) {
      if (previousFire >= 0) impulse = 1;
      previousFire = fireEvent;
    }
    if (hitEvent !== previousHit) {
      if (previousHit >= 0) flinch = 1;
      previousHit = hitEvent;
    }
    if (hasBase) {
      chest.quaternion.copy(savedChest);
      forearm.quaternion.copy(savedArm);
      upper.quaternion.copy(savedUpper);
      rightChain.forEach((joint, i) => joint.quaternion.copy(rightBase[i]));
    }
    select(key, dt, speed);
    savedChest.copy(chest.quaternion);
    savedArm.copy(forearm.quaternion);
    savedUpper.copy(upper.quaternion);
    rightChain.forEach((joint, i) => rightBase[i].copy(joint.quaternion));
    hasBase = true;
    const reload = down ? 0 : Math.sin(Math.PI * (state.reloadProgress || 0));
    const pitch = down || state.helping || operating ? 0 : state.pitch || 0;
    if (state.slot === 0) forearm.rotateZ(reload * 0.24);
    if (caseGrip) chest.rotateX(caseGrip.lean*caseGrip.weight);
    chest.rotateX(reload * 0.12 - pitch * 0.28);
    const lift = rescueLift(state.prone ? state.aid || 0 : state.assistSeconds || 0);
    liftWeight = T.MathUtils.damp(liftWeight, lift, 12, dt);
    chest.rotateX(-liftWeight * (state.prone ? 0.45 : 0.23));
    impulse *= Math.exp(-dt * 16);
    flinch *= Math.exp(-dt * 8);
    chest.rotateX(-impulse * 0.065);
    if (flinch > 0.002 && contactHit === hitEvent) {
      // Tilt the animated spine away from the strike regardless of its bind axes.
      chest.getWorldQuaternion(chestOrientation);
      contactAxis.set(-Math.cos(contactBearing), 0, Math.sin(contactBearing))
        .applyQuaternion(chestOrientation.invert());
      chest.rotateOnAxis(contactAxis, flinch * 0.25);
    } else {
      chest.rotateX(flinch * 0.12);
      chest.rotateZ(flinch * 0.1 * (state.fallSide ? 1 : -1));
    }
    pistolActive = !!pistol && state.slot === 0;
    if (pistol) pistol.visible = pistolActive;
    rifle.visible = !pistolActive;
    const holdWeight = holdPose.sample(state.holdAckAge,
      bench || down || operating || !!state.helping || state.reload > 0 || state.reloadProgress > 0 ||
      state.trigger === true || impulse > .04 || flinch > .05, speed);
    if (bench) {
      const ownAction = state.benchActions?.[state.id];
      const otherAction = state.benchActions?.[1 - state.id];
      const age = ownAction ? state.benchTime - ownAction.at : Infinity;
      const reach = benchReach(age);
      const brace = Math.max(ownAction && ownAction.target === state.id ? reach : 0,
        otherAction && otherAction.target === state.id ? benchReach(state.benchTime - otherAction.at) : 0);
      chest.rotateX(0.09 + 0.10 * Math.max(reach, brace));
      root.updateMatrixWorld(true);
      positionBenchHands(state, age, reach, brace);
      shadow.position.set(0,0,0);
      shadow.scale.set(0.72,0.82,1);
      return root.worldToLocal(head.getWorldPosition(localHead)).y;
    }
    root.updateMatrixWorld(true);
    pad.rotation.y = 0;
    const running =
      !down && !aiming && !crouched && speed > 2.8 && !pistolActive;
    carryWeight = T.MathUtils.damp(carryWeight, running ? 1 : 0, 12, dt);
    if (!down && !state.helping && (!pistolActive || operating)) {
      root.worldToLocal(chest.getWorldPosition(chestPos));
      grip.copy(chestPos);
      grip.x -= 0.15;
      grip.y += operating ? -0.2 : 0.075 - 0.14 * carryWeight;
      grip.z += 0.22;
      placeHand(right, rightChain, root.localToWorld(grip));
    }
    root.worldToLocal(right.getWorldPosition(a));
    root.worldToLocal(left.getWorldPosition(b));

    const axis = b.sub(a);
    // The pose supplies the vertical sight line. Hand separation adds a small yaw offset.
    const barrelAxis = forward
      .clone()
      .set(
        T.MathUtils.clamp(axis.x * 0.62, -0.22, 0.22),
        T.MathUtils.clamp(axis.y * 0.8, -0.25, 0.25),
        1,
      )
      .normalize();
    if (down) barrelAxis.copy(axis).normalize();
    barrelAxis.y += pitch * 0.63 - reload * 0.55;
    barrelAxis.x += 0.24 * carryWeight;
    barrelAxis.y -= 0.38 * carryWeight;
    if (operating) {
      barrelAxis.set(-0.22, -0.84, 0.46);
      if (caseGrip) {
        palm.getWorldPosition(grip).lerp(caseGrip.point,caseGrip.weight);
        reachCase(grip);
      } else placeHand(palm, leftChain, state.handlePoint);
    }
    pad.visible = !!state.repairing && !down;
    if (pad.visible) {
      root.worldToLocal(palm.getWorldPosition(pad.position));
      pad.position.z += 0.025;
    }
    barrelAxis.normalize();
    if (!down && !state.helping && !pistolActive && !operating) {
      grip.copy(a).addScaledVector(barrelAxis, 0.29 - reload * 0.16);
      grip.y += 0.014 - reload * 0.1;
      placeHand(left, leftChain, root.localToWorld(grip));
    }
    mount.position
      .copy(a)
      .addScaledVector(barrelAxis, pistolActive ? 0.07 : 0.19);
    mount.position.y += 0.018;
    mount.quaternion.setFromUnitVectors(forward, barrelAxis);
    mount.rotateY(Math.PI);
    mount.rotateZ(reload * 0.45);
    holdPose.apply(holdWeight);
    root.worldToLocal(head.getWorldPosition(localHead));
    const length = Math.hypot(localHead.x, localHead.z);
    shadow.position.x = localHead.x * 0.16;
    shadow.position.z = localHead.z * 0.16;
    shadow.rotation.z = Math.atan2(localHead.x, localHead.z);
    shadow.scale.set(0.72, 0.77 + length * 1.8, 1);
    return localHead.y;
  }
  function reset(heading = 0) {
    ownRescueSleeve?.restore();
    holdPose.reset();
    updateLamp(undefined, 0);
    if (lens && sleeveOnly) lens.parent.visible = false;
    if (hasBase) {
      chest.quaternion.copy(savedChest);
      forearm.quaternion.copy(savedArm);
      upper.quaternion.copy(savedUpper);
      rightChain.forEach((joint, i) => joint.quaternion.copy(rightBase[i]));
      hasBase = false;
    }
    pad.visible = false;
    mixer.stopAllAction();
    current = "";
    carryWeight = 0;
    liftWeight = 0;
    face = heading;
    contactHit = previousHit = previousFire = -1;
    impulse = flinch = 0;
  }
  const muzzleLocal = new T.Vector3(0, 0, -0.36);
  function muzzle(target) {
    muzzleLocal.z = pistolActive ? -0.11 : -0.36;
    return mount.localToWorld(target.copy(muzzleLocal));
  }
  return {
    root,
    fitRescueSleeve: ownRescueSleeve?.fit,
    fitCaseSleeve(camera) {
      if (ownRescueSleeve) ownRescueSleeve.fit(camera,left.getWorldPosition(grip));
    },
    rescueGripPoint(target, helper) {
      // Use the exposed shoulder closest to the helper, just above the work coat.
      upper.getWorldPosition(target);
      rightChain[1].getWorldPosition(chestPos);
      if (chestPos.distanceToSquared(helper)<target.distanceToSquared(helper)) target.copy(chestPos);
      target.y+=.065;
      return target;
    },
    update,
    updateAtBench,
    reset,
    muzzle,
    swipeContact(fromYaw, hit) {
      contactBearing = fromYaw;
      contactHit = hit;
    },
    shoulderLampPosition(target) {
      rightChain[1].getWorldPosition(target);
      root.worldToLocal(target);
      target.y -= 0.025;
      target.z += 0.115;
      return root.localToWorld(target);
    },
    workingPalm(target) {
      return palm.getWorldPosition(target);
    },
    get action() {
      return current;
    },
  };
}
