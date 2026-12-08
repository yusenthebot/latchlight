// Both stations face south. Their control surfaces project 29.5 cm from the original concrete piers.
import { MathUtils } from "three/webgpu";
import { YARD_OFFSET, YARD_PHONES } from "./yard.js";

export async function mountYardLine(loader) {
  const {scene: root} = await loader.loadAsync("assets/yard/gate-line.glb");
  for (const [name, station] of [["PowerStation", YARD_PHONES.crank], ["PhoneStation", YARD_PHONES.line]]) {
    root.getObjectByName(name).position.set(station.x - YARD_OFFSET, station.y, station.z - .295);
  }
  const crank = root.getObjectByName("PowerCrank");
  const needle = root.getObjectByName("DialNeedle");
  const key = root.getObjectByName("CallButton");
  const glass = root.getObjectByName("ReplyLens").material;
  const keyRest = key.position.z;
  root.traverse(node => {
    if (node.isMesh) node.castShadow = node.receiveShadow = true;
  });
  let previousTime = null;

  function update(state, time) {
    const fresh = previousTime === null || time < previousTime || time - previousTime > .45;
    const dt = fresh ? 0 : Math.max(0, time - previousTime);
    const confirmed = state?.clearedAt != null;
    const cranking = !confirmed && state?.crank != null;
    const pressing = !confirmed && state?.line != null;
    const progress = confirmed ? 1 : MathUtils.clamp(state?.progress ?? 0, 0, 1);
    if (!state) {
      crank.rotation.z = 0;
    } else if (cranking) {
      // The host clock supplies a shared crank phase even to a guest arriving mid-call.
      const rotation = -(time * 4.9) % (Math.PI * 2);
      const delta = Math.atan2(Math.sin(rotation - crank.rotation.z), Math.cos(rotation - crank.rotation.z));
      crank.rotation.z = fresh ? rotation : crank.rotation.z + delta * (1 - Math.exp(-20 * dt));
    }
    const reading = confirmed ? 1 : cranking ? .26 + .74 * progress : progress;
    const target = -1.93 * reading;
    needle.rotation.z = !state || fresh ? target : MathUtils.damp(needle.rotation.z, target, 12, dt);
    const depth = keyRest - (pressing ? .019 : 0);
    key.position.z = !state || fresh ? depth : MathUtils.damp(key.position.z, depth, 30, dt);
    // The panel telltale and the high repeater use the same physical circuit.
    glass.emissive.setHex(confirmed ? 0x80f4ac : 0x446442);
    glass.emissiveIntensity = confirmed ? 1.8 : .055;
    previousTime = state ? time : null;
  }
  function handPoint(side, out) {
    if (side === "crank") return crank.localToWorld(out.set(.104, .080, .0725));
    if (side === "line") return key.localToWorld(out.set(0, 0, .030));
    return null;
  }
  update(null, 0);
  return {root, update, handPoint};
}
