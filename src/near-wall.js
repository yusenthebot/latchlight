import { Box3, BufferGeometry, Mesh, Raycaster, Sphere, Vector3 } from "three/webgpu";

export function leanClearance() {
  const cast = new Raycaster();
  const contacts = [];
  return (position, yaw, offset, world) => {
    if (!offset) return 0;
    const sin = Math.sin(yaw), cos = Math.cos(yaw), side = Math.sign(offset);
    const padding = .085;
    cast.near = 0;
    cast.far = Math.abs(offset) + padding;
    cast.ray.direction.set(side * cos, 0, -side * sin);
    // The leading edge of the near plane must clear a jamb as well as the camera.
    for (let i = 0; i < 3; i++) {
      const ahead = i === 0 ? 0 : .10;
      cast.ray.origin.set(position.x - sin * ahead, position.y + (i - 1) * .06, position.z - cos * ahead);
      contacts.length = 0;
      cast.intersectObjects(world.nearbyWalls?.(cast) ?? world.colliders, false, contacts);
      if (contacts.length) cast.far = Math.min(cast.far, contacts[0].distance);
    }
    return side * Math.max(0, cast.far - padding);
  };
}

// Sample the actual animated barrel envelope before retention translation.
export function weaponClearance() {
  const cast = new Raycaster(), contacts = [];
  const right = new Vector3(), up = new Vector3();
  const offsets = [[0,0],[.038,0],[-.038,0],[0,.032],[0,-.032]];
  let compression = 0, blocked = false;
  function advance(dt, breech, muzzle, colliders, nearby) {
    cast.ray.direction.subVectors(muzzle,breech);
    const length = cast.ray.direction.length();
    if (length < .001) return compression;
    const direction = cast.ray.direction.multiplyScalar(1/length);
    right.set(-direction.z,0,direction.x).normalize();
    up.crossVectors(right,direction);
    const margin = blocked ? .075 : .025;
    let penetration = 0;
    for (const [x,y] of offsets) {
      cast.ray.origin.copy(breech).addScaledVector(right,x).addScaledVector(up,y);
      cast.near = 0;
      cast.far = length + margin;
      contacts.length = 0;
      cast.intersectObjects(nearby?.(cast) ?? colliders, false, contacts);
      if (contacts.length) penetration = Math.max(penetration, length + margin - contacts[0].distance);
    }
    blocked = penetration > 0;
    const target = Math.min(1, penetration/.36);
    compression += (target-compression)*(-Math.expm1(-dt*(target>compression ? 24 : 9)));
    return compression;
  }
  return { advance, reset() { compression=0; blocked=false; } };
}

// If a barrel crosses cover, use its axial entry point. A surface just
// ahead of the muzzle also belongs here, before the projectile near plane.
export function muzzleContactQuery() {
  const cast = new Raycaster(), contacts = [];
  return (muzzle, bore, barrelLength, surfaces) => {
    cast.ray.origin.copy(muzzle).addScaledVector(bore,-barrelLength);
    cast.ray.direction.copy(bore);
    cast.near = 0;
    cast.far = barrelLength + .019;
    contacts.length = 0;
    cast.intersectObjects(surfaces(cast),false,contacts);
    return contacts[0] ?? null;
  };
}

// The solo world supplies the hinge publicly when available. On the original
// map the collidable leaf is the steel box attached to the jamb hinge group.
export function fireDoorCrack(world, door) {
  if (world.setDoorAjar) return angle => world.setDoorAjar(angle);
  const tolerance = .08;
  const leaf = world.colliders?.find(mesh => {
    const size = mesh.geometry?.parameters, hinge = mesh.parent;
    return mesh.userData.surface === "metal" && hinge?.isGroup && size &&
      Math.abs(size.width-door.w) < tolerance && Math.abs(size.height-door.h) < tolerance &&
      Math.abs(hinge.position.x-door.x-door.w/2) < tolerance && Math.abs(hinge.position.z-door.z) < tolerance;
  });
  if (!leaf) return null;
  return angle => {
    leaf.parent.rotation.y = angle;
    leaf.parent.updateWorldMatrix(true,true);
  };
}

// The viewmodel probes less than a metre. Keep the rendered architecture merged,
// but limit triangle tests to the original pieces crossed by that short segment.
export function nearWallIndex() {
  const entries = [], candidates = [];
  const segment = new Box3(), end = new Vector3();
  function add(mesh) {
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    mesh.updateWorldMatrix(true, false);
    const bounds = geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
    entries.push({ mesh, bounds });
  }
  function addArchitecture(merged, pieces) {
    let start = 0;
    for (const piece of pieces) {
      const count = piece.index?.count ?? piece.attributes.position.count;
      const slice = new BufferGeometry();
      slice.setAttribute("position", merged.geometry.attributes.position);
      slice.setIndex(merged.geometry.index);
      slice.setDrawRange(start, count);
      piece.computeBoundingBox();
      slice.boundingBox = piece.boundingBox.clone();
      slice.boundingSphere = slice.boundingBox.getBoundingSphere(new Sphere());
      // Architecture vertices are already in world space. These views share the
      // merged buffers and are never attached to the scene or sent to the GPU.
      const part=new Mesh(slice,merged.material);
      part.userData.surface=merged.userData.surface;
      add(part);
      start += count;
    }
  }
  function nearby(cast) {
    cast.ray.at(cast.far, end);
    segment.makeEmpty().expandByPoint(cast.ray.origin).expandByPoint(end).expandByScalar(1e-6);
    candidates.length = 0;
    for (const { mesh, bounds } of entries)
      if (segment.intersectsBox(bounds) && (cast.far<1.5 || cast.ray.intersectsBox(bounds))) candidates.push(mesh);
    return candidates;
  }
  return { add, addArchitecture, nearby };
}
