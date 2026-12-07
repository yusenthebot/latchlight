import { mountListenerNote } from "./listener-note.js";
import { ROLLER } from "./transfer-gallery.js";
import { caseHandPose, rollerCasePose } from "./case-roller.js";
import { casePassView, prepareCaseHandle } from "./case-pass-view.js";
import { caseFinish } from "./case-finish.js";
import { ultraDetail } from "./quality.js";
import { caseRebound, droppedCase, fallingCasePose } from "./case-drop.js";
import { mountEgressSigns } from "./egress-signs.js";
import { mountLift } from "./lift-scene.js";
import { mountDispatch } from "./dispatch-scene.js";
import * as T from "three/webgpu";
import { TRANSFER_BENCH } from "./annex.js";
import { stationFace } from "./relay-panel.js";
import { DOCK, SWITCH, RECORDER } from "./chapter.js";
import { floorAt } from "./route.js";

function panel(text, caption, w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 256;
  const c = canvas.getContext("2d");
  c.fillStyle = "#282d29";
  c.fillRect(0, 0, 768, 256);
  c.fillStyle = "#c9aa71";
  c.fillRect(18, 17, 12, 220);
  c.font = "bold 87px sans-serif";
  c.fillText(text, 57, 133, 662);
  c.font = "36px monospace";
  c.fillText(caption, 58, 201);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return new T.Mesh(
    new T.PlaneGeometry(w, h),
    new T.MeshStandardMaterial({
      map,
      roughness: 0.84,
      emissive: 0x171108,
      emissiveMap: map,
    }),
  );
}
export function mountRelay(scene, audio, template) {
  const root = new T.Group();
  scene.add(root);
  root.visible = false;
  mountListenerNote(root);
  const showDispatch = mountDispatch(root);
  const showEgress = mountEgressSigns(root);
  const showLift = mountLift(root, panel);
  const model = template.clone(true);
  const selectFinish = caseFinish(model);
  const bounds = new T.Box3().setFromObject(model),
    center = bounds.getCenter(new T.Vector3()),
    s = 0.38 / (bounds.max.y - bounds.min.y);
  model.scale.setScalar(s);
  model.position.set(-center.x * s, -bounds.min.y * s, -center.z * s);
  const pass = casePassView(prepareCaseHandle(model));
  const box = new T.Group();
  box.add(model);
  root.add(box);
  const tag = panel("INCIDENT LOG", "TRANSFER COPY  /  03", 0.32, 0.106);
  tag.position.set(0, 0.079, (bounds.max.z - center.z) * s + 0.003);
  box.add(tag);
  model.updateMatrixWorld(true);
  const mountX = 0.10, mountZ = 0.065;
  const lid = new T.Raycaster(new T.Vector3(mountX,0.5,mountZ),new T.Vector3(0,-1,0))
    .intersectObject(model,true)[0];
  const mount = new T.Mesh(new T.BoxGeometry(0.10,0.018,0.045),
    new T.MeshStandardMaterial({color:0x413e35,roughness:0.76,metalness:0.35}));
  mount.position.set(mountX,(lid?.point.y ?? 0.33)+0.008,mountZ);
  box.add(mount);
  const beaconMaterial = new T.MeshBasicMaterial({color:0xffb958});
  const beacon = new T.Mesh(new T.CapsuleGeometry(0.012,0.051,3,8),beaconMaterial);
  beacon.rotation.z = Math.PI/2;
  beacon.position.copy(mount.position);
  beacon.position.y += 0.016;
  beacon.name = "Case locator lamp";
  box.add(beacon);
  beacon.visible = false;
  const steel = new T.MeshStandardMaterial({
    color: 0x383d38,
    roughness: 0.67,
    metalness: 0.49,
  });
  const paint = new T.MeshStandardMaterial({
    color: 0xc59749,
    roughness: 0.97,
  });
  const faces = [];
  for (const [spot, receiving] of [
    [DOCK, false],
    [SWITCH, true],
  ]) {
    const face = stationFace(receiving);
    face.mesh.position.set(spot.x, 1.76, -20.78);
    root.add(face.mesh);
    faces.push(face);
    for (const dir of [-1, 1]) {
      const stripe = new T.Mesh(new T.BoxGeometry(0.075, 0.009, 1.65), paint);
      stripe.position.set(spot.x + dir * 0.69, 0.012, spot.z);
      root.add(stripe);
    }
  }
  const consoleBody = new T.Mesh(new T.BoxGeometry(0.65, 0.64, 0.18), steel);
  consoleBody.position.set(SWITCH.x, 1.04, -20.76);
  root.add(consoleBody);
  const lever = new T.Group();
  lever.name = "Receiver handle";
  lever.position.set(SWITCH.x, 0.99, -20.62);
  const stem = new T.Mesh(new T.BoxGeometry(0.04, 0.22, 0.04), steel);
  stem.position.y = 0.11;
  const grip = new T.Mesh(new T.BoxGeometry(0.22, 0.056, 0.08), paint);
  grip.position.y = 0.22;
  lever.add(stem, grip);
  root.add(lever);

  const { x, z, height } = TRANSFER_BENCH;
  const bed = new T.Mesh(new T.BoxGeometry(0.96, 0.036, 0.57), steel);
  bed.position.set(x, height + 0.018, z);
  root.add(bed);
  const roller = new T.CylinderGeometry(0.027, 0.027, 0.84, 10);
  for (let i = 0; i < 6; i++) {
    const tube = new T.Mesh(roller, steel);
    tube.rotation.z = Math.PI / 2;
    tube.position.set(x, height + 0.061, z + (i - 2.5) * 0.087);
    root.add(tube);
  }
  for (const side of [-1, 1]) {
    const rail = new T.Mesh(new T.BoxGeometry(0.042, 0.11, 0.57), paint);
    rail.position.set(x + side * 0.45, height + 0.055, z);
    root.add(rail);
  }
  const socket = new T.Vector3(x, height + 0.088, z);
  const carried = new T.Vector3();
  const outlet = new T.Vector3(ROLLER.unload.x, ROLLER.top, ROLLER.unload.z);
  box.name = "Transfer case";
  let seating = 0,
    owner,
    epoch;
  let incident, previousAge, wasOnRoller = false, pickupAt = -Infinity;
  function display(state, self, peer, dt = 0, liftProgress = state?.progress, time = 0) {
    root.visible = state?.chapter === 2;
    selectFinish(ultraDetail() && (root.visible || state?.stage === "safehouse" || state?.stage === "departure"));
    const passing = pass.update(state,self,peer,dt);
    if (!root.visible) {
      epoch = incident = undefined;
      return;
    }
    const cargo = state.cargo;
    showEgress(state.stage);
    showDispatch(cargo);
    showLift(state, liftProgress);
    const done = cargo.finalCourier != null;
    const docked = done || (state.stage === "deliver" && cargo.docking);
    const engaged = done || (state.stage === "deliver" && cargo.operating);
    const bars = done
      ? 5
      : docked && engaged
        ? Math.min(4, Math.floor(state.progress * 5))
        : 0;
    for (const face of faces) face.update(docked, engaged, bars);
    lever.rotation.x = engaged ? 1.18 : 0.32;
    const holder =
      self?.id === cargo.carrier
        ? self
        : peer?.id === cargo.carrier
          ? peer
          : null;
    const resetPose = epoch !== state.epoch || owner !== cargo.carrier;
    if (resetPose) pickupAt = epoch === state.epoch && wasOnRoller && holder ? time : -Infinity;
    wasOnRoller = !!cargo.roller;
    if (resetPose) seating = Number(docked);
    else seating = T.MathUtils.damp(seating, Number(docked), 17, dt);
    epoch = state.epoch;
    owner = cargo.carrier;
    box.rotation.z = 0;
    beacon.visible = false;
    const released = droppedCase(state) && cargo.release;
    if (released) {
      const age = time - released.at;
      const pose = fallingCasePose(cargo,age);
      box.position.set(pose.x,pose.y,pose.z);
      box.rotation.set(0,pose.yaw,pose.roll);
      beacon.visible = age >= released.impact;
      if (beacon.visible) beaconMaterial.color.setHex((age-released.impact)%1.25 < 0.20 ? 0xffbe65 : 0x633713);
      if (incident === released.at && previousAge <= age && age-previousAge < 0.35 && audio.playing && audio.enabled) {
        for (const [beat,threshold] of [["impact",released.impact],["latch",released.impact+caseRebound]]) {
          if (previousAge < threshold && age >= threshold) audio.caseContact(cargo,beat);
        }
      }
      incident = released.at;
      previousAge = age;
      return;
    }
    incident = undefined;
    if (cargo.roller) {
      const pose = rollerCasePose(cargo.roller, time);
      box.position.set(pose.x, pose.y, pose.z);
      box.rotation.y = pose.yaw;
    } else if (done) {
      box.position.copy(socket);
      box.rotation.y = 0;
    } else if (passing) {
      box.position.set(passing.x,passing.y,passing.z);
      box.rotation.y = passing.yaw;
    } else if (holder) {
      const hand = caseHandPose(holder);
      carried.set(hand.x, hand.y, hand.z);
      if (time - pickupAt < 0.3) {
        const reach = T.MathUtils.smoothstep(time - pickupAt, 0, 0.3);
        box.position.lerpVectors(outlet, carried, reach);
        box.position.y += 0.13 * Math.sin(Math.PI * reach);
        box.rotation.y = Math.atan2(Math.sin(hand.yaw), Math.cos(hand.yaw)) * reach;
        return;
      }
      box.position.lerpVectors(carried, socket, seating);
      box.position.y += 0.15 * Math.sin(Math.PI * seating);
      const targetYaw = docked ? 0 : holder.yaw;
      const angle = targetYaw - box.rotation.y;
      if (resetPose || (!docked && seating < 0.001)) box.rotation.y = targetYaw;
      else
        box.rotation.y +=
          Math.atan2(Math.sin(angle), Math.cos(angle)) * -Math.expm1(-17 * dt);
    } else {
      box.position.set(cargo.x, floorAt(cargo.x, cargo.z) + 0.01, cargo.z);
      box.rotation.y = 0.28;
    }
  }
  function preview(show) {
    root.visible = show;
    if (show) {
      beacon.visible = false;
      box.rotation.set(0,0.28,0);
    }
    if (show) box.position.set(RECORDER.x, floorAt(RECORDER.x, RECORDER.z) + 0.01, RECORDER.z);
  }
  return {display, preview, passHand:pass.hand};
}
