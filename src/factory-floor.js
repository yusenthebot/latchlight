import * as T from "three/webgpu";

export function factoryFloor(base, albedo, atlas) {
  // The mask's first row corresponds to the north edge (world z = -21).
  atlas.flipY = false;
  const { texture, positionWorld, vec2, mix } = T.TSL;
  const st = positionWorld.xz.sub(vec2(6, -21)).div(vec2(30, 28));
  const layersNode = texture(atlas, st);
  const rough = texture(base.roughnessMap, positionWorld.xz.div(3.4)).r;
  const wet = layersNode.g.mul(rough.mul(-1).add(1.25)).smoothstep(0.08, 0.68);
  const material = new T.MeshStandardNodeMaterial();
  material.map = albedo;
  material.normalMap = base.normalMap;
  material.normalScale.set(0.98, 0.98);
  material.vertexColors = true;
  const diffuse = texture(albedo).rgb;
  material.colorNode = diffuse
    .mul(layersNode.r.mul(0.74).add(0.26))
    .mul(wet.mul(-0.51).add(1))
    .mul(layersNode.b.mul(-0.48).add(1));
  material.roughnessNode = mix(
    rough.mul(0.46).add(0.43),
    0.24,
    wet.max(layersNode.b.mul(0.6)),
  );
  return { material, wet };
}
