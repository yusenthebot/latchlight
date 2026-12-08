import { BlendMode, HalfFloatType, MaterialBlending, MeshStandardNodeMaterial, TSL } from "three/webgpu";
import { ssr } from "three/addons/tsl/display/SSRNode.js";
import { standardNodeMaterial } from "./level-gi.js";

const attachment = "wetSurface";
const wetLimit = .30;
const puddleCoverage = new WeakMap();
const { cameraViewMatrix, mrt, normalViewGeometry, normalWorldGeometry, normalize, output, positionWorld,
  roughness, time, vec4 } = TSL;

export const wetFloorMode = backend => backend === "webgpu" ? "ssr" : "environment";

export function isWetFloor(mesh, material = mesh.material) {
  if (!mesh.isMesh || !material?.isMeshStandardMaterial || material.transparent) return false;
  return /^WetPuddle(?:_|$)/i.test(mesh.name) || mesh.userData.wetFloor === true ||
    ((material.roughness < wetLimit || !!material.roughnessMap) &&
      (/floor|tile/i.test(mesh.name) || mesh.userData.surface === "tile"));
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

export function createWetFloorSSR({ backend, worldPass, camera, scene, enabled = true }) {
  if (wetFloorMode(backend) !== "ssr") return null;

  const buffers = mrt({ output, [attachment]: vec4(normalViewGeometry, 0) });
  buffers.setBlendMode(attachment, new BlendMode(MaterialBlending));
  buffers.setClearColor(attachment, 0, 0);
  worldPass.setMRT(buffers);
  const wet = worldPass.getTextureNode(attachment);
  worldPass.getTexture(attachment).type = HalfFloatType;

  const color = worldPass.getTextureNode("output");
  const depth = worldPass.getTextureNode("depth");
  const show = TSL.uniform(enabled ? 1 : 0);
  const sources = new Map();
  const replacements = new Map();
  const reflections = ssr(color, depth, wet, {
    camera,
    metalnessNode: wet.a,
    // r187's mirror shader still reads roughness on the no-hit path.
    roughnessNode: TSL.float(.12),
    binaryRefine: true,
  });
  reflections.blurQuality = 1;
  reflections.screenEdgeFadeBlack = true;
  reflections.resolutionScale = .50;
  reflections.quality.value = .46;
  reflections.maxDistance.value = 9;
  reflections.thickness.value = .11;
  reflections.maxLuminance.value = 3.5;

  for (const mesh of wetMeshes(scene)) {
    const original = mesh.material;
    const tag = /^WetPuddle(?:_|$)/i.test(mesh.name) || mesh.userData.wetFloor === true;
    let variants = replacements.get(original);
    if (!variants) replacements.set(original, variants = new Map());
    if (!variants.has(tag)) {
      const material = standardNodeMaterial(original);
      const world = positionWorld;
      const drift = time.mul(2.35);
      const a = world.x.mul(19.3).add(world.z.mul(7.1)).add(drift).sin();
      const b = world.z.mul(24.8).sub(world.x.mul(6.7)).sub(drift.mul(.67)).sin();
      const ripple = cameraViewMatrix.mul(vec4(a.mul(.016), 0, b.mul(.019), 0)).xyz;
      const normal = normalize(normalViewGeometry.add(ripple));
      const glossy = tag ? TSL.float(1) : roughness.smoothstep(.19, wetLimit).oneMinus();
      const floor = normalWorldGeometry.y.smoothstep(.68, .94);
      const coverage = puddleCoverage.get(original)?.smoothstep(.065, .41) ?? TSL.float(1);
      const wetOutput = mrt({ [attachment]: vec4(normal, glossy.mul(floor).mul(coverage).mul(show)) });
      material.mrtNode = material.mrtNode?.merge(wetOutput) ?? wetOutput;
      variants.set(tag, material);
    }
    const replacement = variants.get(tag);
    mesh.material = replacement;
    sources.set(mesh, { original, replacement });
  }

  const reflection = reflections.getTextureNode();
  return {
    mode: "ssr", reflections,
    setEnabled(active) { show.value = active ? 1 : 0; },
    sample(at) {
      // r187's mirror ray already attenuates by distance and grazing Fresnel.
      // Remask against full-resolution geometry to suppress half-res edge spill.
      const weight = wet.sample(at).a.saturate();
      const inset = at.min(at.oneMinus());
      const edge = inset.x.min(inset.y).smoothstep(.005, .10);
      return reflection.sample(at).rgb.mul(weight.mul(edge).mul(.87));
    },
    dispose() {
      for (const [mesh, { original, replacement }] of sources) {
        if (mesh.material === replacement) mesh.material = original;
      }
      for (const variants of replacements.values()) {
        for (const material of variants.values()) material.dispose();
      }
      reflections.dispose();
    },
  };
}

function wetMeshes(scene) {
  const meshes = [];
  scene.traverse(mesh => {
    if (isWetFloor(mesh)) meshes.push(mesh);
  });
  return meshes;
}
