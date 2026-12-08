import { Color, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, NoColorSpace,
  SRGBColorSpace, TextureLoader, TSL } from "three/webgpu";
import { RISE, roomZoneAt } from "./solo-layout.js";

const fallback = [0x9baec5, .095, 0xb8bac5, .18];
const roomProfiles = {
  corridor_entry: [0x9facbd, .105, 0xced0c4, .26],
  corridor_main: [0x9baec5, .095, 0xc7d0c4, .30],
  duty_records_room: [0xabbcc9, .115, 0xf6d5ab, .33],
  north_vestibule: [0x9aadc4, .11, 0xe9bb98, .24],
  stairwell: [0xacc7dc, .16, 0xb7cfdc, .21],
  stairwell_return: [0xa5b9c9, .13, 0xc8d2cd, .23],
  upper_landing: [0xacc5d9, .15, 0xc4cbd1, .24],
  upper_duty_gallery: [0xabb9cf, .12, 0xefc7a1, .25],
};

const saturate = value => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

export function advancePowerBlend(current, target, dt) {
  target = saturate(target);
  if (dt === undefined) return target;
  return current + (target - current) * -Math.expm1(-5.4 * Math.max(0, dt || 0));
}

export function sampleRoomIrradiance(position, powerBlend = 0, metadata = null) {
  const { x, y, z } = position;
  const floor = y >= RISE - .025 ? RISE : 0;
  const zone = roomZoneAt({ x, y: floor, z }).id;
  const [off, offIntensity, on, onIntensity] = roomProfiles[zone] ?? fallback;
  const blend = saturate(powerBlend);
  const color = new Color(off).lerp(new Color(on), blend);
  let intensity = offIntensity + (onIntensity - offIntensity) * blend;
  const offMeasured = metadata?.states?.powerOff?.zoneAverageIrradiance?.[zone];
  const onMeasured = metadata?.states?.powerOn?.zoneAverageIrradiance?.[zone];
  const valid = rgb => Array.isArray(rgb) && rgb.length === 3 && rgb.every(v => Number.isFinite(v) && v >= 0);
  if (valid(offMeasured) && valid(onMeasured)) {
    const radiance = new Color(...offMeasured).lerp(new Color(...onMeasured), blend);
    const peak = Math.max(radiance.r, radiance.g, radiance.b);
    if (peak > 0) color.copy(radiance).multiplyScalar(1 / peak);
    intensity = Math.max(.085, Math.min(.56, peak * .68));
  }
  const groundColor = color.clone().lerp(new Color(0x8a715c), .38);
  return { zone, color, groundColor, intensity };
}

export function standardNodeMaterial(material) {
  if (material.isNodeMaterial) return material.clone();
  const node = material.isMeshPhysicalMaterial ? new MeshPhysicalNodeMaterial() : new MeshStandardNodeMaterial();
  // Mirror r187 NodeLibrary.fromMaterial and keep GLTF texture and alpha settings.
  for (const key of Object.keys(material)) {
    if (key !== "uuid" && key !== "type") node[key] = material[key];
  }
  return node;
}

export function applyMacroBreakup(material) {
  if (!material.isMeshStandardMaterial) return material;
  const node = standardNodeMaterial(material);
  const { mix, mx_noise_float, positionWorld, materialColor, materialRoughness } = TSL;
  const point = positionWorld.mul(.63);
  const broad = mx_noise_float(point).mul(.70)
    .add(mx_noise_float(point.mul(3.17).add(19)).mul(.30)).smoothstep(-.56, .64);
  node.colorNode = (node.colorNode ?? materialColor).mul(mix(.81, 1.08, broad));
  node.roughnessNode = (node.roughnessNode ?? materialRoughness).add(mix(.09, -.045, broad)).clamp(.045, 1);
  return node;
}

const loadMetadata = async url => {
  const response = await fetch(url);
  return response.ok ? response.json() : null;
};

export function createLevelGI({
  powerOffUrl = "assets/level/lightmap-poweroff.webp",
  powerOnUrl = "assets/level/lightmap-poweron.webp",
  metaUrl = "assets/level/lightmap-meta.json",
  loadTexture = url => new TextureLoader().loadAsync(url),
  loadMeta = loadMetadata,
} = {}) {
  const { context, mix, texture, uniform, uv, vec3 } = TSL;
  const power = uniform(0);
  const intensity = uniform(1);
  const replacements = new Map();
  const assigned = new Map();
  let irradiance, metadata, textures = [], disposed = false, ready;

  const load = () => ready ??= Promise.allSettled([
    Promise.resolve().then(() => loadTexture(powerOffUrl)),
    Promise.resolve().then(() => loadTexture(powerOnUrl)),
    Promise.resolve().then(() => loadMeta(metaUrl)),
  ]).then(([off, on, meta]) => {
    metadata = meta.value ?? null;
    textures = [...new Set([off.value, on.value].filter(value => value?.isTexture))];
    if (disposed || textures.length === 0) {
      for (const map of textures) map.dispose();
      textures = [];
      return { available: false, dualState: false, metadata };
    }
    for (const map of textures) {
      map.colorSpace = metadata?.colorSpace === "linear" ? NoColorSpace : SRGBColorSpace;
      map.flipY = metadata?.flipY ?? false;
      map.channel = 1;
      map.needsUpdate = true;
    }
    const scale = metadata?.lightMapIntensity ?? metadata?.irradianceScale ?? metadata?.threeJsUsage?.materialLightMapIntensity;
    if (Number.isFinite(scale) && scale >= 0) {
      intensity.value = scale;
    }
    const lightOff = texture(off.value?.isTexture ? off.value : textures[0], uv(1)).rgb;
    const lightOn = texture(on.value?.isTexture ? on.value : textures[0], uv(1)).rgb;
    irradiance = (textures.length === 1 ? lightOff : mix(lightOff, lightOn, power)).mul(intensity);
    return { available: true, dualState: textures.length === 2, metadata };
  });

  const overheadFloor = {
    Arch_CeilingPlenum: .225,
    Arch_Ceilings: .095,
    Arch_Staircase: .050,
  };
  const architectureParts = new Set(["Arch_Walls", ...Object.keys(overheadFloor)]);

  function applyMaterial(source, part) {
    if (!source.isMeshStandardMaterial) return source;
    if (!replacements.has(source)) replacements.set(source, new Map());
    const variants = replacements.get(source);
    if (!variants.has(part)) {
      const material = part === "Arch_Walls" ? applyMacroBreakup(source) : standardNodeMaterial(source);
      const existing = material.contextNode?.getFlowContextData();
      const floor = overheadFloor[part];
      // The atlas retains the baked directional detail. A cool diffuse floor lifts
      // isolated recesses where compressed dark texels otherwise quantize to black.
      const indirect = floor ? irradiance.max(vec3(.84, .93, 1).mul(floor)) : irradiance;
      material.contextNode = context({ ...existing, getGI: () => indirect });
      material.lightMap = null;
      variants.set(part, material);
    }
    return variants.get(part);
  }

  return {
    get ready() { return load(); },
    get powerBlend() { return power.value; },
    setPowerState(target, smoothDt) {
      power.value = advancePowerBlend(power.value, target, smoothDt);
      return power.value;
    },
    sampleRoomIrradiance: (position, blend = power.value) => sampleRoomIrradiance(position, blend, metadata),
    async apply(root) {
      await load();
      if (!irradiance || disposed) return 0;
      let count = 0;
      root.traverse(mesh => {
        if (!mesh.isMesh || !mesh.geometry.hasAttribute("uv1") || assigned.has(mesh)) return;
        let part = mesh;
        while (part && !architectureParts.has(part.name)) part = part.parent;
        const source = mesh.material;
        const material = Array.isArray(source)
          ? source.map(material => applyMaterial(material, part?.name))
          : applyMaterial(source, part?.name);
        if (Array.isArray(source) ? material.every((item, i) => item === source[i]) : material === source) return;
        assigned.set(mesh, { source, material });
        mesh.material = material;
        count++;
      });
      return count;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const [mesh, { source, material }] of assigned) {
        if (mesh.material === material) mesh.material = source;
      }
      for (const variants of replacements.values()) {
        for (const material of variants.values()) material.dispose();
      }
      for (const map of textures) map.dispose();
      assigned.clear();
      replacements.clear();
      textures = [];
    },
  };
}
