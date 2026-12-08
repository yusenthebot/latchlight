import { Box3, Vector3 } from "three/webgpu";

export const sightZero = 6;
export function zeroedBore(muzzle, rearSight, frontSight) {
  return frontSight.clone().sub(rearSight).normalize().multiplyScalar(sightZero)
    .add(frontSight).sub(muzzle).normalize();
}

// Local landmarks are calibrated in the authored idle camera frame, then
// bound to the receiver (the slide/bolt may cycle without moving the port).
export function weaponSockets(receiver, muzzle, bore, rearSight, frontSight, ejectionPort, root) {
  if (!root) {
    root = receiver;
    while (root.parent) root = root.parent;
  }
  const inverse = receiver.matrixWorld.clone().invert();
  const points = [muzzle, ejectionPort, rearSight, frontSight].map(point => point.clone().applyMatrix4(inverse));
  const localBore = bore.clone().transformDirection(inverse);
  return (tip, port, direction, rear, front) => {
    root.updateMatrixWorld(true);
    tip.copy(points[0]).applyMatrix4(receiver.matrixWorld);
    port.copy(points[1]).applyMatrix4(receiver.matrixWorld);
    direction.copy(localBore).transformDirection(receiver.matrixWorld);
    rear?.copy(points[2]).applyMatrix4(receiver.matrixWorld);
    front?.copy(points[3]).applyMatrix4(receiver.matrixWorld);
  };
}

export function rifleSockets(receiver, bolt, positions, bounds, root) {
  const rim = new Box3(), point = new Vector3();
  const cut = bounds.min.z + (bounds.max.z-bounds.min.z)*.003;
  for (let i=0; i<positions.count; i++) {
    point.fromBufferAttribute(positions,i);
    if (point.z<=cut) rim.expandByPoint(point);
  }
  const muzzle = rim.getCenter(new Vector3());
  const port = bolt.getWorldPosition(new Vector3());
  port.x += .028;
  port.y += .008;
  const rear = muzzle.clone().add(new Vector3(.018,.067,.665));
  const front = muzzle.clone().add(new Vector3(0,.066,.130));
  const bore = zeroedBore(muzzle,rear,front);
  return weaponSockets(receiver, muzzle, bore, rear, front, port, root);
}
