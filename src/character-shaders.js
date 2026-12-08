import { Color, DoubleSide, MathUtils, MeshPhysicalNodeMaterial, PhysicalLightingModel, Vector4 } from "three/webgpu";
import {
  context, diffuseContribution, float, Fn, If, materialColor, materialRoughness, mix, normalView, normalViewGeometry,
  positionGeometry, positionViewDirection, uniform, uniformArray, vec2, vec3, vec4,
} from "three/tsl";
import { sampleRoomIrradiance } from "./level-gi.js";

class SkinLightingModel extends PhysicalLightingModel {
  direct(input, builder) {
    const { lightColor, lightDirection, reflectedLight } = input;
    const peak = lightColor.r.max(lightColor.g).max(lightColor.b);
    const light = lightColor.div(peak.sub(1.4).max(0).mul(.55).add(1));
    super.direct({ ...input, lightColor: light.mul(.82) }, builder);

    // Use the geometry normal for the scatter lobe so pore normals don't punch
    // holes into the terminator. The physical lobes still use the mapped normal.
    const cosine = normalViewGeometry.dot(lightDirection);
    const wrap = cosine.add(.38).div(1.38).clamp().pow(1.45);
    const fringe = cosine.smoothstep(-.38, .03).mul(cosine.smoothstep(.02, .76).oneMinus());
    const scatter = vec3(.18, .15, .13).mul(wrap)
      .add(vec3(.31, .065, .036).mul(fringe));
    reflectedLight.directDiffuse.addAssign(diffuseContribution.mul(light, scatter, 1 / Math.PI));
  }
}

class SkinNodeMaterial extends MeshPhysicalNodeMaterial {
  setupLightingModel() {
    return new SkinLightingModel(this.useClearcoat, this.useSheen);
  }
}

function fromMaterial(source, target = new MeshPhysicalNodeMaterial()) {
  const owned = source.clone();
  // Keep glTF's texture transforms and alpha settings. Clone the material state
  // while sharing its immutable textures.
  for (const key of Object.keys(owned)) {
    if (key !== "uuid" && key !== "type") target[key] = owned[key];
  }
  return target;
}

function addRoomFill(material, irradiance, strength) {
  if (irradiance) material.contextNode = context({
    ...material.contextNode?.getFlowContextData(),
    getGI: () => irradiance.mul(strength),
  });
  return material;
}

export function createSkinNodeMaterial(source, irradiance) {
  const material = fromMaterial(source, new SkinNodeMaterial());
  if (!material.roughnessMap && material.roughness === 1) material.roughness = .53;
  material.metalness = 0;
  const limbs = /_Limbs_Skin$/i.test(source.name);
  material.clearcoat = limbs ? .025 : .28;
  material.clearcoatRoughness = limbs ? .52 : .22;
  material.specularIntensity = limbs ? .18 : .61;
  if (limbs) material.roughnessNode = materialRoughness.mul(.75).add(.22).clamp(.46, .95);
  return addRoomFill(material, irradiance, 1.15);
}

export function createHairNodeMaterial(source, irradiance) {
  const material = fromMaterial(source);
  // The tint floor is in linear color, after sampling the baked strands.
  const floor = new Color(0x1f1814);
  material.colorNode = vec4(materialColor.rgb.mul(.92).add(vec3(floor.r, floor.g, floor.b)), materialColor.a);
  material.alphaHash = false;
  material.alphaTest = source.alphaTest > 0 ? source.alphaTest : .47;
  material.transparent = false;
  material.depthWrite = true;
  material.side = DoubleSide;
  material.metalness = 0;
  const cards = source.transparent || source.alphaTest > 0 || !!source.alphaMap;
  material.sheen = cards ? .08 : .30;
  if (cards) {
    material.specularIntensity = .10;
    material.envMapIntensity = .42;
    material.ior = 1.35;
  }
  material.sheenRoughness = .45;
  material.sheenColor.setHex(0x837362);
  // A small warm multiple-scattering floor keeps the darkest strands legible
  // when the shoulder lamp grazes them and scene radiance is low.
  const rim = normalView.dot(positionViewDirection).clamp().oneMinus().pow(2);
  material.emissiveNode = material.colorNode.rgb.mul(rim.mul(.12).add(.12))
    .add(vec3(.009, .006, .004).mul(rim.mul(.28).add(.65)));
  // The strand cards run along UV V. Use the derivative-based UV frame when
  // the mesh doesn't carry tangents, without an anisotropy texture.
  material.anisotropyNode = vec2(0, cards ? .49 : .72);
  material.roughnessNode = materialRoughness.mul(.78).clamp(cards ? .44 : .26, cards ? .78 : .66);
  return addRoomFill(material, irradiance, 1.13);
}

function createHairCapNodeMaterial(source, irradiance) {
  const material = fromMaterial(source);
  // The sculpted cap closes the gaps between cards with matte, opaque hair.
  material.alphaTest = 0;
  material.alphaHash = false;
  material.transparent = false;
  material.depthWrite = true;
  material.metalness = 0;
  material.specularIntensity = .10;
  material.envMapIntensity = .42;
  return addRoomFill(material, irradiance, 1.13);
}

export function createEyeNodeMaterial(source, irradiance) {
  const material = fromMaterial(source);
  material.clearcoat = 1;
  material.clearcoatRoughness = .04;
  material.envMapIntensity = 1.1;
  material.roughness = .04;
  material.metalness = 0;
  const sclera = materialColor.rgb.g.smoothstep(.09, .55);
  material.colorNode = mix(materialColor.rgb, materialColor.rgb.mul(vec3(1.03, .91, .89)), sclera);
  const rim = normalView.dot(positionViewDirection).clamp().oneMinus().pow(3).mul(.08);
  material.emissiveNode = materialColor.rgb.mul(vec3(.83, .74, .70), rim);
  return addRoomFill(material, irradiance, 1.07);
}

export function upgradeClothMaterial(source, irradiance) {
  const material = fromMaterial(source);
  material.sheen = .25;
  material.sheenRoughness = .75;
  material.sheenColor.setHex(0x88858b);
  if (/_Smock$/i.test(source.name)) {
    material.colorNode = vec4(materialColor.rgb.mul(.80), materialColor.a);
    material.sheen = .065;
    material.sheenRoughness = .86;
    material.sheenColor.setHex(0x625b57);
    material.specularIntensity = .20;
    material.roughnessNode = materialRoughness.mul(.90).add(.09).clamp(.38, .95);
  } else material.roughnessNode = materialRoughness.sub(.55).mul(1.22).add(.57).clamp(.27, .88);
  return addRoomFill(material, irradiance, 1.03);
}

function createTeethNodeMaterial(source, irradiance) {
  const material = fromMaterial(source);
  material.metalness = 0;
  material.clearcoat = .38;
  material.clearcoatRoughness = .16;
  material.specularIntensity = .46;
  material.roughnessNode = materialRoughness.clamp(.20, .72);
  return addRoomFill(material, irradiance, .72);
}

export const heroSkinMaterial = /_Skin$/i;
export const heroClothMaterial = /_(?:Cloth_.+|Outfit|Footwear|Coverall|Undershirt|Boots(?:_Props)?)$/i;

export const heroWoundSlotCount = 4;
const woundUniforms = new WeakMap();
export const heroWoundUniforms = mesh => woundUniforms.get(mesh);

function addWounds(material, spots, hair = false) {
  // The struck bone maps the contacts into this unskinned position attribute
  // so the wounds follow the character through animation and ragdoll.
  const rest = positionGeometry.toVarying("v_woundRestPosition");
  const wound = Fn(() => {
    const mask = float(0).toVar();
    If(spots.enabled.greaterThan(0), () => {
      for (let i = 0; i < heroWoundSlotCount; i++) {
        const center = spots.centers.element(i), normal = spots.normals.element(i);
        const delta = rest.sub(center.xyz).mul(center.w).toVar();
        const depth = delta.dot(normal.xyz).toVar();
        const edge = delta.x.mul(13).add(delta.y.mul(7)).sin()
          .mul(delta.z.mul(16).sub(delta.y.mul(9)).sin()).mul(.11).add(.96);
        const shape = delta.dot(delta).add(depth.mul(depth).mul(hair ? .35 : 2)).sqrt().mul(edge);
        mask.assign(mask.max(shape.smoothstep(.19, 1).oneMinus().mul(normal.w)));
      }
    });
    return mask;
  })().toVar();
  const base = vec4(material.colorNode ?? materialColor);
  const wet = base.rgb.mul(vec3(.48, .16, .18)).add(vec3(hair ? .052 : .016, .00038, .00064));
  material.colorNode = vec4(mix(base.rgb, wet, wound), base.a);
  material.roughnessNode = mix(material.roughnessNode ?? materialRoughness, .12, wound);
}

const woundedHair = new WeakSet();

export function linkHeroHairWounds(meshes, headSkin, spots) {
  for (const mesh of meshes) {
    // The hair and opaque hair cap cover the scalp in the shared bind space.
    if (!mesh.bindMatrix.equals(headSkin.bindMatrix)) continue;
    for (const material of [mesh.material].flat()) {
      if (!/_Hair(?:_Cap)?$/i.test(material.name) || woundedHair.has(material)) continue;
      addWounds(material, spots, true);
      woundedHair.add(material);
    }
  }
}

const upgrades = [
  [heroSkinMaterial, createSkinNodeMaterial],
  [/_(?:Hair|Eyebrows)$/i, createHairNodeMaterial],
  [/_Hair_Cap$/i, createHairCapNodeMaterial],
  [/_Eyes?(?:_Cornea)?$/i, createEyeNodeMaterial],
  [/_Teeth$/i, createTeethNodeMaterial],
  [heroClothMaterial, upgradeClothMaterial],
];

export function upgradeHeroMaterials(root, { levelGI } = {}) {
  const irradiance = uniform(new Color());
  const target = new Color();
  const probe = levelGI ?? { sampleRoomIrradiance };
  const materials = new Map();
  root.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const sources = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const canWound = source => heroSkinMaterial.test(source.name) || heroClothMaterial.test(source.name);
    if (sources.some(canWound)) woundUniforms.set(mesh, {
      enabled: uniform(0),
      centers: uniformArray(Array.from({ length: heroWoundSlotCount }, () => new Vector4(0, 0, 0, 0)), "vec4"),
      normals: uniformArray(Array.from({ length: heroWoundSlotCount }, () => new Vector4(0, 0, 0, 0)), "vec4"),
    });
    function upgrade(source) {
      const factory = upgrades.find(([name]) => name.test(source.name))?.[1];
      if (canWound(source)) {
        const material = factory(source, irradiance);
        addWounds(material, woundUniforms.get(mesh));
        return material;
      }
      if (!materials.has(source)) {
        materials.set(source, factory ? factory(source, irradiance) : source.clone());
      }
      return materials.get(source);
    }
    // Thin facial parts, cards and layered clothing can shadow themselves at
    // the shoulder lamp's near plane. They still cast onto the room.
    if (sources.some(material => upgrades.some(([name]) => name.test(material.name))))
      mesh.receiveShadow = false;
    const replacements = sources.map(upgrade);
    mesh.material = Array.isArray(mesh.material) ? replacements : replacements[0];
  });

  return {
    update(position, dt) {
      const { color, intensity } = probe.sampleRoomIrradiance(position);
      target.copy(color).multiplyScalar(intensity * 1.75);
      irradiance.value.lerp(target, dt > 0 ? 1 - Math.exp(-5.2 * dt) : 1);
    },
  };
}

export async function createCharacterRoomProbe(world) {
  if (world.levelGI?.sampleRoomIrradiance) return world.levelGI;
  // createEncounter receives the world facade. Reuse the baker's measured
  // room data without allocating another pair of lightmap textures.
  const metadata = await fetch("assets/level/lightmap-meta.json")
    .then(response => response.ok ? response.json() : null).catch(() => null);
  let blend = Number(Boolean(world.powerOn));
  return {
    advance(dt) { blend = MathUtils.damp(blend, Number(Boolean(world.powerOn)), 5.4, dt); },
    sampleRoomIrradiance(position) { return sampleRoomIrradiance(position, blend, metadata); },
  };
}
