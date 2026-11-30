import {Matrix4,Quaternion,Vector3} from "three/webgpu";

// Pose only the wearer's isolated sleeve. The far end follows the patient's
// shoulder, the near end comes from below the chest-mounted camera.
export function rescueSleeveFit(upper, hand) {
  const shoulder=new Vector3(),wrist=new Vector3(),anchor=new Vector3(),grip=new Vector3();
  const before=new Vector3(),after=new Vector3(),turn=new Quaternion();
  const transform=new Matrix4(),stretch=new Matrix4(),translate=new Matrix4(),inverse=new Matrix4();
  const handWorld=new Matrix4();
  let fitted=false;
  function restore() {
    if (!fitted) return;
    upper.matrixAutoUpdate=hand.matrixAutoUpdate=true;
    upper.updateMatrix();hand.updateMatrix();
    fitted=false;
  }
  function fit(camera, contact) {
    restore();
    upper.getWorldPosition(shoulder);
    hand.getWorldPosition(wrist);
    handWorld.copy(hand.matrixWorld);
    grip.copy(contact);
    camera.worldToLocal(anchor.copy(grip));
    const depth=-anchor.z;
    if (depth<.16) return;
    const tangent=Math.tan(camera.fov*Math.PI/360)/camera.zoom;
    // Keep depth under the whole tube, including when the wearer looks down.
    // Pushing a sleeve behind the near plane would expand its cross section
    // to fill the lens. Only the hem exits frame.
    const nearDepth=Math.max(.28,depth*.76);
    anchor.set(Math.min(anchor.x-.18,-.47*nearDepth),-nearDepth*tangent-.14,-nearDepth);
    camera.localToWorld(anchor);
    before.subVectors(shoulder,wrist);
    after.subVectors(anchor,grip);
    const ratio=after.length()/Math.max(1e-5,before.length());
    before.normalize();after.normalize();
    turn.setFromUnitVectors(before,after);
    const {x,y,z}=before,k=ratio-1;
    stretch.set(1+k*x*x,k*x*y,k*x*z,0,k*y*x,1+k*y*y,k*y*z,0,k*z*x,k*z*y,1+k*z*z,0,0,0,0,1);
    transform.makeRotationFromQuaternion(turn).multiply(stretch)
      .multiply(translate.makeTranslation(-wrist.x,-wrist.y,-wrist.z))
      .premultiply(translate.makeTranslation(grip.x,grip.y,grip.z)).multiply(upper.matrixWorld);
    upper.matrixAutoUpdate=hand.matrixAutoUpdate=false;
    upper.matrix.multiplyMatrices(inverse.copy(upper.parent.matrixWorld).invert(),transform);
    upper.updateMatrixWorld(true);
    // Keep the authored glove rotation and size at the contact; the rescue
    // lift in the patient's animated shoulder supplies its actual travel.
    handWorld.setPosition(grip);
    hand.matrix.multiplyMatrices(inverse.copy(hand.parent.matrixWorld).invert(),handWorld);
    hand.updateMatrixWorld(true);
    fitted=true;
  }
  return {fit,restore};
}
