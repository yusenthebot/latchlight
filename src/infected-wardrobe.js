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
  cloth.color.multiplyScalar(0.28);
  cloth.metalness = 0;
  cloth.roughness = 0.94;
  return scene;
}

export async function loadYardWardrobe(loader) {
  const { scene } = await loader.loadAsync("assets/infected-yard/shunter.glb");
  const cloth = scene.getObjectByName("YardShunter").material;
  cloth.color.multiplyScalar(0.56);
  return scene;
}

export function fitNightShiftWardrobe(wardrobe, body, kind, id, caller = false, yardWardrobe = null) {
  const yard = kind === 0 && id === 0 && !caller && yardWardrobe;
  if (!wardrobe && !yard) return;
  let skin;
  body.traverse(node => { if (!skin && node.isSkinnedMesh) skin = node; });
  if (!skin) throw Error("Infected body has no skin for workwear");
  const pattern = caller ? 2 : (Math.floor(id / 2) + kind) % 3;
  const original = yard ? yard.getObjectByName("YardShunter") : wardrobe.getObjectByName("Workwear_" + kind + "_" + pattern);
  if (!original) throw Error("Missing infected workwear pattern");
  if (kind === 1 && id === 1 && !caller) {
    const trousers = wardrobe.getObjectByName("MillTrousers");
    if (trousers) bindWorkwear(skin, trousers, "Mill work trousers");
  }
  return bindWorkwear(skin, original, yard ? "Yard shunter" : ["Line vest", "Machine apron", "Stores vest"][pattern]);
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
