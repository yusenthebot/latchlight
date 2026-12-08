import { Float32BufferAttribute, MathUtils, TextureSource, TextureLoader } from "three/webgpu";

const loader = new TextureLoader();
const skinFinish = new WeakMap();

function porterCornealFinish(source) {
  const {width,height} = source.image;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d",{willReadFrequently:true});
  context.drawImage(source.image,0,0);
  // The isolated lower-right UV islands hold the clouded and clear globes.
  // Lower roughness only over the corneas, letting the real beam supply the highlight.
  for (const [u, strength] of [[.851,.31],[.949,.67]]) {
    const x = Math.floor((u-.036)*width), y = Math.floor(.744*height);
    const w = Math.ceil(.072*width), h = Math.ceil(.130*height);
    const pixels = context.getImageData(x,y,w,h);
    for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
      const distance = Math.hypot((col+.5)*2/w-1,(row+.5)*2/h-1);
      const green = (row*w+col)*4+1;
      pixels.data[green] *= 1-strength*(1-MathUtils.smootherstep(distance,.35,1));
    }
    context.putImageData(pixels,x,y);
  }
  const roughness = source.clone();
  roughness.source = new TextureSource(canvas);
  roughness.needsUpdate = true;
  return roughness;
}

export function blendPorterComplexion(mesh) {
  if (!mesh?.material.userData.doorResidentFace) return;
  const material = mesh.material;
  const position = mesh.geometry.getAttribute("position");
  const colors = new Float32Array(position.count * 3);
  // The scan uses the body's millimetre bind coordinates. Darken and cool
  // the transition only at the throat where it meets the original collar.
  for (let i = 0; i < position.count; i++) {
    const fade = 1 - MathUtils.smootherstep(position.getZ(i), 1493, 1594);
    colors[i * 3] = 1 - fade * .25;
    colors[i * 3 + 1] = 1 - fade * .22;
    colors[i * 3 + 2] = 1 - fade * .17;
  }
  mesh.geometry.setAttribute("color",new Float32BufferAttribute(colors,3));
  material.vertexColors = true;
  material.color.multiplyScalar(.86);
  material.roughness = .94;
  if (material.roughnessMap?.image) material.roughnessMap = porterCornealFinish(material.roughnessMap);
  material.needsUpdate = true;
}

const custodianSkinCache = new Map();

export function finishCustodianComplexion(body, variant = 0, doorPorter = false) {
  const key = `${variant}:${doorPorter ? 1 : 0}`;
  body.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let replaced = false;
    const next = mats.map((source) => {
      if (!source?.isMeshStandardMaterial) return source;
      if (source.name === "Custodian_Skin" || source.name === "Custodian_Hands_Skin") {
        const cacheKey = `${source.uuid}:${key}`;
        let material = custodianSkinCache.get(cacheKey);
        if (!material) {
          material = source.clone();
          material.metalness = 0;
          // Preserve clammy sweat roughness variation from baked ORM while calibrating albedo for close-range bodycam LED.
          material.roughness = variant === 1 ? 0.97 : 0.94;
          material.color.setRGB(
            ...(variant === 1 ? [0.64, 0.62, 0.59] : doorPorter ? [0.70, 0.68, 0.65] : [0.67, 0.65, 0.62]),
          );
          if (material.normalMap) material.normalScale.setScalar(1.18);
          custodianSkinCache.set(cacheKey, material);
        }
        replaced = true;
        return material;
      }
      if (source.name === "Custodian_Eyes") {
        const cacheKey = `${source.uuid}:eyes`;
        let material = custodianSkinCache.get(cacheKey);
        if (!material) {
          material = source.clone();
          material.metalness = 0;
          // Dampen diffuse sclera under close LED while keeping wet corneal specular catchlight crisp.
          material.color.setRGB(0.84, 0.82, 0.80);
          material.roughness = 0.48;
          material.envMapIntensity = 1.15;
          custodianSkinCache.set(cacheKey, material);
        }
        replaced = true;
        return material;
      }
      return source;
    });
    if (replaced) mesh.material = Array.isArray(mesh.material) ? next : next[0];
  });
}

export function finishResidenceSkin(body, sourceIndex) {
  // The grinder has separate exposed meshes. Cloth, the ripped forearms
  // and the goggles retain their imported finish, using the same UV atlas.
  if (sourceIndex!==1) return;
  body.traverse(mesh=>{
    if (!mesh.isSkinnedMesh || !/^Z_(Head|[LR]_ArmPalm)$/.test(mesh.name)) return;
    const source=mesh.material;
    if (!source?.isMeshStandardMaterial) return;
    let material=skinFinish.get(source);
    if (!material) {
      material=source.clone();
      material.metalness=0;
      material.roughness*=.88;
      if (material.normalMap) material.normalScale.multiplyScalar(1.08);
      skinFinish.set(source,material);
      skinFinish.set(material,material);
    }
    mesh.material=material;
  });
}

/** Apply once to each source rig, before SkeletonUtils clones it for the crowd. */
export async function applyInfectedComplexion(root, sourceIndex) {
  const rig = ["peter_d", "pxltiger"][sourceIndex];
  if (!rig) return;
  const materials = new Set();
  root.traverse((mesh) => {
    if (mesh.isSkinnedMesh && !mesh.material.userData.scannedResidentFace) {
      materials.add(mesh.material);
    }
  });
  const [color, surface] = await Promise.all(
    ["color", "surface"].map((kind) =>
      loader.loadAsync(`assets/infected-complexion/${rig}-${kind}.webp`),
    ),
  );
  for (const material of materials) {
    const original = material.map;
    color.colorSpace = original.colorSpace;
    for (const texture of [color, surface]) {
      texture.flipY = false;
      texture.wrapS = original.wrapS;
      texture.wrapT = original.wrapT;
      texture.minFilter = original.minFilter;
      texture.magFilter = original.magFilter;
      texture.anisotropy = original.anisotropy;
    }
    material.map = color;
    material.roughnessMap = surface;
    material.metalnessMap = surface;
    // Eye highlights now come only from actual lights in the scene.
    material.emissiveIntensity = 0;
    material.emissiveMap = null;
    material.needsUpdate = true;
  }
}
