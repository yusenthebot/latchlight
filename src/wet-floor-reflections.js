import { MeshStandardNodeMaterial, TSL } from "three/webgpu";
import { standardNodeMaterial } from "./level-gi.js";

const waterHeight = .004;
const puddleCoverage = new WeakMap();
const { cameraPosition, positionWorld, reflector, time, uniform, vec2 } = TSL;

export const wetFloorMode = backend => backend === "webgpu" ? "planar" : "environment";

export function isWetFloor(mesh) {
  const { material } = mesh;
  return mesh.isMesh && material?.isMeshStandardMaterial && !material.transparent &&
    (mesh.userData.wetFloor ?? /^WetPuddle(?:_|$)/i.test(mesh.name));
}

export function createBakedWetPuddleMaterial(floor, tileSize) {
  const material = new MeshStandardNodeMaterial({
    name: "Wet " + floor.name, color: floor.color, roughness: .05,
    metalness: .04, side: floor.side, transparent: false,
  });
  // Match the horizontal floor UVs exported from Blender, including glTF's V conversion.
  const uv = vec2(positionWorld.x.div(tileSize), positionWorld.z.div(tileSize).add(1));
  material.colorNode = TSL.texture(floor.map, uv).rgb.mul(.64);
  return material;
}

export function createWetPuddleMaterial(mask, color = 0x666b59) {
  const material = new MeshStandardNodeMaterial({ color, roughness: .16, metalness: .06 });
  material.alphaTest = .5;
  material.opacityNode = TSL.Fn(() => {
    mask.lessThan(.065).discard();
    return TSL.float(1);
  })();
  material.colorNode = TSL.materialColor.mul(TSL.mix(1.30, .87, mask));
  material.roughnessNode = TSL.mix(.25, .115, mask);
  puddleCoverage.set(material, mask);
  return material;
}

export function createWetFloorReflections({ backend, scene }) {
  if (wetFloorMode(backend) !== "planar") return null;
  const puddles = [];
  scene.traverse(mesh => { if (isWetFloor(mesh)) puddles.push(mesh); });
  if (!puddles.length) return null;

  // The three authored puddles and the procedural leak share the same horizontal plane.
  const reflection = reflector({ resolutionScale: .75, samples: 4, bounces: false });
  reflection.target.rotation.x = -Math.PI / 2;
  reflection.target.position.y = waterHeight;
  scene.add(reflection.target);

  const strength = uniform(1);
  const update = reflection.reflector.updateBefore.bind(reflection.reflector);
  reflection.reflector.updateBefore = frame => {
    if (!strength.value) return false;
    const visibility = puddles.map(mesh => mesh.visible);
    try {
      for (const mesh of puddles) mesh.visible = false;
      return update(frame);
    } finally {
      puddles.forEach((mesh, index) => { mesh.visible = visibility[index]; });
    }
  };

  const drift = time.mul(1.15);
  const waveX = positionWorld.x.mul(11).add(positionWorld.z.mul(4)).add(drift).sin();
  const waveY = positionWorld.z.mul(13).sub(positionWorld.x.mul(3)).sub(drift.mul(.7)).sin();
  reflection.uvNode = reflection.uvNode.add(vec2(waveX, waveY).mul(.00045));
  const facing = cameraPosition.sub(positionWorld).normalize().y.saturate();
  const weight = facing.oneMinus().pow(2.1).mul(.55).add(.10).mul(strength);
  const materials = new Map();
  const originals = new Map();
  for (const mesh of puddles) {
    const original = mesh.material;
    if (!materials.has(original)) {
      const material = standardNodeMaterial(original);
      material.name = original.name + " · planar wet reflection";
      const coverage = puddleCoverage.get(original)?.smoothstep(.065, .41) ?? TSL.float(1);
      const reflectedLight = reflection.rgb.mul(weight).mul(coverage);
      material.emissiveNode = (material.emissiveNode ?? TSL.materialEmissive).add(reflectedLight);
      materials.set(original, material);
    }
    originals.set(mesh, original);
    mesh.material = materials.get(original);
  }

  return {
    mode: "planar",
    reflection,
    setEnabled(active) { strength.value = active ? 1 : 0; },
    dispose() {
      for (const [mesh, original] of originals) {
        if (mesh.material === materials.get(original)) mesh.material = original;
      }
      for (const material of materials.values()) material.dispose();
      reflection.target.removeFromParent();
      reflection.dispose();
    },
  };
}
