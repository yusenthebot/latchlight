import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { SPAWNS } from "./solo-layout.js";
import { createHeroActor } from "./solo-hero-actor.js";

export async function loadSoloHeroes(scene, {
  request = globalThis.fetch,
  loader = new GLTFLoader(),
  specs = SPAWNS,
  levelGI,
} = {}) {
  const assets = await Promise.all(specs.map(async spec => {
    const response = await request(spec.asset);
    if (!response.ok || response.status === 204)
      throw new Error(`Cannot load ${spec.asset}: HTTP ${response.status}`);
    const path = spec.asset.slice(0, spec.asset.lastIndexOf("/") + 1);
    return { spec, asset: await loader.parseAsync(await response.arrayBuffer(), path) };
  }));
  const actors = assets.map(({ spec, asset }) => createHeroActor(spec, asset, false, levelGI));
  scene.add(...actors.map(actor => actor.root));
  return actors;
}
