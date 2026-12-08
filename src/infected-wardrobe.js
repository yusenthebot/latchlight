import { TextureSource } from "three/webgpu";

// The three patterns share one fabric atlas and the host body's existing bone palette.
export async function loadNightShiftWardrobe(loader) {
  const [base, mill] = await Promise.all([
    loader.loadAsync("assets/infected-shift/workwear.glb"),
    loader.loadAsync("assets/infected-shift/mill-trousers.glb"),
  ]);
  const scene = base.scene;
  scene.add(mill.scene);
  // All six patterns share the same cloth. Keep the weave visible under the close shoulder light.
  const cloth = scene.getObjectByName("Workwear_0_0").material;
  cloth.color.multiplyScalar(0.62);
  cloth.metalness = 0;
  cloth.roughness = 1;
  return scene;
}

export async function loadYardWardrobe(loader) {
  const { scene } = await loader.loadAsync("assets/infected-yard/shunter.glb");
  const cloth = scene.getObjectByName("YardShunter").material;
  cloth.color.multiplyScalar(0.56);
  return scene;
}

const doorCloth = new WeakMap();

function porterCloth(source) {
  const material = source.clone(), map = source.map;
  material.color.setRGB(.71,.74,.75);
  material.roughness = .95;
  if (!map?.image) return material;
  const {width,height} = map.image;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.drawImage(map.image,0,0);
  const pixels = context.getImageData(0,0,Math.floor(width/2),Math.floor(height*.625));
  // The canvas shell gets a washed blue-grey finish. Keep the two sewn
  // tape bands and their worn grain from the original albedo and normal maps.
  for (let y = 0; y < pixels.height; y++) {
    if (y >= height*.275 && y < height*.347) continue;
    for (let x = 0; x < pixels.width; x++) {
      const i = 4*(y*pixels.width+x);
      const shade = .21*pixels.data[i] + .72*pixels.data[i+1] + .07*pixels.data[i+2];
      pixels.data[i] = shade * .63;
      pixels.data[i+1] = shade * .77;
      pixels.data[i+2] = shade * .89;
    }
  }
  context.putImageData(pixels,0,0);
  material.map = map.clone();
  material.map.source = new TextureSource(canvas);
  material.map.needsUpdate = true;
  return material;
}

const custodianClothCache = new Map();

export function applyCustodianVariant(body, variant = 0, id = 0, doorPorter = false) {
  // Variant 0 (Fire-door Porter & even custodians): dark-slate institutional coverall + crooked ID lanyard.
  // Variant 1 (Corridor / upstairs night-shift custodians): weathered charcoal-soot workwear + toggled lanyard.
  const lanyard = body.getObjectByName("Custodian_Lanyard");
  if (lanyard) {
    lanyard.visible = doorPorter || variant === 0 || (id % 3 === 0);
  }
  const coverall = body.getObjectByName("Custodian_Coverall");
  if (!coverall) return;
  coverall.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let changed = false;
    const next = mats.map((source) => {
      if (!source?.isMeshStandardMaterial) return source;
      if (source.name === "Custodian_Undershirt") {
        const key = `${source.uuid}:undershirt:${variant}`;
        let material = custodianClothCache.get(key);
        if (!material) {
          material = source.clone();
          material.metalness = 0;
          material.roughness = 0.98;
          material.color.setRGB(...(variant === 1 ? [0.60, 0.60, 0.58] : [0.68, 0.68, 0.66]));
          custodianClothCache.set(key, material);
        }
        changed = true;
        return material;
      }
      if (source.name !== "Custodian_Coverall") return source;
      const key = `${source.uuid}:${variant}:${doorPorter ? 1 : 0}`;
      let material = custodianClothCache.get(key);
      if (!material) {
        material = source.clone();
        material.metalness = 0.03;
        if (variant === 1 && !doorPorter) {
          // Soot-stained charcoal-olive workwear variant - calibrated for close bodycam LED.
          material.color.setRGB(0.56, 0.59, 0.54);
          material.roughness = 0.98;
        } else {
          // Damp dark-slate institutional custodian coverall with weathered reflective safety bands.
          material.color.setRGB(0.64, 0.67, 0.71);
          material.roughness = 0.96;
        }
        if (material.normalMap) material.normalScale.setScalar(1.35);
        custodianClothCache.set(key, material);
      }
      changed = true;
      return material;
    });
    if (changed) mesh.material = Array.isArray(mesh.material) ? next : next[0];
  });
}

export function fitNightShiftWardrobe(wardrobe, body, kind, id, caller = false, yardWardrobe = null, doorPorter = false) {
  const yard = kind === 0 && id === 0 && !caller && yardWardrobe;
  if (!wardrobe && !yard) return;
  let skin;
  body.traverse(node => { if (!skin && node.isSkinnedMesh) skin = node; });
  if (!skin) throw Error("Infected body has no skin for workwear");
  const pattern = doorPorter ? 0 : caller ? 2 : (Math.floor(id / 2) + kind) % 3;
  const original = yard ? yard.getObjectByName("YardShunter") : wardrobe.getObjectByName("Workwear_" + kind + "_" + pattern);
  if (!original) throw Error("Missing infected workwear pattern");
  if (kind === 1 && id === 1 && !caller) {
    const trousers = wardrobe.getObjectByName("MillTrousers");
    if (trousers) bindWorkwear(skin, trousers, "Mill work trousers");
  }
  const coat = bindWorkwear(skin, original, yard ? "Yard shunter" : ["Line vest", "Machine apron", "Stores vest"][pattern]);
  if (doorPorter) {
    const source = coat.material;
    if (!doorCloth.has(source)) doorCloth.set(source,porterCloth(source));
    coat.material = doorCloth.get(source);
  }
  return coat;
}

function bindWorkwear(skin, original, name) {
  const garment = new skin.constructor(original.geometry, original.material);
  garment.name = name;
  garment.position.copy(skin.position);
  garment.quaternion.copy(skin.quaternion);
  garment.scale.copy(skin.scale);
  garment.bindMode = skin.bindMode;
  garment.bind(skin.skeleton, skin.bindMatrix);
  garment.frustumCulled = false;
  garment.castShadow = garment.receiveShadow = true;
  skin.parent.add(garment);
  return garment;
}

// The vertex positions are already in the glTF Base HumanHead bind space.
export function fitGrinderGoggles(template, head, sourceIndex, id, caller, dressing) {
  if (!template || !head || sourceIndex !== 1 || id !== 1 || caller || dressing) return null;
  const pair = template.clone(true);
  pair.name = "Grinder goggles";
  pair.traverse(node => {
    if (node.isMesh) {
      node.userData.goggle = true;
      node.castShadow = node.receiveShadow = true;
    }
  });
  head.add(pair);
  return pair;
}
