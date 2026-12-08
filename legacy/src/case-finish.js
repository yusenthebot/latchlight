import { ImageLoader, Source } from "three/webgpu";

const maps = {map:"diff", normalMap:"nor_gl", roughnessMap:"arm", metalnessMap:"arm"};

export function caseFinish(model) {
  const parts = [];
  model.traverse(mesh => {
    if (mesh.isMesh) parts.push({mesh, base:mesh.material});
  });
  let selected = false, revision = 0;
  const materials = new Map(), textures = new Map();

  async function load(version) {
    const loader = new ImageLoader();
    const images = new Map(await Promise.all(["diff","nor_gl","arm"].map(async channel => {
      const file = "./assets/props/metal_toolbox/textures/metal_toolbox_" + channel + "_2k.jpg";
      return [channel, await loader.loadAsync(file)];
    })));
    if (version !== revision) return;
    for (const {mesh, base} of parts) {
      if (!materials.has(base)) {
        const detail = base.clone();
        for (const [slot, channel] of Object.entries(maps)) {
          const original = base[slot];
          if (!original) continue;
          if (!textures.has(original)) {
            const texture = original.clone();
            texture.source = new Source(images.get(channel));
            texture.needsUpdate = true;
            textures.set(original, texture);
          }
          detail[slot] = textures.get(original);
        }
        materials.set(base,detail);
      }
      mesh.material = materials.get(base);
    }
  }

  return function select(detail) {
    if (detail === selected) return;
    selected = detail;
    revision++;
    if (detail) {
      load(revision).catch(error => console.warn("记录箱沿用基础材质", error));
    } else {
      for (const {mesh,base} of parts) mesh.material = base;
      for (const texture of textures.values()) texture.dispose();
      for (const material of materials.values()) material.dispose();
      textures.clear();
      materials.clear();
    }
  };
}
