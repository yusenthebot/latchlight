import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { SPAWNS } from "./solo-layout.js";
import { createHeroActor } from "./solo-hero-actor.js";

const fallbackPath = "assets/infected/custodian_hero.glb";

export async function loadSoloHeroes(scene, {
  request = globalThis.fetch,
  loader = new GLTFLoader(),
  specs = SPAWNS,
} = {}) {
  let fallback;
  const assets = await Promise.all(specs.map(async spec => {
    const response = await request(spec.asset);
    if (response.status === 204 || response.status === 404 || response.status === 410) {
      fallback ??= loader.loadAsync(fallbackPath);
      return { spec, asset: await fallback, fallback: true };
    }
    if (!response.ok) throw new Error(`Cannot load ${spec.asset}: HTTP ${response.status}`);
    const path = spec.asset.slice(0, spec.asset.lastIndexOf("/") + 1);
    return { spec, asset: await loader.parseAsync(await response.arrayBuffer(), path), fallback: false };
  }));
  const actors = assets.map(({ spec, asset, fallback }) => createHeroActor(spec, asset, fallback));
  scene.add(...actors.map(actor => actor.root));
  return actors;
}
