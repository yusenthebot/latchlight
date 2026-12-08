import { DynamicDrawUsage, Sphere, Vector3 } from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { responseEntries } from "./response-entry.js";
import { responseDoorLift } from "./response-fixtures.js";

const travel = 2.16;
const rollerHeight = 2.275;
const rollerRadius = 0.059;

function rollShutter(mesh) {
  // Each hatch needs its own moving position and normal attributes. UVs and
  // indices can be shared because the enamel stays attached to each slat.
  const rest = mesh.geometry;
  const source = rest.getAttribute("position");
  const sourceNormal = rest.getAttribute("normal");
  const geometry = rest.clone();
  geometry.setIndex(rest.index);
  for (const key of Object.keys(rest.attributes)) {
    if (key !== "position" && key !== "normal")
      geometry.setAttribute(key, rest.getAttribute(key));
  }
  mesh.geometry = geometry;
  geometry.boundingSphere = new Sphere(new Vector3(0, 1.18, -0.02), 1.58);
  const points = geometry.getAttribute("position").setUsage(DynamicDrawUsage);
  const normals = geometry.getAttribute("normal").setUsage(DynamicDrawUsage);
  let previous = 0;
  return (lift) => {
    if (lift === previous) return;
    previous = lift;
    for (let i = 0; i < source.count; i++) {
      let y = source.getY(i) + lift * travel;
      let z = source.getZ(i);
      let ny = sourceNormal.getY(i), nz = sourceNormal.getZ(i);
      if (y > rollerHeight) {
        const angle = (y - rollerHeight) / rollerRadius;
        const sin = Math.sin(angle), cos = Math.cos(angle);
        y = rollerHeight + (rollerRadius + z) * sin;
        z = -rollerRadius + (rollerRadius + z) * cos;
        const rolledY = ny * cos + nz * sin;
        nz = -ny * sin + nz * cos;
        ny = rolledY;
      }
      points.setXYZ(i, source.getX(i), y, z);
      normals.setXYZ(i, sourceNormal.getX(i), ny, nz);
    }
    points.needsUpdate = normals.needsUpdate = true;
  };
}

function impulse(age, frequency) {
  if (age <= 0 || age > 2.5) return 0;
  return Math.sin(frequency * age) * Math.exp(-2.55 * age);
}

export async function mountResponseGates(scene) {
  const { scene: source } = await new GLTFLoader().loadAsync("assets/response-gate/clapper.glb");
  const gates = responseEntries.map((entry, i) => {
    const root = source.clone(true);
    root.name = "ResponseGate" + i;
    root.position.set(entry.x, 0, entry.z);
    root.rotation.y = entry.yaw;
    root.visible = false;
    root.traverse(part => {
      if (part.isMesh) {
        part.castShadow = true;
        part.receiveShadow = true;
      }
    });
    scene.add(root);
    return {
      root,
      roll: rollShutter(root.getObjectByName("Shutter")),
      left: root.getObjectByName("ClapperLeft"),
      right: root.getObjectByName("ClapperRight"),
    };
  });
  return (response, now, active) => {
    for (const [i, gate] of gates.entries()) {
      gate.root.visible = Boolean(active);
      const cue = active && response?.gate === i ? response : null;
      gate.roll(responseDoorLift(cue, now));
      const age = cue ? now - cue.strikeAt : -1;
      gate.left.rotation.x = 0.89 * impulse(age, 11.3);
      gate.right.rotation.x = -0.71 * impulse(age - 0.048, 10.1);
    }
  };
}
