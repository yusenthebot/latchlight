import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const mounts = [
  { name: "GateAnnunciatorStores", x: 35.88, z: -14.8, yaw: -Math.PI / 2 },
  { name: "GateAnnunciatorTransfer", x: 20.8, z: -20.88, yaw: 0 },
];

export async function mountGateAnnunciators(scene) {
  const { scene: model } = await new GLTFLoader().loadAsync("assets/gate-annunciator/panel.glb");
  const lamps = Array.from({ length: 4 }, (_, gate) => {
    const lens = model.getObjectByName("Lens" + gate);
    const material = lens.material.clone();
    lens.material = material;
    // The bodycam torch can strike the cover head-on at arm’s length.
    material.color.setRGB(0.019, 0.013, 0.009);
    material.metalness = 0.96;
    material.roughness = 0.52;
    material.emissiveMap = material.map;
    material.emissive.setHex(0xffbb66);
    material.emissiveIntensity = 0;
    return material;
  });
  // Retain a little contrast in the printed legends under the factory's emergency lighting.
  const enamel = model.getObjectByName("Housing").material;
  enamel.color.setRGB(0.17, 0.17, 0.16);
  enamel.roughness = 0.85;
  enamel.metalness = 0.84;
  enamel.emissiveMap = enamel.map;
  enamel.emissive.setHex(0x999383);
  enamel.emissiveIntensity = 0.42;
  for (const mount of mounts) {
    const panel = model.clone(true);
    panel.name = mount.name;
    panel.position.set(mount.x, 1.55, mount.z);
    panel.rotation.y = mount.yaw;
    scene.add(panel);
  }
  let litGate = -1;
  return (call, now) => {
    const live = call?.type === "response" && now >= call.at && now < call.until;
    const lit = live && (call.ack || (now - call.at) % 0.84 < 0.50);
    const next = lit && Number.isInteger(call.gate) && lamps[call.gate] ? call.gate : -1;
    if (next === litGate) return;
    if (litGate >= 0) lamps[litGate].emissiveIntensity = 0;
    if (next >= 0) lamps[next].emissiveIntensity = 7.5;
    litGate = next;
  };
}
