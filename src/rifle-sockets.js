import { Box3, Vector3 } from "three/webgpu";

// The rig has already been placed in the authored FPS camera's view space.
// The muzzle rim is the foremost cluster (-Z). Save it on the receiver bone
// so the flash, smoke and casing follow the same animated grip.
export function rifleSockets(receiver, bolt, positions, bounds) {
  const rim = new Box3(), point = new Vector3();
  const cut = bounds.min.z + (bounds.max.z-bounds.min.z)*.003;
  for (let i=0; i<positions.count; i++) {
    point.fromBufferAttribute(positions,i);
    if (point.z<=cut) rim.expandByPoint(point);
  }
  const tip = rim.getCenter(new Vector3());
  const rear = receiver.getWorldPosition(new Vector3());
  const port = bolt.getWorldPosition(new Vector3());
  port.x += (bounds.max.x-bounds.min.x)*.18;
  receiver.worldToLocal(tip);
  receiver.worldToLocal(rear);
  receiver.worldToLocal(port);
  const forward = tip.clone().sub(rear).normalize();
  return (muzzle,ejection,direction) => {
    receiver.updateWorldMatrix(true,false);
    muzzle.copy(tip).applyMatrix4(receiver.matrixWorld);
    ejection.copy(port).applyMatrix4(receiver.matrixWorld);
    direction.copy(forward).transformDirection(receiver.matrixWorld);
  };
}
