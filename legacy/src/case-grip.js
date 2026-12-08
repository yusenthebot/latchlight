import {Quaternion,Vector3} from "three/webgpu";

// A fixed-length two-link arm. Following the clip's elbow plane preserves
// the fatigue sleeve's bend when the receiver takes the other end of the bar.
export function caseGripIK(upper,forearm,palm) {
  const shoulder=new Vector3(),elbow=new Vector3(),hand=new Vector3(),axis=new Vector3();
  const bend=new Vector3(),wanted=new Vector3(),v1=new Vector3(),v2=new Vector3();
  const local=new Quaternion(),correction=new Quaternion();
  function turnJoint(joint,from,to) {
    joint.parent.getWorldQuaternion(local).invert();
    correction.setFromUnitVectors(v1.copy(from).normalize().applyQuaternion(local),
      v2.copy(to).normalize().applyQuaternion(local));
    joint.quaternion.premultiply(correction);
    joint.updateWorldMatrix(false,true);
  }
  return target=>{
    upper.getWorldPosition(shoulder);
    forearm.getWorldPosition(elbow);
    palm.getWorldPosition(hand);
    axis.subVectors(target,shoulder);
    const distance=axis.length();
    if (distance<.0001) return;
    axis.divideScalar(distance);
    const upperLength=shoulder.distanceTo(elbow),lowerLength=elbow.distanceTo(hand);
    const span=Math.max(Math.abs(upperLength-lowerLength)+1e-5,Math.min(upperLength+lowerLength-1e-5,distance));
    const along=(upperLength**2+span**2-lowerLength**2)/(2*span);
    bend.subVectors(elbow,shoulder);
    bend.addScaledVector(axis,-bend.dot(axis));
    if(bend.lengthSq()<1e-9) bend.set(0,-1,0).addScaledVector(axis,axis.y);
    wanted.copy(axis).multiplyScalar(along).addScaledVector(bend.normalize(),
      Math.sqrt(Math.max(0,upperLength**2-along**2)));
    turnJoint(upper,elbow.sub(shoulder),wanted);
    forearm.getWorldPosition(elbow);
    palm.getWorldPosition(hand);
    wanted.copy(shoulder).addScaledVector(axis,span).sub(elbow);
    turnJoint(forearm,hand.sub(elbow),wanted);
  };
}
