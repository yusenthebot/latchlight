import { Sphere, Vector3 } from "three/webgpu";
import { YARD_ALARM } from "./yard-alarm.js";
import { YARD_OFFSET } from "./yard.js";

const decaySeconds = 3.1;
const sectionWeights = [0.12, 0.29, 0.51];

export async function mountYardCurtain(loader) {
  const { scene: root } = await loader.loadAsync("assets/yard/chain-curtain.glb");
  root.name = "YardChainCurtain";
  root.position.set(YARD_ALARM.x - YARD_OFFSET, YARD_ALARM.top, YARD_ALARM.z);
  const steel = root.getObjectByName("CurtainSteel");
  const rail = root.getObjectByName("CurtainRail");
  rail.castShadow = rail.receiveShadow = true;
  steel.castShadow = steel.receiveShadow = true;
  // The sphere includes the longest chain during its sideways rebound.
  steel.boundingSphere = new Sphere(new Vector3(0, -1.18, 0), 4.2);
  const strands = steel.skeleton.bones.filter(bone => bone.name.endsWith("_Head")).map(head => ({
    x: YARD_ALARM.x + head.position.x,
    sections: [head, head.children[0], head.children[0].children[0]],
  }));
  let settled = true;

  function update(event, worldTime) {
    const age = event ? worldTime - event.at : Infinity;
    if (age < 0 || age >= decaySeconds || !Number.isFinite(age)) {
      if (settled) return;
      for (const strand of strands)
        for (const bone of strand.sections) bone.rotation.set(0, 0, 0);
      settled = true;
      return;
    }
    settled = false;
    const envelope = Math.min(1, (decaySeconds - age) / 0.45);
    for (const { x, sections } of strands) {
      const offset = x - event.x;
      const range = Math.abs(offset);
      const weight = Math.max(0, 1 - range / 1.03) ** 1.25;
      for (let i = 0; i < sections.length; i++) {
        // The shoulder meets the lower links first. The disturbance runs up
        // the chain and across to the two immediately adjacent strands.
        const t = Math.max(0, age - 0.17 * range - (2 - i) * 0.026);
        const swing = weight * envelope * Math.sin(t * (7.9 + i * 0.41)) * Math.exp(-1.7 * t);
        const across = weight * envelope * Math.sin(t * 11.4) * Math.exp(-2.8 * t);
        sections[i].rotation.set(
          -event.side * sectionWeights[i] * swing,
          0.07 * across,
          Math.sign(offset) * 0.14 * across,
        );
      }
    }
  }
  return { root, update };
}
