// Load the same GLB clips and skin geometry as the game. A headless LAN host
// needs the vertex data and skeletons but does not need an image decoder.
import { readFileSync } from "node:fs";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const assets = new URL("../assets/", import.meta.url);
export function geometryGLTF(path) {
  const uri = new URL(path, assets),
    source = readFileSync(uri);
  let info, bin;
  if (path.endsWith(".glb")) {
    const jsonBytes = source.readUInt32LE(12);
    info = JSON.parse(source.toString("utf8", 20, 20 + jsonBytes));
    bin = source.subarray(28 + jsonBytes);
  } else {
    info = JSON.parse(source);
    if (info.buffers.length !== 1)
      throw Error("Expected one geometry buffer in " + path);
    bin = readFileSync(new URL(info.buffers[0].uri, uri));
    delete info.buffers[0].uri;
  }
  for (const key of ["materials", "textures", "images", "samplers"])
    delete info[key];
  for (const key of ["extensionsUsed", "extensionsRequired"])
    if (info[key])
      info[key] = info[key].filter((e) => e !== "EXT_texture_webp");
  for (const mesh of info.meshes ?? [])
    for (const prim of mesh.primitives) delete prim.material;
  const json = Buffer.from(JSON.stringify(info)),
    padded = (json.length + 3) & ~3,
    geometry = (bin.length + 3) & ~3;
  const packed = Buffer.alloc(28 + padded + geometry);
  packed.write("glTF");
  packed.writeUInt32LE(2, 4);
  packed.writeUInt32LE(packed.length, 8);
  packed.writeUInt32LE(padded, 12);
  packed.write("JSON", 16);
  packed.fill(0x20, 20, 20 + padded);
  json.copy(packed, 20);
  packed.writeUInt32LE(geometry, 20 + padded);
  packed.write("BIN\0", 24 + padded);
  bin.copy(packed, 28 + padded);
  return new GLTFLoader().parseAsync(
    packed.buffer.slice(
      packed.byteOffset,
      packed.byteOffset + packed.byteLength,
    ),
    "",
  );
}
const [hat, mask] = await Promise.all(
  ["fishermans_hat", "old_gas_mask"].map((n) =>
    geometryGLTF("props/" + n + "/" + n + ".gltf"),
  ),
);
const helmet = (await geometryGLTF("infected-helmet/service.glb")).scene;
const wardrobe = (await geometryGLTF("infected-shift/workwear.glb")).scene;
wardrobe.add((await geometryGLTF("infected-shift/mill-trousers.glb")).scene);
const yardWardrobe = (await geometryGLTF("infected-yard/shunter.glb")).scene;
export const respirator = mask.scene;
async function loadRig(folder, index) {
  const data = await geometryGLTF("infected/" + folder + "/model.glb");
  return {
    model: data.scene,
    index,
    goggles: index === 1 ? (await geometryGLTF("infected-grinder/goggles.glb")).scene : null,
    outfit: hat.scene,
    helmet,
    wardrobe,
    yardWardrobe,
    clips: data.animations,
  };
}
export const infectionRigs = await Promise.all(
  ["peter_d", "pxltiger"].map(loadRig),
);
