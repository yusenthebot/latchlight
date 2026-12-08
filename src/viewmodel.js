import * as T from "three/webgpu";
import { eveningSky, workshopEnvironment, shotLight } from "./lighting.js";
import { rifleSockets, weaponSockets, zeroedBore } from "./rifle-sockets.js";
import { weaponClearance } from "./near-wall.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createRoomFill, createSupportArm } from "./first-person-rig.js";
import { createWeaponInteractions } from "./weapon-interactions.js";

// A separate camera keeps the foreground rig clear of walls while preserving the bodycam lens pass.
import { createParticles } from "./particles.js";

export function finishMap(source, process) {
  const image = source.image;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) return source;
  process(context, image);
  const map = source.clone();
  map.source = new T.TextureSource(canvas);
  map.needsUpdate = true;
  return map;
}

function weaponWear(context, image) {
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, image.width, image.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    // glTF packs roughness in green and metalness in blue. Open up the
    // roughness range and tighten highlights on exposed steel particularly.
    const mask = T.MathUtils.smoothstep(pixels.data[i+2] / 255, .12, .73);
    const detail = pixels.data[i+1] / 255;
    const steel = T.MathUtils.clamp(.37 + (detail - .47) * .96, .24, .52);
    const polymer = T.MathUtils.lerp(.78, .88, detail);
    pixels.data[i+1] = Math.round(T.MathUtils.lerp(polymer, steel, mask) * 255);
    pixels.data[i+2] = Math.round(mask * T.MathUtils.lerp(.90, .78, detail) * 255);
  }
  context.putImageData(pixels, 0, 0);
}

function finishTacticalMaterials(root) {
  const seen = new Set();
  const neutralMaps = new Map();
  const weaponMaps = new Map();
  function finishMaterial(mat) {
    if (!mat?.isMeshStandardMaterial || seen.has(mat)) return;
    seen.add(mat);
    // Preserve the authored steel/wood wear and fine stitching maps. Adjust
    // the response of each mapped material separately under the vest light.
    if (mat.metalness > 0 && mat.metalnessMap?.image && mat.roughnessMap === mat.metalnessMap) {
      if (!weaponMaps.has(mat.metalnessMap))
        weaponMaps.set(mat.metalnessMap, finishMap(mat.metalnessMap, weaponWear));
      mat.roughnessMap = mat.metalnessMap = weaponMaps.get(mat.metalnessMap);
      mat.normalScale.multiplyScalar(1.23);
      return;
    }
    const finish = {
      "Work glove / saddle-leather back": [0x717c8a, .98, 1.43],
      "Work glove / burnished hide": [0x64717e, .80, 1.37],
      "Work glove / molded finger guards": [0x85919d, .94, 1.32],
      "Work glove / folded dark binding": [0x87919c, 1, 1.28],
      "Work glove / faded cuff tape": [0x879097, 1, 1.24],
      "Shift jacket / washed indigo twill": [0x86909a, 1, 1.42],
    }[mat.name];
    if (!finish) return;
    const [tint, roughness, texture] = finish;
    mat.color.multiply(new T.Color(tint));
    mat.roughness *= roughness;
    mat.normalScale.multiplyScalar(texture);
    if (!mat.name.startsWith("Work glove") || !mat.map?.image) return;
    if (!neutralMaps.has(mat.map)) {
      neutralMaps.set(mat.map, finishMap(mat.map, (context, image) => {
        context.filter = "grayscale(.94)";
        context.drawImage(image, 0, 0);
      }));
    }
    mat.map = neutralMaps.get(mat.map);
  }
  root.traverse(node => {
    if (Array.isArray(node.material)) node.material.forEach(finishMaterial);
    else finishMaterial(node.material);
  });
}

function sightMarker(parent, point, radius) {
  const marker = new T.Mesh(
    new T.SphereGeometry(radius, 8, 5),
    new T.MeshStandardMaterial({
      color: 0x537c59, emissive: 0x7bc69d, emissiveIntensity: .72, roughness: .46,
    }),
  );
  marker.name = "Front sight insert";
  marker.position.copy(parent.worldToLocal(point.clone()));
  parent.add(marker);
}

export function projectBore(tip, forward, viewToWorld, muzzle, direction) {
  muzzle.copy(tip).applyMatrix4(viewToWorld);
  direction.copy(forward).transformDirection(viewToWorld);
}

export function alignSight(carrier, rear, front, sightDirection, weight, correction, axis) {
  axis.subVectors(front,rear).normalize();
  correction.setFromUnitVectors(axis,sightDirection);
  carrier.quaternion.premultiply(correction);
  rear.sub(carrier.position).applyQuaternion(correction).add(carrier.position);
  carrier.position.addScaledVector(rear,-weight)
    .addScaledVector(sightDirection,rear.dot(sightDirection)*weight);
}

export function immutableShot(id, muzzle, bore, port, time) {
  return Object.freeze({ id, muzzle:Object.freeze(muzzle), bore:Object.freeze(bore), port:Object.freeze(port), time });
}

export async function createViewModel(renderer, particleMaps, quarters = false, { levelGI, playerPosition } = {}) {
  const loader = new GLTFLoader();
  const [asset, longarm, environment, maps] = await Promise.all([
    loader.loadAsync("assets/sidearm/field.glb"),
    loader.loadAsync("assets/longarm/field.glb"),
    workshopEnvironment(),
    particleMaps,
  ]);
  if (quarters) {
    finishTacticalMaterials(asset.scene);
    finishTacticalMaterials(longarm.scene);
  }
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(76, innerWidth / innerHeight, 0.012, 4);
  scene.environment = environment;
  scene.environmentIntensity = 0.45;
  const carrier = new T.Group(),
    mount = new T.Group();
  scene.add(carrier);
  const flare = shotLight(scene, true, quarters);
  carrier.add(mount);
  mount.add(asset.scene);
  mount.matrixAutoUpdate = false;
  asset.scene.matrixAutoUpdate = false;
  mount.matrix.set(
    0.999436,
    0.029151,
    0.016661,
    0.086463,
    -0.027316,
    0.994474,
    -0.101368,
    -0.611354,
    -0.019524,
    0.100856,
    0.994709,
    -0.214614,
    0,
    0,
    0,
    1,
  );
  asset.scene.matrix.set(
    -0.984093,
    0.153046,
    0.09019,
    -0.122246,
    0.147635,
    0.986973,
    -0.063922,
    0.41992,
    -0.098798,
    -0.04959,
    -0.993871,
    0.32626,
    0,
    0,
    0,
    1,
  );
  asset.scene.traverse((o) => {
    if (o.isMesh) o.frustumCulled = false;
  });
  const longMount = new T.Group();
  carrier.add(longMount);
  const eye = longarm.cameras[0];
  longarm.scene.updateMatrixWorld(true);
  const framing = eye.matrixWorld.clone().invert();
  longarm.scene.matrixAutoUpdate = false;
  longarm.scene.matrix.copy(framing);
  longMount.add(longarm.scene);
  longMount.position.set(0.027, -0.06, -0.055);
  longMount.visible = false;
  longarm.scene.traverse((o) => {
    if (o.isMesh) o.frustumCulled = false;
  });
  const longMix = new T.AnimationMixer(longarm.scene);
  const action = (name) =>
    longMix.clipAction(longarm.animations.find((c) => c.name === name));
  const longIdle = action("Idle").play(),
    longWalk = action("Walk").play().setEffectiveWeight(0),
    longFire = action("Shot"),
    longDraw = action("Draw"),
    longReload = action("Reload");
  for (const clip of [longDraw, longReload]) clip.setLoop(T.LoopOnce, 1);
  longFire.setLoop(T.LoopOnce, 1);
  longMix.update(0);
  // Propagate the authored FPS camera frame through the skin before measuring
  // its rim. SkinnedMesh refreshes its inverse bind in updateMatrixWorld().
  longMount.updateWorldMatrix(true,false);
  longarm.scene.updateMatrixWorld(true);
  const donor = longarm.scene.getObjectByName("Ak");
  donor.skeleton?.update();
  const art = donor.geometry.clone(),
    point = new T.Vector3(),
    positions = art.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    donor.getVertexPosition(i, point).applyMatrix4(donor.matrixWorld);
    positions.setXYZ(i, point.x, point.y, point.z);
  }
  art.deleteAttribute("skinIndex");
  art.deleteAttribute("skinWeight");
  art.computeVertexNormals();
  art.computeBoundingBox();
  const rifleBody = longarm.scene.getObjectByName("PBody");
  const rifleBolt = longarm.scene.getObjectByName("Rif");
  let measureRifle = rifleSockets(rifleBody, rifleBolt, positions, art.boundingBox, carrier);
  if (quarters) {
    const muzzle = new T.Vector3(), port = new T.Vector3(), axis = new T.Vector3();
    const rear = new T.Vector3(), front = new T.Vector3();
    measureRifle(muzzle, port, axis, rear, front);
    // The imported sight notch sits left and above the rear leaf's origin.
    rear.add(new T.Vector3(-.010, .008, 0));
    measureRifle = weaponSockets(rifleBody, muzzle, zeroedBore(muzzle, rear, front),
      rear, front, port, carrier);
    sightMarker(rifleBody, front, .0028);
  }
  const ejection = new T.Vector3();
  // Other players wear the prop in the author's model space.
  art.applyMatrix4(longarm.scene.matrixWorld.clone().invert());
  art.computeBoundingBox();
  const center=art.boundingBox.getCenter(new T.Vector3()),extent=art.boundingBox.getSize(new T.Vector3());
  art.translate(-center.x, -center.y, -center.z);
  const artScale = 0.75 / Math.max(extent.x, extent.y, extent.z);
  art.scale(artScale, artScale, artScale);
  // The authored bind mesh points along +Z. The avatar mount uses -Z as its muzzle axis.
  art.rotateY(Math.PI);
  const external = new T.Mesh(art, donor.material);
  const muzzleAnchor = quarters ? new T.Group() : scene;
  if (quarters) scene.add(muzzleAnchor);
  const localTip = new T.Vector3(), localForward = new T.Vector3(0,0,1);
  const tipScreen = new T.Vector3(), axisScreen = new T.Vector3();
  const particles = createParticles(muzzleAnchor, maps, 24);
  const rearSight = new T.Vector3(), frontSight = new T.Vector3();
  const breech = new T.Vector3(), worldTip = new T.Vector3();
  const shotToView = new T.Matrix4(), adsAxis = new T.Vector3(0,0,-1);
  const flashBore = new T.Vector3();
  let activeShot = null, flashAge = 0;
  const tip = new T.Vector3(),
    forward = new T.Vector3(0, 0, -1);
  let weapon = 0,
    recentShot = 0,
    shotTravel = 0,
    clearance = 0,
    probeTime = 0,
    obstruction = 0;
  let walls = [], worldEye, nearbyWalls;
  const retention = weaponClearance();
  const wallRay = new T.Raycaster(),
    origin = new T.Vector3(),
    aimLine = new T.Vector3();
  function setEnvironment(colliders, eye, nearby) {
    nearbyWalls = nearby;
    walls = colliders;
    worldEye = eye;
  }
  function probe(dt) {
    probeTime -= dt;
    if (worldEye && probeTime <= 0) {
      probeTime = 0.065;
      worldEye.getWorldPosition(origin);
      worldEye.getWorldDirection(aimLine);
      wallRay.set(origin, aimLine);
      wallRay.far = 0.98;
      const contact = wallRay.intersectObjects(nearbyWalls ? nearbyWalls(wallRay) : walls, false)[0];
      obstruction = contact
        ? T.MathUtils.smoothstep(0.98 - contact.distance, 0, 0.6)
        : 0;
    }
    clearance = T.MathUtils.damp(clearance, obstruction, 16, dt);
  }
  function equip(slot) {
    interactions?.cancel(true);
    arms?.[weapon].restore();
    activeShot = null;
    weapon = slot;
    recentShot = shotTravel = 0;
    runWeight = 0;
    mount.visible = slot === 0;
    longMount.visible = slot === 1;
    particles.reset();
    flare.reset();
    fire.stop();
    longFire.stop();
    longDraw.stop();
    longReload.stop();
    sideReload.stop();
    if (slot) longDraw.reset().setDuration(0.38).play();
  }
  const mixer = new T.AnimationMixer(asset.scene);
  const clip = (name) =>
    mixer.clipAction(asset.animations.find((c) => c.name.endsWith("_" + name)));
  const idle = clip("Idle"),
    walk = clip("Walk"),
    fire = clip("Fire"),
    sideReload = clip("Reload_easy");
  sideReload.setLoop(T.LoopOnce, 1);
  idle.play();
  walk.play().setEffectiveWeight(0);
  fire.setLoop(T.LoopOnce, 1);
  fire.clampWhenFinished = false;
  mixer.update(0.001);
  scene.updateMatrixWorld(true);
  const slide = asset.scene.getObjectByName("Object_93"),
    sideBody = asset.scene.getObjectByName("PBody_058");
  slide.skeleton.update();
  const slideBounds = new T.Box3().setFromObject(slide, true);
  const sideTip = new T.Vector3(),
    sideBack = new T.Vector3();
  let rimCount = 0;
  for (let i = 0; i < slide.geometry.attributes.position.count; i++) {
    slide.getVertexPosition(i, point).applyMatrix4(slide.matrixWorld);
    if (point.z <= slideBounds.min.z + 0.004) {
      sideTip.add(point);
      rimCount++;
    }
  }
  sideTip.divideScalar(rimCount);
  slideBounds.getCenter(sideBack);
  const slideSize = slideBounds.getSize(new T.Vector3());
  const sideLength = slideSize.z;
  const rear = sideTip.clone().lerp(sideBack,1.82);
  const front = sideTip.clone().lerp(sideBack,.11);
  rear.y = slideBounds.max.y - .002;
  front.y = slideBounds.max.y - .002;
  if (quarters) {
    rear.x -= .001;
    rear.y -= .004;
    front.x -= .001;
  }
  const port = sideBack.clone().add(new T.Vector3(slideSize.x*.40,slideSize.y*.32,-sideLength*.05));
  const measureSide = weaponSockets(sideBody,sideTip,zeroedBore(sideTip,rear,front),rear,front,port,carrier);
  const interactions = quarters ? createWeaponInteractions() : null;
  const arms = quarters ? [createSupportArm(asset.scene, true), createSupportArm(longarm.scene)] : null;
  if (quarters) sightMarker(asset.scene.getObjectByName("Rif_059"), front, .00175);
  const eyeRotation = new T.Quaternion();
  const boreCorrection = new T.Quaternion(), boreAxis = new T.Vector3();
  const boreAngles = new T.Euler(0, 0, 0, "YXZ");
  const upAxis = new T.Vector3(0, 1, 0);
  let movingWeight = 0,
    runWeight = 0,
    zoom = 0,
    leanX = 0,
    leanY = 0;
  const sky = new T.HemisphereLight(0xc1d3e4, 0x938374, 0.5);
  scene.add(sky);
  const roomFill = levelGI && playerPosition ? createRoomFill(levelGI, sky, scene) : null;
  const windowLight = new T.DirectionalLight(0xc4d7ed, 1),
    practical = new T.DirectionalLight(0xffd299, 0);
  scene.add(windowLight, practical);
  let stow = 0;
  let inspectWeight = 0, breathPhase = 0;
  // The source cameras frame oversized first-person meshes. Bring their
  // reach into world scale around the camera origin without changing framing.
  const bodycamRigScale = .68;
  // A one-shot contributes no pose on the mixer tick that ends it. Keep the
  // grip animation at full weight on that tick, especially at low frame rates.
  function contributesAt(action, dt) {
    return action.isRunning() && action.time + dt * action.getEffectiveTimeScale() < action.getClip().duration;
  }
  function update({
    dt,
    moving,
    aim,
    ads,
    crouch,
    sprint,
    phase,
    turn,
    tilt,
    kick,
    yaw,
    light,
    dip,
    operating = false,
    bodyRise = 0,
    vestYaw = 0,
    vestPitch = 0,
    aimVector,
    torque = 0,
    focus = 0,
    strain = 0,
    inspect = false,
    cameraMotion = 1,
  }) {
    arms?.[weapon].restore();
    const boreRig = quarters && aimVector;
    const lerp = (a, b, rate) =>
      T.MathUtils.lerp(a, b, 1 - Math.exp(-dt * rate));
    stow = lerp(stow, operating ? 1 : 0, 20);
    zoom = boreRig ? ads : lerp(zoom, aim && !operating ? 1 : 0, 12);
    movingWeight = lerp(movingWeight, moving ? 1 : 0, 8);
    leanX = lerp(leanX, turn, 14);
    leanY = lerp(leanY, tilt, 14);
    const overlay = weapon
      ? contributesAt(longReload,dt) || contributesAt(longDraw,dt)
      : contributesAt(sideReload,dt);
    recentShot = Math.max(0, recentShot - dt);
    const gesture = interactions?.advance(dt, aim || overlay || Boolean(recentShot));
    const baseWeight = overlay
      ? 0
      : contributesAt(weapon ? longFire : fire,dt)
        ? 0.32
        : 1;
    idle.setEffectiveWeight(baseWeight * (1 - movingWeight));
    walk.setEffectiveWeight(baseWeight * movingWeight);
    if (weapon === 0) mixer.update(dt);
    else {
      if (!boreRig) probe(dt);
      runWeight = lerp(
        runWeight,
        sprint && moving && !aim && !overlay && !recentShot ? 1 : 0,
        10,
      );
      // Move the entire authored hand/weapon rig together during the carry.
      const strideWeight = movingWeight * (1 - 0.85 * runWeight);
      longIdle.setEffectiveWeight(baseWeight * (1 - strideWeight));
      longWalk.setEffectiveWeight(baseWeight * strideWeight);
      longMix.update(dt);
    }
    const bob = Math.sin(phase),
      stride = Math.sin(phase * 2),
      quiet = 1 - 0.7 * zoom;
    carrier.position.set(
      -0.024 -
        0.056 * zoom +
        quiet * (bob * 0.009 * movingWeight + leanX * 0.0018),
      0.038 +
        0.054 * zoom -
        dip * 0.026 +
        quiet * (stride * 0.009 * movingWeight + leanY * 0.0012) -
        kick * 0.012,
      -0.095 + zoom * 0.03 + kick * (quarters ? .041 : .03),
    );
    carrier.position.z += shotTravel;
    shotTravel *= Math.exp(-dt * 38);
    carrier.position.y -= crouch * 0.018;
    carrier.position.z += crouch * 0.016;
    carrier.rotation.set(
      -0.05 + 0.06 * zoom + kick * (quarters ? .070 : .052) + leanY * 0.002,
      -0.045 + 0.035 * zoom + leanX * 0.0022,
      (-0.022 - crouch * 0.035 + 0.012 * bob * movingWeight + leanX * 0.0015) *
        quiet,
    );
    particles.update(dt);
    flare.update(dt);
    if (worldEye) worldEye.getWorldQuaternion(eyeRotation).invert();
    else eyeRotation.setFromAxisAngle(upAxis, -yaw);
    scene.environmentRotation.setFromQuaternion(eyeRotation);
    if (weapon === 1 && !boreRig) {
      carrier.position.x += 0.035;
      carrier.position.y -= 0.023;
      carrier.rotation.x -= 0.015 + 0.11 * runWeight + 0.32 * clearance;
      carrier.rotation.y += 0.36 * runWeight + 0.75 * clearance;
      carrier.rotation.z -= 0.12 * runWeight + 0.24 * clearance;
      carrier.position.x += 0.055 * runWeight + 0.045 * clearance;
      carrier.position.y -= 0.045 * runWeight + 0.075 * clearance;
      carrier.position.z += 0.035 * clearance;
    }
    carrier.position.y -= .005 * bodyRise + 0.49 * stow;
    carrier.rotation.x -= .009 * bodyRise + 0.97 * stow;
    carrier.visible = stow < 0.96;
    const daylight = typeof light === "number" ? light : light.sky;
    const lamp = typeof light === "number" ? 0 : light.lamp;
    if (light?.skyX!==undefined) {
      const lowReady=(1-zoom)*(1-stow);
      // The eye and fixture are below the shoulder line. Swing the whole
      // authored grip in camera space to preserve both hands on the weapon.
      if (!boreRig) {
        carrier.position.x += .033*lowReady;
        carrier.position.y -= .036*lowReady;
        carrier.rotation.y += .036*lowReady - .46*vestYaw;
        carrier.rotation.x += .028*lowReady - .40*vestPitch;
        carrier.rotation.z -= .032*lowReady;
      }
      windowLight.position.set(light.skyX,light.skyY,light.skyZ).normalize();
    } else windowLight.position.copy(eveningSky);
    if (boreRig) {
      const ready = zoom, loose = 1-ready;
      const carry = runWeight * loose;
      const breath = cameraMotion * (1-.9*focus) * (1+.9*strain) * (1-.8*ready);
      breathPhase = (breathPhase + dt*(1.75+strain*1.5)) % (2*Math.PI);
      inspectWeight = lerp(inspectWeight, inspect && !overlay && !aim && !operating ? 1 : 0, 8);
      carrier.position.x += .088*loose + .033*carry;
      carrier.position.y -= (weapon ? .051 : .019)*loose + .044*carry;
      carrier.position.z -= .025*ready;
      carrier.rotation.z -= .018*ready + .34*inspectWeight + .21*carry - .048*torque;
      carrier.position.multiplyScalar(bodycamRigScale);
      carrier.scale.setScalar(bodycamRigScale);
      measureMuzzle();
      if (!overlay && !operating) {
        boreAxis.copy(aimVector).applyQuaternion(eyeRotation);
        boreAngles.set(
          Math.sin(breathPhase*2+.4)*.0031*breath + kick*(weapon ? .066 : .047)
            - .19*carry - .09*inspectWeight,
          Math.sin(breathPhase)*.0048*breath + .025*torque - .32*carry + .14*inspectWeight,
          0,
        );
        boreAxis.applyEuler(boreAngles).lerp(adsAxis,ready).normalize();
        alignSight(carrier,rearSight,frontSight,boreAxis,ready,boreCorrection,breech);
        measureMuzzle();
        barrelStart(breech).applyMatrix4(worldEye.matrixWorld);
        worldTip.copy(tip).applyMatrix4(worldEye.matrixWorld);
        const tight = retention.advance(dt,breech,worldTip,walls,nearbyWalls);
        // Axial translation clears cover without pivoting the muzzle off aim.
        carrier.position.addScaledVector(forward,-tight*(weapon ? .36 : .19));
      }
      measureMuzzle();
    }
    if (activeShot) {
      flashAge += dt;
      positionFlash(activeShot);
      if (flashAge >= .16) activeShot = null;
    }
    windowLight.position.applyQuaternion(eyeRotation);
    windowLight.intensity = daylight * (quarters ? 1.17 : 1.45);
    if (roomFill) roomFill.update(playerPosition, dt, daylight);
    else {
      sky.intensity = (quarters ? .16 : .24) + daylight * 0.77 + lamp * 0.24;
      scene.environmentIntensity = (quarters ? .10 : .14) + daylight * 0.37 + lamp * 0.17;
    }
    practical.intensity = lamp * 1.6;
    if (lamp > 0) {
      practical.color.setHex(light.color);
      practical.position.set(light.dx, light.dy, light.dz).applyQuaternion(eyeRotation);
    }
    const aspect=innerWidth/innerHeight, fov=boreRig ? worldEye.fov : 76-zoom*9;
    if (aspect!==camera.aspect || Math.abs(fov-camera.fov)>.002) {
      camera.aspect=aspect; camera.fov=fov; camera.updateProjectionMatrix();
    }
    if (gesture && worldEye && arms[weapon].pose(gesture, worldEye)) interactions.confirmRadioContact();
  }
  function refill(duration) {
    interactions?.cancel(true);
    arms?.[weapon].restore();
    const action = weapon ? longReload : sideReload;
    longDraw.stop();
    fire.stop();
    longFire.stop();
    action.reset().setDuration(duration).setEffectiveWeight(1).play();
  }
  function measureMuzzle() {
    const sockets = weapon ? measureRifle : measureSide;
    sockets(tip,ejection,forward,rearSight,frontSight);
  }
  function barrelStart(target) {
    const length = weapon ? .50 : .14;
    return target.copy(tip).addScaledVector(forward,-length);
  }
  function captureShot(worldCamera,id,time) {
    const muzzle = new T.Vector3(), bore = new T.Vector3();
    projectBore(tip,forward,worldCamera.matrixWorld,muzzle,bore);
    return immutableShot(id,muzzle,bore,ejection.clone().applyMatrix4(worldCamera.matrixWorld),time);
  }
  function positionFlash(shot) {
    shotToView.copy(worldEye.matrixWorld).invert();
    muzzleAnchor.position.copy(shot.muzzle).applyMatrix4(shotToView);
    flashBore.copy(shot.bore).transformDirection(shotToView);
    muzzleAnchor.quaternion.setFromUnitVectors(localForward,flashBore);
    flare.follow(muzzleAnchor.position);
  }
  function shoot(pulse=1, shot=null) {
    interactions?.cancel(true);
    arms?.[weapon].restore();
    recentShot = .22;
    shotTravel = weapon ? .024 : .016;
    longDraw.stop();
    let burst;
    if (quarters) {
      if (shot) {
        activeShot = shot;
        flashAge = 0;
        positionFlash(shot);
      } else {
        measureMuzzle();
        muzzleAnchor.position.copy(tip);
        muzzleAnchor.quaternion.setFromUnitVectors(localForward,forward);
      }
      tipScreen.copy(tip).project(camera);
      axisScreen.copy(tip).addScaledVector(forward,-.16).project(camera);
      const angle = Math.atan2((axisScreen.x-tipScreen.x)*camera.aspect,tipScreen.y-axisScreen.y);
      const alongView = forward.dot(tip)/Math.max(.001,tip.length());
      burst = {angle, pulse, sideView:Math.sqrt(Math.max(0,1-alongView*alongView))};
    }
    if (!quarters) measureMuzzle();
    flare.fire(quarters ? muzzleAnchor.position : tip, weapon, undefined, pulse);
    particles.muzzle(quarters ? localTip : tip, quarters ? localForward : forward, weapon ? 1.12 : .76, !worldEye, burst);
    const clip = weapon === 0 ? fire : longFire;
    clip.reset().setDuration(weapon ? 0.125 : 0.2).setEffectiveWeight(1).play();
    return tip;
  }
  function projectShot(worldCamera, target, direction) {
    if (quarters) {
      projectBore(tip, forward, worldCamera.matrixWorld, target, direction);
      return;
    }
    // Preserve the screen position when the world and foreground cameras use different FOVs.
    const fovRatio =
      Math.tan(T.MathUtils.degToRad(worldCamera.fov * 0.5)) /
      Math.tan(T.MathUtils.degToRad(camera.fov * 0.5));
    target.copy(tip);
    target.x *= fovRatio;
    target.y *= fovRatio;
    const distance = target.length();
    aimLine
      .copy(target)
      .normalize()
      .transformDirection(worldCamera.matrixWorld);
    worldCamera.getWorldPosition(origin);
    wallRay.set(origin, aimLine);
    wallRay.far = distance;
    const wall = wallRay.intersectObjects(nearbyWalls ? nearbyWalls(wallRay) : walls, false)[0];
    target
      .copy(origin)
      .addScaledVector(
        aimLine,
        wall ? Math.max(0.035, wall.distance - 0.065) : distance,
      );
    direction.copy(forward).transformDirection(worldCamera.matrixWorld);
  }
  function releaseStarter() {
    stow = 0;
    carrier.visible = true;
  }
  function reset() {
    interactions?.reset();
    roomFill?.reset();
    releaseStarter();
    equip(0);
    longIdle.reset().play();
    longWalk.reset().play();
    particles.reset();
    flare.reset();
    fire.stop();
    idle.reset().play();
    walk.reset().play();
    clearance = obstruction = probeTime = recentShot = shotTravel = 0;
    retention.reset();
    inspectWeight = breathPhase = 0;
    movingWeight = runWeight = zoom = leanX = leanY = 0;
  }
  function externalPistol() {
    mixer.update(0.001);
    scene.updateMatrixWorld(true);
    const group = new T.Group();
    for (const name of ["Object_91", "Object_93", "Object_95"]) {
      const mesh = asset.scene.getObjectByName(name);
      if (!mesh?.isMesh) throw new Error("缺少手枪外观 " + name);
      mesh.skeleton?.update();
      const g = mesh.geometry.clone(),
        p = g.attributes.position,
        v = new T.Vector3();
      for (let i = 0; i < p.count; i++) {
        mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
        p.setXYZ(i, v.x, v.y, v.z);
      }
      g.deleteAttribute("skinWeight");
      g.deleteAttribute("skinIndex");
      g.computeVertexNormals();
      g.computeBoundingBox();
      group.add(new T.Mesh(g, mesh.material));
    }
    const bounds = new T.Box3().setFromObject(group),
      center = bounds.getCenter(new T.Vector3()),
      size = bounds.getSize(new T.Vector3());
    for (const child of group.children)
      child.geometry.translate(-center.x, -center.y, -center.z);
    group.scale.setScalar(0.205 / Math.max(size.x, size.y, size.z));
    return group;
  }
  function forwardReach(point) {
    return worldEye?.localToWorld(point.set(-.15, -.14, -.55));
  }
  return {
    scene,
    camera,
    update,
    shoot,
    projectShot,
    captureShot,
    triggerInteraction(kind, target = forwardReach, onContact, direction) {
      if (kind === "radio") arms?.[weapon].anchorRadio();
      return interactions?.trigger(kind, target, onContact, direction);
    },
    cancelInteraction() {
      interactions?.cancel(true);
      arms?.[weapon].restore();
    },
    barrelLength() { return weapon ? .50 : .14; },
    sightPoints(worldCamera,rear,front) {
      rear.copy(rearSight).applyMatrix4(worldCamera.matrixWorld);
      front.copy(frontSight).applyMatrix4(worldCamera.matrixWorld);
    },
    boreDirection(worldCamera, target) { return target.copy(forward).transformDirection(worldCamera.matrixWorld); },
    eject(worldCamera, ruin, shot=null) {
      const side = new T.Vector3(1,.1,0).transformDirection(worldCamera.matrixWorld);
      if (shot) side.crossVectors(shot.bore,upAxis).addScaledVector(upAxis,.13).normalize();
      ruin.eject(shot?.port ?? ejection.clone().applyMatrix4(worldCamera.matrixWorld), side);
    },
    refill,
    releaseStarter,
    reset,
    equip,
    external,
    externalPistol,
    setEnvironment,
  };
}
