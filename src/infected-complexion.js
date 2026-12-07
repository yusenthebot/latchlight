import { TextureLoader } from "three/webgpu";

const loader = new TextureLoader();
const skinFinish = new WeakMap();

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
