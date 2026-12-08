import { infectedFingers } from "./infected-fingers.js";
import { infectedEyes, porterExpression } from "./infected-eyes.js";
import { infectedClips } from "./infected-clips.js";
import { braceSeconds, emptyBracePose, leftLeads, sampleBrace } from "./brace-step.js";
import { measuredGait, deathBlendSeconds, impactBalanceSeconds, mateFallDuration, mateFallPause } from "./infected-state.js";
import { stridePlant } from "./stride-plant.js";
import { cornerStep } from "./corner-step.js";
import { infectedBreath, breathingJoints, breathLevel, listenerInhaleRate } from "./infected-breath.js";
import { fitListenerDressing } from "./listener-dressing.js";
import { infectedGait, shoulderPassWeight } from "./infected-gait.js";
import { fallGround } from "./fall-ground.js";
import { residentPose } from "./resident-pose.js";
import { DOOR } from "./solo-layout.js";
import { fireDoorArmBarrier } from "./solo-alert.js";
import { residentCharacter } from "./resident-character.js";
import { applyInfectedComplexion, blendPorterComplexion, finishCustodianComplexion, finishResidenceSkin } from "./infected-complexion.js";
import { applyCustodianVariant, loadNightShiftWardrobe, loadYardWardrobe, fitGrinderGoggles, fitNightShiftWardrobe } from "./infected-wardrobe.js";
import { infectedFootprint } from "./infected-footprint.js";
import { legContact } from "./leg-contact.js";
import { infectedHeight } from "./stance.js";
import { LUNGE_CATCH_PLANT } from "./resident-lunge.js";
import { trackSkinBounds } from "./skin-bounds.js";
import * as T from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";

function recoilAt(flinch) {
  return Math.sin(Math.min(1,(1-flinch)*3.8)*Math.PI/2)*flinch;
}

export async function loadInfected(withShunter = false) {
  const loader = new GLTFLoader();
  // Solo mode (night-shift residence) uses the unified Blender 5.2 custodian hero across both slots
  // with two grounded material/prop variants so residents never revert to legacy cartoon zombies.
  if (!withShunter) {
    const hero = await loader.loadAsync("assets/infected/custodian_hero.glb");
    hero.scene.traverse((m) => {
      if (!m.isSkinnedMesh) return;
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
    });
    return [0, 1].map((variant) => ({
      isCustodianHero: true,
      custodianVariant: variant,
      outfit: null,
      goggles: null,
      helmet: null,
      wardrobe: null,
      yardWardrobe: null,
      model: hero.scene,
      clips: hero.animations,
      index: 0,
    }));
  }
  const wardrobe = loadNightShiftWardrobe(loader);
  const yardWardrobe = loadYardWardrobe(loader);
  const helmet = loader.loadAsync("assets/infected-helmet/service.glb");
  const outfit = loader.loadAsync(
    "assets/props/fishermans_hat/fishermans_hat.gltf",
  );
  return Promise.all(
    ["peter_d", "pxltiger"].map(async (id, index) => {
      const [model, goggles] = await Promise.all([
        loader.loadAsync("assets/infected/" + id + "/model.glb"),
        index === 1 ? loader.loadAsync("assets/infected-grinder/goggles.glb") : null,
      ]);
      const cloth = (await outfit).scene;
      model.scene.traverse((m) => {
        if (!m.isSkinnedMesh) return;
        const mat = m.material;
        if (mat.userData.scannedResidentFace) return;
        const colors = m.geometry.getAttribute("color");
        if (index === 1 && colors) {
          for (let n = 0; n < colors.count; n++) {
            const r = colors.getX(n),
              g = colors.getY(n),
              b = colors.getZ(n);
            const value = 0.24 * r + 0.64 * g + 0.12 * b;
            colors.setXYZ(
              n,
              0.91 * value + 0.09 * r,
              0.91 * value + 0.09 * g,
              0.91 * value + 0.09 * b,
            );
          }
          colors.needsUpdate = true;
        }
        mat.emissiveIntensity = 0.012;
        mat.color.setRGB(
          ...(index === 0 ? [0.53, 0.5, 0.47] : [0.73, 0.68, 0.63]),
        );
        mat.roughness = index === 0 ? 0.89 : 0.93;
        if (mat.normalMap) mat.normalScale.setScalar(0.9);
      });
      await applyInfectedComplexion(model.scene, index);
      blendPorterComplexion(model.scene.getObjectByName("DoorPorterFace"));
      return {
        outfit: cloth,
        goggles: goggles?.scene,
        helmet: (await helmet).scene,
        wardrobe: await wardrobe,
        yardWardrobe: await yardWardrobe,
        model: model.scene,
        clips: model.animations,
        index,
      };
    }),
  );
}
const bindBounds = new WeakMap(), fireDoorBounds = new WeakMap();
const fallDuration = 1.22;
const swipePlantPhase = .315 / .64;
export function makeInfected(
  asset,
  i,
  respirator = null,
  caller = !!respirator,
  dressing = null,
  shunter = false,
  terrain = null,
  residence = false,
  atFireDoor = false,
) {
  const root = new T.Group(),
    body = clone(asset.model);
  const doorFace = body.getObjectByName("DoorPorterFace");
  const doorPorter = residence && atFireDoor;
  if (doorFace) {
    const unused = doorPorter ? body.getObjectByName("Porter_face") : doorFace;
    unused?.removeFromParent();
  }
  const face = porterExpression(body, i);
  if (asset.isCustodianHero) {
    finishCustodianComplexion(body, asset.custodianVariant ?? 0, doorPorter);
    applyCustodianVariant(body, asset.custodianVariant ?? 0, i, doorPorter);
  } else if (residence) {
    finishResidenceSkin(body,asset.index);
  }
  root.add(body);
  const mixer = new T.AnimationMixer(body),
    actions = Object.fromEntries(
      asset.clips.map((c) => [c.name, mixer.clipAction(c)]),
    );
  body.updateMatrixWorld(true);
  body.traverse((m) => {
    if (m.isSkinnedMesh) {
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      m.skeleton.update();
    }
  });
  const boundsCache = doorPorter ? fireDoorBounds : bindBounds;
  let bounds = boundsCache.get(asset.model);
  if (!bounds) {
    bounds = new T.Box3().setFromObject(body, true);
    boundsCache.set(asset.model, bounds);
  }
  const scale = infectedHeight(i) / (bounds.max.y - bounds.min.y);
  body.scale.multiplyScalar(scale);
  body.position.set(
    -(bounds.max.x + bounds.min.x) * 0.5 * scale,
    -bounds.min.y * scale,
    -(bounds.max.z + bounds.min.z) * 0.5 * scale,
  );
  const bindY = body.position.y;
  const bones = [];
  body.traverse((o) => {
    if (o.isBone) bones.push(o);
  });
  const named = (...patterns) =>
    patterns
      .map((pattern) => bones.find((b) => pattern.test(b.name)))
      .find(Boolean);
  const head = named(/^Head$/, /HumanHead$/),
    spine = named(/^Spine3$/, /HumanSpine2$/),
    hips = named(/^Hips$/, /HumanPelvis$/);
  const character= residence && head && spine ? residentCharacter(head,spine,i,doorPorter) : null;
  if (dressing) fitListenerDressing(dressing, head);
  if (respirator && head) {
    root.updateMatrixWorld(true);
    // The headpiece follows the skull; the canister rests at the belt.
    // Blend the scanned hose between those joints so it bends when the caller looks up.
    const anchor = head.getWorldPosition(new T.Vector3());
    anchor.y += 0.08;
    anchor.z += 0.07;
    const maskSkeleton = new T.Skeleton([head, hips]);
    respirator.updateMatrixWorld(true);
    respirator.traverse((part) => {
      if (!part.isMesh) return;
      const geo = part.geometry.clone().applyMatrix4(part.matrixWorld);
      const pos = geo.getAttribute("position"),
        indices = new Uint16Array(pos.count * 4),
        weights = new Float32Array(pos.count * 4);
      for (let n = 0; n < pos.count; n++) {
        const t = T.MathUtils.smoothstep(pos.getY(n), -0.7, -0.13);
        indices[n * 4 + 1] = 1;
        weights[n * 4] = t;
        weights[n * 4 + 1] = 1 - t;
      }
      geo.setAttribute("skinIndex", new T.Uint16BufferAttribute(indices, 4));
      geo.setAttribute("skinWeight", new T.Float32BufferAttribute(weights, 4));
      const mesh = new T.SkinnedMesh(geo, part.material);
      mesh.name = "Caller respirator";
      mesh.position.copy(anchor);
      mesh.rotation.x = -0.04;
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      root.add(mesh);
      mesh.updateMatrixWorld(true);
      mesh.bind(maskSkeleton, mesh.matrixWorld);
    });
  }
  fitGrinderGoggles(asset.goggles, head, asset.index, i, caller, dressing);
  const headwear = i === 3 ? asset.outfit : i === 4 && !doorPorter ? asset.helmet : null;
  if (head && headwear) {
    // Fit the headgear in model space, then keep that bind pose on the animated skull.
    root.updateMatrixWorld(true);
    const hat = headwear.clone(true),
      skull = head.getWorldPosition(new T.Vector3());
    const crown = new T.Box3(),
      vertices = [];
    body.traverse((m) => {
      if (!m.isSkinnedMesh) return;
      const boneIndex = m.skeleton.bones.indexOf(head);
      if (boneIndex < 0) return;
      const joints = m.geometry.attributes.skinIndex,
        weights = m.geometry.attributes.skinWeight;
      for (let n = 0; n < joints.count; n++) {
        for (let k = 0; k < 4; k++) {
          if (
            joints.getComponent(n, k) !== boneIndex ||
            weights.getComponent(n, k) < 0.4
          )
            continue;
          const vert = m
            .getVertexPosition(n, new T.Vector3())
            .applyMatrix4(m.matrixWorld);
          vertices.push(vert);
          crown.expandByPoint(vert);
          break;
        }
      }
    });
    if (vertices.length) {
      const top = crown.max.y;
      crown.makeEmpty();
      for (const vert of vertices)
        if (vert.y > top - 0.065) crown.expandByPoint(vert);
      crown.getCenter(skull);
      skull.y = top - (i === 4 ? 0.085 : 0.023);
    } else skull.y = (bounds.max.y - bounds.min.y) * scale - 0.025;
    hat.name = i === 4 ? "Maintenance hard hat" : "Fisherman hat";
    hat.scale.setScalar(i === 4 ? 1 : 0.97);
    hat.position.copy(skull);
    if (i === 4) hat.rotation.set(-0.025, 0.07, -0.045);
    else hat.rotation.set(0.06, 0.13 * i, i % 2 ? 0.09 : -0.078);
    hat.traverse((m) => {
      if (m.isMesh) {
        m.castShadow = m.receiveShadow = true;
        m.material = m.material.clone();
        m.material.color.multiplyScalar(i === 4 ? 0.72 : 0.44);
      }
    });
    root.add(hat);
    head.attach(hat);
  }
  const volumes = [],
    feet = new Map();
  function volume(bone, r, part, end, side) {
    if (bone) volumes.push({ bone, r, part, end, side, pos: new T.Vector3() });
  }
  volume(head, 0.175, "head");
  volume(spine, 0.24, "torso");
  volume(hips, 0.21, "torso");
  volume(named(/^Spine1$/, /HumanSpine1$/), 0.22, "torso");
  for (const [side, abbr] of [
    ["Left", "L"],
    ["Right", "R"],
  ]) {
    const joints = [
      [side + "Arm", abbr + "ArmUpperarm"],
      [side + "ForeArm", abbr + "ArmForearm"],
      [side + "Hand", abbr + "ArmPalm"],
      [side + "UpLeg", abbr + "(?:Leg)?Thigh"],
      [side + "Leg", abbr + "(?:Leg)?Calf"],
      [side + "Foot", abbr + "(?:Leg)?Foot"],
    ].map(([a, b]) => named(new RegExp("^" + a + "$"), new RegExp(b + "$")));
    if (joints.slice(3).every(Boolean))
      feet.set(side.toLowerCase(), legContact(...joints.slice(3)));
    volume(joints[0], 0.16, "arm", joints[1], side.toLowerCase());
    volume(joints[1], 0.135, "arm", joints[2], side.toLowerCase());
    volume(joints[3], 0.19, "leg", joints[4], side.toLowerCase());
    volume(joints[4], 0.17, "leg", joints[5], side.toLowerCase());
  }
  const gait = infectedGait(i, spine, head, [
    {bone:named(/^LeftArm$/, /LArmUpperarm$/), side:1},
    {bone:named(/^RightArm$/, /RArmUpperarm$/), side:-1},
  ], residence, doorPorter ? named(/^Neck$/) : null);
  const fingers = infectedFingers(bones, asset.index);
  const eyes = infectedEyes(i, named(/HeadLEyelid$/), named(/HeadREyelid$/),
    named(/^Base_HumanLEye$/), named(/^Base_HumanHeadREye$/));
  const breath = infectedBreath(i);
  const ribcage = breathingJoints(spine, named(/^Neck$/, /HumanNeck$/), [
    named(/^LeftShoulder$/, /LArmCollarbone$/), named(/^RightShoulder$/, /RArmCollarbone$/),
  ], named(/HumanHeadJaw$/));
  const corner = cornerStep(feet);
  const stride = stridePlant(feet,residence ? terrain : null);
  const soles = volumes.filter(v => v.part === "leg" && v.end?.name.endsWith("Foot")).map(v => v.end);
  const solePoint = new T.Vector3();
  let footprint;
  function attachShadow(material) {
    if (!footprint) {
      footprint = infectedFootprint(root, head, spine, soles, material, terrain);
      footprint.update();
    }
    return footprint.mesh;
  }
  const gestureArms = [], roomHands = [];
  // Both assets use different bone names. Their tagged arm chains identify the same joints.
  for (const side of ["left", "right"]) {
    const [upper, fore] = volumes.filter(v => v.part === "arm" && v.side === side);
    if (!upper?.end || !fore?.end) continue;
    const sign = side === "left" ? 1 : -1;
    if (residence) {
      const leg = volumes.find(v=>v.part==="leg" && v.side===side);
      if (leg?.end) {
        const prefix=fore.end.name;
        roomHands.push({
          side,knee:leg.end,hip:leg.bone,wrist:fore.end,chain:legContact(upper.bone,fore.bone,fore.end),
          jamb:doorPorter ? {shoulder:upper.bone,elbow:fore.bone,chain:legContact(upper.bone,fore.bone,fore.end),
            digits:bones.filter(b=>b.name.startsWith(prefix) && b!==fore.end)} : null,
        });
      }
    }
    gestureArms.push({
      joint: upper.bone, end: fore.bone, sign,
      queueDir: new T.Vector3(sign * .22,-.86,.13).normalize(),
      feelDir: new T.Vector3(sign * .46, -.53, .57).normalize(),
      callDir: new T.Vector3(sign * .72, .12, .58).normalize(),
      guardDir: new T.Vector3(sign * .30, -.22, .84).normalize(),
      passDir: new T.Vector3(sign * (asset.index === 1 ? .32 : -.10), -.94, -.31).normalize(),
      soreDir: new T.Vector3(sign * .095,-.95,.29).normalize(),
      base: new T.Quaternion(),
    }, {
      joint: fore.bone, end: fore.end, sign,
      forearm: true,
      runDir: new T.Vector3(sign * -.08, .27, .96).normalize(),
      queueDir: new T.Vector3(-sign * .35,.81,.09).normalize(),
      feelDir: new T.Vector3(-sign * .13, .12, .98).normalize(),
      callDir: new T.Vector3(-sign * .47, .78, .16).normalize(),
      guardDir: new T.Vector3(-sign * .45, .95, asset.index === 1 ? .74 : .13).normalize(),
      passDir: new T.Vector3(-sign * .12, .33, .91).normalize(),
      soreDir: new T.Vector3(-sign * .31,-.055,.94).normalize(),
      base: new T.Quaternion(),
    });
  }
  const armStart = new T.Vector3(),
    armDir = new T.Vector3(),
    armGoal = new T.Vector3();
  const armTurn = new T.Quaternion(),
    armParent = new T.Quaternion(),
    armBlend = new T.Quaternion();
  const jambWrist=doorPorter && named(/^RightHand$/), jambFinger=doorPorter && named(/^RightHandMiddle2$/);
  const alongJamb=new T.Vector3(1,-.22,-.09).normalize();
  const jambHand = doorPorter && roomHands.find(hand => hand.side === "right");
  const jambUpper = doorPorter && gestureArms.find(arm => arm.sign === -1 && !arm.forearm);
  const jambElbow = new T.Vector3(-.44,-.88,.15).normalize();
  function alignJambHand(grip) {
    if (!jambFinger) return;
    jambWrist.getWorldPosition(armStart);
    jambFinger.getWorldPosition(armDir).sub(armStart).normalize();
    armTurn.setFromUnitVectors(armDir,alongJamb);
    const angle = Math.acos(T.MathUtils.clamp(armDir.dot(alongJamb),-1,1));
    armBlend.identity().slerp(armTurn,grip*Math.min(1,.70/Math.max(.001,angle)));
    jambWrist.parent.getWorldQuaternion(armParent);
    armTurn.copy(armParent).invert().multiply(armBlend).multiply(armParent);
    jambWrist.quaternion.premultiply(armTurn);
  }
  const handTarget = new T.Vector3(), thighTarget = new T.Vector3();
  const offHand = new T.Vector3();
  const palm = new T.Vector3(), elbow = new T.Vector3(), shoulder = new T.Vector3(), finger = new T.Vector3();
  function clearDoorFrame(hand) {
    const {jamb,wrist}=hand;
    wrist.getWorldPosition(palm);
    jamb.elbow.getWorldPosition(elbow);
    jamb.shoulder.getWorldPosition(shoulder);
    const wall=fireDoorArmBarrier(shoulder,elbow,palm,root.position.y);
    if (!wall) return;
    // The IK preserves wrist orientation. Reserve room for the actual curled
    // or extended knuckles, including the skin past the distal finger joints.
    let depth=wall.edge+.052-palm.dot(wall.normal);
    for (const digit of jamb.digits) {
      digit.getWorldPosition(finger);
      depth=Math.max(depth,wall.edge+.034-finger.dot(wall.normal));
    }
    if (depth<=0 && wall.penetration(elbow)<=0) return;
    handTarget.copy(palm).addScaledVector(wall.normal,Math.max(0,depth));
    jamb.chain.capture();
    jamb.chain.pin(handTarget,1,null,wall);
  }
  function atJamb(target,door) {
    const brace = door.ajarBrace ?? 0;
    return target.set(
      T.MathUtils.lerp(door.gripX, DOOR.x - DOOR.w / 2 + .03, brace),
      root.position.y + T.MathUtils.lerp(.99 + .06 * door.peek, .79, brace),
      T.MathUtils.lerp(door.gripZ, DOOR.z - .36, brace),
    );
  }
  const recoveryPose = residence && terrain ? residentPose(root,body,hips,spine,head,feet,roomHands,terrain) : null;
  const pounceArm = new T.Vector3(), pounceFeet = new Map();
  for (const side of feet.keys()) pounceFeet.set(side,new T.Vector3());
  const pounceFloor = (x,z) => terrain.surfaceAt(x,z,root.position.y)+.078;
  const doorHeel = new T.Vector3(), doorLanding = new T.Vector3();
  const catchAnchor = new T.Vector3();
  let catchPinned = false;
  let lastDoorPhase = Infinity;
  let armsRaised = false;
  function aimArm(arm, direction, weight) {
    arm.base.copy(arm.joint.quaternion);
    arm.joint.getWorldPosition(armStart);
    arm.end.getWorldPosition(armDir).sub(armStart).normalize();
    armGoal.copy(direction).applyQuaternion(root.quaternion);
    armTurn.setFromUnitVectors(armDir, armGoal);
    arm.joint.parent.getWorldQuaternion(armParent);
    armBlend.identity().slerp(armTurn, weight);
    armTurn.copy(armParent).invert().multiply(armBlend).multiply(armParent);
    arm.joint.quaternion.premultiply(armTurn);
    arm.raised = true;
    armsRaised = true;
  }
  function posePounce(lunge,door) {
    const {load,launch,reach,catchStep,forward,arm:injury}=lunge;
    const lead = asset.index===0 ? "left" : "right";
    const sin=Math.sin(root.rotation.y), cos=Math.cos(root.rotation.y);
    for (const [side,foot] of feet) {
      pounceFeet.get(side).copy(foot.capture());
    }
    const phase=door?.phase;
    if (!lunge.missed || lunge.phase < LUNGE_CATCH_PLANT) catchPinned = false;
    if (door && phase < lastDoorPhase) doorHeel.copy(pounceFeet.get("right"));
    body.position.y -= .225*load+.17*launch+.25*catchStep+.12*(door?.stagger ?? 0);
    gait.pounce(lunge,lead==="left" ? 1 : -1);
    for (const [side,foot] of feet) {
      const front = side===lead;
      const point = pounceFeet.get(side);
      const travel = forward*(front ? .152*launch+.085*catchStep : -.18*launch);
      const spread = (side==="left" ? 1 : -1)*(.112*catchStep+.041*load)*forward;
      let dx=travel*sin+spread*cos, dz=travel*cos-spread*sin;
      let floor=terrain.surfaceAt(point.x+dx,point.z+dz,root.position.y);
      const oldFloor=terrain.surfaceAt(point.x,point.z,root.position.y);
      if (Math.abs(floor-oldFloor)>.41) {
        dx=dz=0;
        floor=oldFloor;
      }
      const natural=point.y-oldFloor;
      let lift=(front ? .161 : .127)*launch;
      if (door) {
        if (front) {
          lift=.18*T.MathUtils.smoothstep(phase,.14,.34)*(1-T.MathUtils.smoothstep(phase,.38,.51));
          if (phase>=.49 && (lastDoorPhase<.49 || phase<lastDoorPhase)) doorLanding.set(point.x+dx,0,point.z+dz);
          if (phase>=.49) {
            const plant=1-T.MathUtils.smoothstep(phase,.62,.83);
            dx=T.MathUtils.lerp(dx,doorLanding.x-point.x,plant);
            dz=T.MathUtils.lerp(dz,doorLanding.z-point.z,plant);
          }
        } else {
          const toe=1-T.MathUtils.smoothstep(phase,.23,.40);
          dx=T.MathUtils.lerp(dx,doorHeel.x-point.x,toe);
          dz=T.MathUtils.lerp(dz,doorHeel.z-point.z,toe);
          lift=.14*T.MathUtils.smoothstep(phase,.41,.57)*(1-T.MathUtils.smoothstep(phase,.64,.83));
        }
      }
      let y=floor+Math.max(.068,natural)+lift;
      if (!front && lunge.missed && lunge.phase >= LUNGE_CATCH_PLANT) {
        if (!catchPinned) {
          catchAnchor.set(point.x+dx,floor+Math.max(.068,natural),point.z+dz);
          catchPinned = true;
        }
        // Hold the catch shoe over its tread while the torso drifts. Release
        // the anchor by the end of the clip so the next stride can start cleanly.
        const release = T.MathUtils.smoothstep(lunge.phase,.94,1);
        dx = T.MathUtils.lerp(catchAnchor.x-point.x,dx,release);
        dz = T.MathUtils.lerp(catchAnchor.z-point.z,dz,release);
        y = T.MathUtils.lerp(catchAnchor.y,y,release);
      }
      foot.apply(true,dx,y-point.y,dz,false,pounceFloor);
    }
    const reachLoad=.85*reach*(1-.42*injury);
    const catchLoad=.57*catchStep;
    const fold=(1-forward)*Math.max(launch,.8*load,catchStep);
    const gripLoad=door ? door.grip*(1-T.MathUtils.smoothstep(phase,.12,.31)) : 0;
    for (const arm of gestureArms) {
      const guarded=(character?.armLoad(arm.sign) ?? 0)*(.19+.61*load);
      const open=arm.sign*(arm.forearm ? -.12*reach+.32*catchStep : .21+.23*catchStep);
      const height=arm.forearm ? -.055-.42*catchStep : -.10-.47*catchStep;
      pounceArm.set(T.MathUtils.lerp(open,arm.sign*(arm.forearm ? -.28 : .17),fold),
        T.MathUtils.lerp(height,arm.forearm ? .72 : -.74,fold),
        T.MathUtils.lerp(.92-.54*catchStep,.28,fold)).normalize();
      pounceArm.lerp(arm.soreDir,guarded).normalize();
      const weight=Math.min(.98,reachLoad+catchLoad+.31*load+.77*fold);
      // The door target already solves the right elbow. Applying independent
      // forearm aim as well would rotate its bend behind the shoulder.
      const free = door && arm.sign === -1 && arm.forearm ? 1-door.strength : 1;
      const brace = arm === jambUpper ? gripLoad : 0;
      if (brace) pounceArm.lerp(jambElbow,brace).normalize();
      if (free > 0) aimArm(arm,pounceArm,Math.max(weight,brace*.88)*free);
    }
    if (door) {
      lastDoorPhase=phase;
      // Aim for the shoulder seen at commitment. A sidestep leaves the arm
      // reaching into empty space. The other hand tears off the jamb later.
      for (const hand of roomHands) {
        const leading=hand.side==="left";
        const extension=leading
          ? T.MathUtils.smootherstep(phase,.10,.37)*(1-T.MathUtils.smoothstep(phase,.56,.78))
          : T.MathUtils.smootherstep(phase,.34,.59)*(1-T.MathUtils.smoothstep(phase,.68,.90));
        const aim=door.strikeTarget;
        if (!aim) continue;
        const side=leading ? .13 : -.22, short=leading ? .19 : .24;
        handTarget.set(aim.x+side*cos-short*sin,aim.y-(leading ? .29 : .44),aim.z-side*sin-short*cos);
        let weight=extension;
        if (!leading) {
          const clutch=T.MathUtils.smoothstep(phase,.025,.15)*(1-T.MathUtils.smoothstep(phase,.32,.53));
          offHand.set(root.position.x-.23*cos+.09*sin,root.position.y+1.08,root.position.z+.23*sin+.09*cos);
          handTarget.lerp(offHand,clutch);
          handTarget.lerp(atJamb(offHand,door),door.grip);
          weight=Math.max(weight,clutch,door.grip);
        }
        if (door.stagger) {
          const spread=leading ? .31 : -.34, ahead=leading ? .28 : .24;
          offHand.set(root.position.x+spread*cos+ahead*sin,root.position.y+(leading ? .90 : .81),
            root.position.z-spread*sin+ahead*cos);
          handTarget.lerp(offHand,door.stagger);
          weight=Math.max(weight,door.stagger*.9);
        }
        if (!weight) continue;
        hand.chain.capture();
        hand.chain.pin(handTarget,forward*weight*(1-.40*injury),null,door.insideJamb);
        if (!leading && gripLoad) alignJambHand(gripLoad);
      }
    }
  }
  const bracePose = emptyBracePose();
  const distal = new T.Vector3(),
    limbBase = new T.Quaternion();
  const clips = infectedClips(actions);
  const gaitActions = [actions.walk, actions.run].filter(Boolean);
  const handActions = [...gaitActions, actions.attack].filter(Boolean);
  let swipeProgress = 0, stepSink;
  function plantSole(foot, take, weight, kind = "stride") {
    const bone = soles[foot];
    if (bone) stepSink?.(solePoint.setFromMatrixPosition(bone.matrixWorld), take, weight, kind);
  }
  let key = "",
    flinch = 0,
    localBalanceAge = Infinity,
    localFall = null,
    sign = 1,
    collapse = 0,
    base = null,
    kickPart = "torso",
    kickSide,
    limb = null,
    appliedLimb = null;
  let gaze = 0;
  let filteredSpeed = 0, hitAgeLocal = Infinity, pitchKick = 0;
  const wobble = (i * 1.37) % 6;
  function choose(next, immediate = false, at = mixer.time) {
    if (next === key) return;
    const prior = actions[key],
      action = actions[next];
    if (!action) return;
    clips.start(next, at, immediate);
    const restartTime = action.enabled && action.getEffectiveWeight() > 0 ? action.time : null;
    action.reset().setEffectiveWeight(1).play();
    if (next === "attack" || next === "death") {
      action.setLoop(T.LoopOnce, 1);
      action.clampWhenFinished = true;
    } else if (next === "walk" || next === "run") {
      const phase = key === "walk" || key === "run" ? prior.time / prior.getClip().duration : gait.phaseOffset;
      action.time = restartTime ?? phase * action.getClip().duration;
    }
    else action.time = (wobble * 0.17) % action.getClip().duration;
    key = next;
  }
  const otherClips = Object.values(actions).filter(
    (action) => action !== actions.death,
  );
  let restPose = 0, glarePose = 0;
  let settled = false;
  const settledWorld = new T.Matrix4();
  function lowerArms() {
    if (armsRaised)
      for (const arm of gestureArms) if (arm.raised) {
        arm.joint.quaternion.copy(arm.base);
        arm.raised = false;
      }
    armsRaised = false;
  }
  function reset() {
    lastDoorPhase=Infinity;
    catchPinned=false;
    recoveryPose?.reset();
    face?.reset();
    character?.reset();
    fingers.restore();
    eyes?.reset();
    breath.reset();
    ribcage.restore();
    ground.reset();
    corner.reset();
    stride.reset();
    swipeProgress = 0;
    settled = false;
    for (const foot of feet.values()) foot.restore();
    for (const hand of roomHands) { hand.jamb?.chain.restore(); hand.chain.restore(); }
    restPose = glarePose = 0;
    if (base) {
      spine.quaternion.copy(base[0]);
      head.quaternion.copy(base[1]);
    }
    if (appliedLimb) appliedLimb.quaternion.copy(limbBase);
    lowerArms();
    gait.reset();
    limb = appliedLimb = null;
    mixer.stopAllAction();
    mixer.time = 0;
    clips.reset();
    key = "";
    flinch = collapse = gaze = 0;
    localBalanceAge = Infinity;
    filteredSpeed = pitchKick = 0;
    hitAgeLocal = Infinity;
    localFall = null;
    base = null;
    body.position.y = bindY;
    body.rotation.set(0, 0, 0);
    choose("idle");
  }
  function hit(direction, part, bone, side) {
    character?.hit(part,side);
    localFall = localBalanceAge < impactBalanceSeconds
      ? {age:localBalanceAge,side:sign,part:kickPart} : null;
    breath.cut();
    settled = false;
    limb = part === "arm" || part === "leg" ? bone : null;
    flinch = 1;
    sign =
      Math.sin(root.rotation.y) * direction.z -
        Math.cos(root.rotation.y) * direction.x >=
      0
        ? 1
        : -1;
    if (side) sign = side === "left" ? -1 : 1;
    kickSide = side;
    kickPart = part;
    if (residence) {
      hitAgeLocal = 0;
      const yaw = root.rotation.y;
      pitchKick = Math.sin(yaw) * direction.x + Math.cos(yaw) * direction.z;
    }
    localBalanceAge = part === "torso" || part === "head" ? 0 : Infinity;
  }
  if (!asset.isCustodianHero && asset.wardrobe) fitNightShiftWardrobe(asset.wardrobe, body, asset.index, i, caller, shunter ? asset.yardWardrobe : null,doorPorter);
  const ground = fallGround(root, body, asset.index, terrain);
  const updateBounds = [];
  root.updateMatrixWorld(true);
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const updateBound = trackSkinBounds(mesh);
    if (updateBound) {
      updateBound();
      updateBounds.push(updateBound);
    }
  });
  function update(dt, state, onStep, onBreath) {
    if (residence) filteredSpeed = T.MathUtils.damp(filteredSpeed, state.speed ?? 0, 12, dt);
    character?.update(dt,state);
    const listenAge = Number.isFinite(state.poseTime) && Number.isFinite(state.listenerAt)
      ? Math.max(0, state.poseTime - state.listenerAt) : 0;
    const incident = state.balance;
    if (!state.down) localFall = null;
    const fallAge = state.fallAge ?? Infinity;
    const carryAge = incident ? state.poseTime-fallAge-incident.at
      : state.balance === undefined ? localFall?.age : undefined;
    const carry = state.down && carryAge >= 0 && carryAge < impactBalanceSeconds
      ? 1-T.MathUtils.smootherstep(fallAge,0,deathBlendSeconds) : 0;
    const priorHit = incident ?? localFall;
    const carriedRecoil = carry ? recoilAt(Math.max(0,1-carryAge*3.2))*carry : 0;
    if (carry) flinch = 0;
    const hitAge = incident ? state.poseTime - incident.at : state.balance === undefined ? localBalanceAge : Infinity;
    const balancing = hitAge >= 0 && hitAge < impactBalanceSeconds && !state.down;
    if (incident && balancing) {
      // A peer joining during the recovery rebuilds the original recoil as well as its follow-through.
      flinch = Math.max(0, 1 - hitAge * 3.2);
      sign = incident.side;
      kickPart = incident.part;
      kickSide = undefined;
      limb = null;
    }
    localBalanceAge = state.down ? Infinity : localBalanceAge + dt;
    const regularBreath = breath.sample(state, flinch, onBreath);
    const inhale = state.listener === "search" && !state.down && !state.attacking && !flinch
      ? breathLevel(listenAge * listenerInhaleRate) : regularBreath;
    ribcage.restore();
    if (!state.down) ground.standing();
    restPose = T.MathUtils.damp(
      restPose,
      state.sleeping && !state.yardLurker ? (state.listening ? 0.4 : 1) : 0,
      5,
      dt,
    );
    glarePose = T.MathUtils.damp(glarePose, state.dazzled && !state.down ? 1 : 0, 8, dt);
    gaze = T.MathUtils.damp(gaze, state.down ? 0 : state.gaze || 0, 7, dt);
    const terminal =
      state.down &&
      actions.death &&
      Number.isFinite(state.fallAge) &&
      state.fallAge >= fallDuration;
    root.updateWorldMatrix(true, false);
    if (terminal) {
      if (settled && !state.hydrate && root.matrixWorld.equals(settledWorld)) {
        // Future transitions still use the same mixer clock after a rewind or reset.
        mixer.time += dt * mixer.timeScale;
        return;
      }
    }
    settled = false;
    for (const foot of feet.values()) foot.restore();
    for (const hand of roomHands) { hand.jamb?.chain.restore(); hand.chain.restore(); }
    recoveryPose?.restore();
    if (base) {
      spine.quaternion.copy(base[0]);
      head.quaternion.copy(base[1]);
    }
    if (appliedLimb) {
      appliedLimb.quaternion.copy(limbBase);
      appliedLimb = null;
    }
    lowerArms();
    gait.restore();
    fingers.restore();
    body.position.y = bindY;
    const previousAction = key;
    const poseTime = state.poseTime ?? mixer.time + dt;
    if (state.down && !actions.death) {
      choose("idle");
      collapse = Math.min(1, collapse + dt * 1.55);
      const k = collapse * collapse * (3 - 2 * collapse);
      body.rotation.x = k * 1.48;
      body.rotation.z = k * 0.27 * sign;
      body.position.y = bindY + 0.12 * k;
    } else
      choose(
        state.down
          ? "death"
          : state.attacking
            ? "attack"
            : state.gaitClip ?? measuredGait(state.speed),
        state.hydrate || state.clipBlend !== undefined,
        poseTime - dt,
      );
    const a = actions[key];
    if (key === "attack") {
      a.setDuration(state.attackLength);
      if (previousAction !== key && Number.isFinite(state.attackRemaining)) {
        const elapsed = Math.max(0, state.attackLength - state.attackRemaining);
        a.time = elapsed * a.timeScale;
        if (elapsed > 0.12 && state.clipBlend === undefined) clips.start(key, poseTime, true);
      }
      if (state.doorAmbush)
        a.time=Math.max(0,state.doorAmbush.phase*a.getClip().duration-dt*a.timeScale);
    } else if (key === "walk" || key === "run")
      a.timeScale = T.MathUtils.clamp(
        ((residence ? filteredSpeed : state.speed) * gait.cadence * infectedHeight(asset.index)) /
          (infectedHeight(i) * (key === "run" ? 2.25 : 1)),
        0.65,
        1.28,
      );
    else if (key === "death") {
      a.setDuration(fallDuration);
      if (Number.isFinite(state.fallAge)) {
        a.paused = true;
        a.time = Math.min(a.getClip().duration, state.fallAge * a.timeScale);
      }
    } else a.timeScale = 1;
    if (!state.down && Number.isFinite(state.clipTime)) {
      // A frame snapshot carries the host mixer's time in seconds of the source clip.
      const start = state.clipTime + ((state.poseAge ?? 0) - dt) * a.timeScale;
      a.time =
        start < 0 && (key === "idle" || key === "run" || key === "walk")
          ? T.MathUtils.euclideanModulo(start, a.getClip().duration)
          : Math.max(0, start);
    }
    clips.sample(key, poseTime, state.clipBlend);
    mixer.update(state.down && collapse === 1 ? 0 : dt);
    ribcage.pose(inhale);
    if (character) eyes?.pose(state,character.eyeOffset(),0,true);
    else eyes?.pose(state);
    if (!base) base = [new T.Quaternion(), new T.Quaternion()];
    base[0].copy(spine.quaternion);
    base[1].copy(head.quaternion);
    const phase = a.time / a.getClip().duration;
    const upright = state.down
      ? (clips.active?.to === "death" ? 1-T.MathUtils.smootherstep(fallAge,0,deathBlendSeconds) : 0)
      : 1;
    if (upright) {
      // The injured shoulder loads over the supporting shoe. A late join can
      // reproduce that pose directly from the shared clip and room clocks.
      const age = Number.isFinite(state.poseTime) ? state.poseTime - (state.breathOrigin ?? 0) : mixer.time;
      const rest = age * 1.35 + wobble;
      const restLoad = Math.sin(rest);
      let step = restLoad;
      for (const gaitAction of gaitActions) {
        const weight = gaitAction.getEffectiveWeight();
        if (weight > 0) {
          const gaitPhase = gaitAction.time / gaitAction.getClip().duration;
          step += (Math.sin(gaitPhase * Math.PI * 2) - restLoad) * weight;
        }
      }
      const hurt = state.wounded ? 1 : 0.28;
      spine.rotateZ(upright * hurt * (0.062 * step + 0.045) * (i % 2 ? 1 : -1));
      spine.rotateX(upright * (0.017 * Math.sin(age * .81 + wobble) + hurt * 0.035));
      spine.rotateX(upright * restPose * 0.22);
      head.rotateX(upright * restPose * 0.31);
      head.rotateZ(upright * restPose * 0.13);
      if (glarePose > 0.001) {
        spine.rotateY(-0.18 * upright * glarePose);
        spine.rotateX(-0.13 * upright * glarePose);
        head.rotateY(-0.54 * upright * glarePose);
        head.rotateZ(-0.21 * upright * glarePose);
      }
      if (!character) head.rotateY(upright * gaze * 0.32);
      head.rotateZ(
        upright * (0.018 * Math.sin(age * 1.026 + wobble) - hurt * 0.023 * step),
      );
    }
    const brace = state.brace;
    const age = state.braceAge;
    const activeBrace = brace && age >= 0 && age < braceSeconds;
    const mobile = !state.down && !state.sleeping && state.calling == null && !activeBrace;
    character?.pose(state,phase,key==="walk" || key==="run",flinch);
    if (mobile || state.down && upright) {
      const gaitStrength = state.down && carry ? Math.min(1,carryAge*3.2) : 1-flinch;
      for (const gaitAction of gaitActions) {
        if (gaitAction === a || gaitAction.getEffectiveWeight() <= 0) continue;
        const clip = gaitAction.getClip();
        const clipPhase = gaitAction.time / clip.duration;
        const weight = gaitStrength * gaitAction.getEffectiveWeight();
        gait.pose(clip.name, clipPhase, weight);
      }
      const strength = gaitStrength * a.getEffectiveWeight();
      gait.pose(key, phase, strength);
      if (residence && (key === "walk" || key === "run")) {
        const acceleration = T.MathUtils.clamp((state.speed-filteredSpeed)*.36,-.56,1);
        gait.carryWeight(phase,filteredSpeed,acceleration*strength,strength);
        if (state.fallingStep) gait.checkStride(.38 * strength);
      }
      // Outgoing attack still carries its grip as the wrist enters a fall.
      // Sample the same source times directly when rebuilding a late frame.
      if (!state.listener && !state.dazzled && !balancing && !carry &&
          !(state.entrySide && state.entryAge < 1.18) && !state.doorwayBrake && state.fingerMotion !== false) {
        for (const action of handActions) {
          const weight = action.getEffectiveWeight() * gaitStrength;
          if (!action.enabled || weight <= 0) continue;
          const clip = action.getClip();
          fingers.pose(clip.name, action.time / clip.duration, weight);
        }
      }
      if (key === "attack" && state.swipeMissed && !flinch)
        gait.missRecovery(phase, asset.index === 0 ? 1 : -1, strength);
    }
    if (!state.down && !state.attacking && !state.sleeping && !state.listener && state.calling == null) {
      if (activeBrace) gait.catchBalance(age, leftLeads(brace,root.rotation.y,i) ? 1 : -1, false);
      else if (balancing && !residence) gait.catchBalance(hitAge, sign, kickPart === "head");
    } else if (carry && !residence) {
      gait.catchBalance(carryAge,priorHit.side,priorHit.part==="head",carry);
    }
    if (state.listener && mobile && !state.attacking) {
      const reach = gait.listen(state.listener, listenAge, state.gaze || 0, 1 - flinch);
      for (const arm of gestureArms)
        if (arm.sign === 1) aimArm(arm, arm.feelDir, reach);
    } else if (state.calling != null && !state.down) {
      const lift = Math.min(1, 0.18 + state.calling * 3.2);
      spine.rotateX(-0.25 * lift);
      head.rotateX(-0.42 * lift);
      if (caller) for (const arm of gestureArms) aimArm(arm, arm.callDir, lift * .88);
    } else if (mobile && !state.attacking && state.mateAge >= 0 && state.mateAge < mateFallDuration) {
      const load = T.MathUtils.smoothstep(state.mateAge, 0, .16) *
        (1 - T.MathUtils.smoothstep(state.mateAge, mateFallPause - .1, mateFallDuration));
      gait.noticeFall(state.mateTurn, load * (1 - flinch));
    } else if (mobile && !state.attacking && state.noiseSide && state.noiseAge >= 0 && state.noiseAge < .72) {
      gait.turnToNoise(state.noiseAge, state.noiseSide, 1 - flinch);
    } else if (mobile && !state.attacking && state.entrySide && state.entryAge < 1.18) {
      const age = state.entryAge;
      const load = T.MathUtils.smoothstep(age, -.78, -.12) *
        (1 - T.MathUtils.smoothstep(age, .38, 1.18)) * (1 - flinch);
      if (load > 0) {
        const peek = T.MathUtils.smoothstep(age, -.04, .37) * load;
        gait.throughHatch(state.entrySide, load, peek);
        for (const arm of gestureArms)
          if (arm.sign === state.entrySide) aimArm(arm, arm.guardDir, load * .94);
      }
    }
    const recoil = residence ? 0 : recoilAt(flinch);
    const carried = residence ? 0 : carriedRecoil;
    const carriedRoll = (priorHit?.side ?? 0)*carried;
    const impact = residence && hitAgeLocal < .53
      ? gait.takeImpact(kickPart,hitAgeLocal+dt*.5,pitchKick,sign,
        state.down ? 1-T.MathUtils.smootherstep(fallAge,0,.16) : 1)
      : null;
    spine.rotateX(-recoil * (kickPart === "leg" ? 0.27 : 0.52) - carried*.52);
    spine.rotateZ(sign * recoil * (kickPart === "arm" ? 0.48 : 0.31) + carriedRoll*.31);
    const residentRecovery = recoveryPose && state.residentRecovery;
    const groundStep = !residentRecovery &&
      kickPart === "leg" && kickSide && (recoil > 0 || impact?.drop > .001) && !state.down;
    // Preserve the current support leg during the live transition into the death clip.
    const braceWeight = state.down ? 1-T.MathUtils.smoothstep(state.fallAge ?? 1,0,0.14) : 1;
    const bracing = braceWeight > 0 && activeBrace;
    const impactDrop = !residentRecovery && !state.down && !groundStep && !bracing ? impact?.drop ?? 0 : 0;
    if (groundStep || bracing || impactDrop > 0)
      for (const foot of feet.values()) foot.capture();
    if (groundStep) {
      body.position.y -= impact?.drop ?? recoil * .12;
      spine.rotateX(recoil * 0.46);
    }
    body.position.y -= impactDrop;
    if (bracing) {
      sampleBrace(bracePose,brace,age,root.position.x,root.position.z,root.rotation.y,i);
      body.position.y -= bracePose.drop*braceWeight;
      spine.rotateX(bracePose.forward*0.31*braceWeight);
      spine.rotateZ(-bracePose.lateral*0.26*braceWeight);
      head.rotateX(bracePose.forward*0.14*braceWeight);
    }
    head.rotateX(-recoil * (kickPart === "head" ? 0.66 : 0.24) - carried*(priorHit?.part==="head" ? .66 : .24));
    head.rotateZ(sign * recoil * 0.24 + carriedRoll*.24);
    if (limb && (residence ? impact?.contact > 0 : flinch > 0)) {
      limbBase.copy(limb.quaternion);
      const reach = impact ? impact.contact*.52 : recoil;
      limb.rotateX(reach * (kickPart === "leg" ? 0.75 : 0.46));
      limb.rotateZ(sign * reach * 0.37);
      appliedLimb = limb;
    }
    // Leave the soles on the deck as the reserve worker shifts its weight up.
    // The clock comes from the room so a returning partner sees the current pose.
    let loadedKnees = false;
    const rush = state.houseRush;
    const roomRest = residence && state.roomRest;
    const door = doorPorter && state.doorAmbush;
    if (door && door.cover && !residentRecovery && !state.attacking && !groundStep && !bracing) {
      loadedKnees = true;
      for (const foot of feet.values()) foot.capture();
      body.position.y -= .19*door.crouch;
      for (const foot of feet.values()) foot.apply(true);
    } else if (!residentRecovery && roomRest && !state.down && !state.attacking && !groundStep && !bracing) {
      const {kind, attention} = roomRest;
      const release = impact ? 1-T.MathUtils.smootherstep(hitAgeLocal,.02,.28) : 1;
      const load = roomRest.load*release;
      const bentOver = kind==="heater";
      loadedKnees = state.speed < .15;
      if (loadedKnees) for (const foot of feet.values()) foot.capture();
      body.position.y -= (bentOver ? .38 : .14) * load;
      gait.waitInRoom(kind,load,attention*release);
      if (loadedKnees) for (const foot of feet.values()) foot.apply(true);
      for (const hand of roomHands) {
        if (bentOver) {
          hand.knee.getWorldPosition(handTarget);
          hand.hip.getWorldPosition(thighTarget);
          handTarget.lerp(thighTarget,.76);
          handTarget.x += Math.sin(root.rotation.y)*.088;
          handTarget.z += Math.cos(root.rotation.y)*.088;
        } else {
          if (hand.side!=="left") continue;
          handTarget.set(roomRest.wallX,root.position.y+1.14,root.position.z+.11);
        }
        hand.chain.capture();
        hand.chain.pin(handTarget,load*(bentOver && hand.side==="left" ? .78 : 1));
      }
    } else if (!door && !residentRecovery && rush?.windup && !state.attacking && !groundStep && !bracing) {
      const load = rush.windup * (1-flinch);
      if (state.speed < .15) {
        loadedKnees = true;
        for (const foot of feet.values()) foot.capture();
      }
      body.position.y -= (.31 + .045*(i % 3)) * load;
      if (loadedKnees) for (const foot of feet.values()) foot.apply(true);
      gait.riseFromCover(load,load*.46);
    } else if (mobile && !residentRecovery && !state.attacking && !groundStep && !bracing && Math.abs(state.strideLoad ?? 0) > .01) {
      const load = state.strideLoad * (1-flinch) * (1-T.MathUtils.smoothstep(state.speed,.18,.95));
      loadedKnees = state.speed < .18;
      if (loadedKnees) for (const foot of feet.values()) foot.capture();
      body.position.y -= .068*Math.abs(load);
      gait.gather(load);
      if (loadedKnees) for (const foot of feet.values()) foot.apply(true);
    } else if (!residentRecovery && state.yardLurker && !state.down && !state.attacking && !groundStep && !bracing) {
      const age = state.stirAge ?? 0, delay = .24 + .14 * (i % 3);
      const load = state.sleeping ? 1-T.MathUtils.smootherstep(age,delay,delay+1.05)
        : state.stirAge == null ? 0 : 1-T.MathUtils.smootherstep(age,0,.32);
      const glance = T.MathUtils.smoothstep(age,.04,delay) * (1-T.MathUtils.smoothstep(age,delay+.48,delay+1.16));
      if (load > 0) {
        loadedKnees = true;
        for (const foot of feet.values()) foot.capture();
        body.position.y -= (.31 + .045*(i % 3)) * load;
        gait.riseFromCover(load,glance);
        for (const foot of feet.values()) foot.apply(true);
      }
    }
    const plant = corner.sample(dt,state,root,mobile && !residentRecovery && !loadedKnees && !groundStep && !bracing && !(state.mateAge >= 0 && state.mateAge < mateFallDuration) &&
      !(state.entrySide && state.entryAge < 1.18));
    corner.orient(gait, 1-flinch);
    if (plant) corner.pose(plant,body,gait,1-flinch);
    if (!door && !residentRecovery && rush && !state.attacking && !groundStep && !bracing && !flinch) {
      // Lead with one shoulder through the opening, then catch the forward load.
      if (rush.drive > 0) gait.throughHatch(rush.side,.52*rush.drive,.36*rush.drive);
      if (rush.brake > 0) gait.checkStride(.86*rush.brake);
      for (const arm of gestureArms) if (arm.sign === rush.side)
        aimArm(arm,arm.guardDir,Math.max(.62*rush.drive,.76*rush.brake));
    }
    if (door && !residentRecovery && !state.down) gait.atFireDoor(door);
    if (residence && terrain && state.residentLunge && !state.down && !residentRecovery)
      posePounce(state.residentLunge,door);
    else {
      lastDoorPhase=Infinity;
      catchPinned=false;
    }
    if (jambHand && door?.grip>.001 && !residentRecovery && !state.down && !state.attacking) {
      aimArm(jambUpper,jambElbow,door.grip*.88);
      jambHand.chain.capture();
      jambHand.chain.pin(atJamb(handTarget,door),door.grip,null,door.insideJamb);
      alignJambHand(door.grip);
    }
    if (door && !residentRecovery && !state.down) gait.trackDoorTarget(door);
    const passing = state.shoulderPass;
    // A worker may stop halfway through the brush. The host stamps the release
    // during that stop, so let an already-loaded shoulder finish over idle.
    const settlingPass = key === "idle" && passing?.releaseAt > passing?.at &&
      state.poseTime >= passing.releaseAt;
    const queue = state.doorwayBrake ?? 0;
    const clearArms = mobile && !residentRecovery && !state.attacking && !state.listener && !state.dazzled &&
      !plant && !groundStep && !loadedKnees && !balancing && !flinch &&
      !(state.mateAge >= 0 && state.mateAge < mateFallDuration) &&
      !(state.noiseSide && state.noiseAge >= 0 && state.noiseAge < .72) &&
      !(state.entrySide && state.entryAge < 1.18);
    if (clearArms && queue > 0) {
      gait.checkStride(queue);
      for (const arm of gestureArms) aimArm(arm,arm.queueDir,.87*queue);
    } else if (clearArms && passing && (key === "walk" || key === "run" || settlingPass)) {
      const load = shoulderPassWeight(passing,state.poseTime);
      if (load > 0) {
        const age = Math.min(state.poseTime,passing.releaseAt ?? Infinity) - passing.at;
        gait.slipShoulder(passing.side, load, age);
        for (const arm of gestureArms) {
          if (arm.sign === passing.side) aimArm(arm,arm.passDir,.78 * load);
        }
      }
    } else if (character && clearArms && !rush && !impact && (key==="walk" || key==="run")) {
      const bend = key==="run" ? .27*T.MathUtils.smoothstep(filteredSpeed,1.45,2.75) : 0;
      for (const arm of gestureArms) {
        const sore=character.armLoad(arm.sign);
        if (sore>.04) aimArm(arm,arm.soreDir,.53*sore);
        else if (bend>0 && arm.forearm) aimArm(arm,arm.runDir,bend);
      }
    }
    const ordinaryStride = mobile && !residentRecovery && !loadedKnees && !plant && !groundStep && !impactDrop && !bracing && !state.attacking &&
      !state.hydrate && !state.listener && flinch === 0 && !clips.active && a.getEffectiveWeight() > .98 &&
      !(state.mateAge >= 0 && state.mateAge < mateFallDuration) && !(state.entrySide && state.entryAge < 1.18);
    stride.pose(dt, root, key, phase, state.speed, ordinaryStride && state.stridePlant !== false);
    if (bracing) {
      for (const [side,foot] of feet) {
        const offset = bracePose[side];
        foot.apply(true,offset.x*braceWeight,offset.y*braceWeight,offset.z*braceWeight);
      }
    } else if (groundStep) {
      for (const [side, foot] of feet) foot.apply(side !== kickSide);
    } else if (impactDrop > 0) {
      for (const foot of feet.values()) foot.apply(true);
    }
    const caught = recoveryPose?.pose(residentRecovery,state.down ? fallAge : Infinity);
    if (doorPorter && !residentRecovery && !state.down && (state.attacking || !door))
      for (const hand of roomHands) clearDoorFrame(hand);
    // Store only an unmoving, fully blended pose, after any last hit reaction.
    settled =
      !!terminal &&
      flinch === 0 &&
      a.time === a.getClip().duration &&
      a.getEffectiveWeight() === 1 &&
      otherClips.every(
        (clip) => !clip.isScheduled() || clip.getEffectiveWeight() === 0,
      );
    if (settled) settledWorld.copy(root.matrixWorld);
    flinch = Math.max(0, flinch - dt * 3.2);
    hitAgeLocal += dt;
    face?.pose(state, inhale, character?.eyeOffset() ?? 0);
    root.updateMatrixWorld(true);
    const landing = state.down && key === "death"
      ? ground.settle(state.fallAge ?? a.time / a.timeScale, state.hydrate, fallDuration, settled)
      : caught;
    for (const updateBound of updateBounds) updateBound();
    for (const h of volumes) {
      h.pos.setFromMatrixPosition(h.bone.matrixWorld);
      if (h.end)
        h.pos.lerp(distal.setFromMatrixPosition(h.end.matrixWorld), 0.5);
    }
    footprint?.update();
    stepSink = onStep;
    if (key === "attack") {
      // Phase is the authored clip clock, even when solo stretches the swipe.
      // A seek hydrates the current pose silently. Crossed contacts stay spent
      // through small backward corrections or an interrupted blend.
      if (previousAction !== key) swipeProgress = phase;
      else if (state.hydrate) swipeProgress = Math.max(swipeProgress,phase);
      if (!mobile || groundStep || bracing || flinch > 0) swipeProgress = 1;
      const advance = phase-swipeProgress;
      if (onStep && dt > 0 && swipeProgress < swipePlantPhase && phase >= swipePlantPhase &&
          advance <= Math.min(.18,(dt+.04)/state.attackLength)) {
        const lead = asset.index === 1 ? 1 : 0;
        plantSole(lead,2*(i%3)+lead,.34,"strike");
      }
      if (onStep && state.residentLunge && state.swipeMissed && dt > 0 &&
          swipeProgress < LUNGE_CATCH_PLANT && phase >= LUNGE_CATCH_PLANT &&
          advance > 0 && advance <= .19) {
        const catchFoot = asset.index === 1 ? 0 : 1;
        plantSole(catchFoot,2*(i%3)+catchFoot,.92,"catch");
      }
      swipeProgress = Math.max(swipeProgress,phase);
    }
    gait.footfall(key, phase, mobile && (!residentRecovery || residentRecovery.age < .22) &&
      !state.hydrate && !groundStep && !bracing, onStep && plantSole);
    stepSink = undefined;
    return landing;
  }
  reset();
  return {
    root,
    attachShadow,
    update,
    reset,
    hit,
    volumes,
    get corner() { return corner.current; },
    get breathCut() { return breath.interrupted; },
    get clipBlend() { return clips.active; },
    get plantedSide() {
      if (key === "walk" || key === "run")
        return actions[key].time / actions[key].getClip().duration < .5 ? "left" : "right";
      return undefined;
    },
    get clipTime() {
      return actions[key]?.time ?? 0;
    },
    get action() {
      return key;
    },
  };
}
