import { Matrix3, Matrix4, Vector3 } from "three/webgpu";
import { applyActorBloodSoak } from "./solo-blood-v2.js";

// Legacy contact adapter. Materials own the effect; there is no overlay mesh.
export function createBodyStains() {
  const point = new Vector3(), normal = new Vector3();
  const inverse = new Matrix4(), normalMatrix = new Matrix3();
  return {
    add(hit) {
      if (!hit?.object?.isSkinnedMesh || !hit.face) return false;
      inverse.copy(hit.object.matrixWorld).invert();
      point.copy(hit.point).applyMatrix4(inverse);
      normal.copy(hit.face.normal);
      if (hit.normal) normal.copy(hit.normal).applyNormalMatrix(normalMatrix.getNormalMatrix(inverse));
      return applyActorBloodSoak(hit.object,point,normal);
    },
    update() {},
    reset() {},
  };
}
