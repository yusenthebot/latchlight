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

export function weaponClearance() {
  const cast = new Raycaster();
  const contacts = [], right = new Vector3(), relative = new Vector3();
  let time = 0, compression = 0, target = 0;
  function advance(dt, position, direction, colliders, nearby, units, rifle = true) {
    time -= dt;
    if (time <= 0) {
      time = .034;
      const reach = rifle ? .97 : .72;
      cast.near = .015;
      cast.far = reach;
      cast.ray.direction.copy(direction);
      right.set(-direction.z, 0, direction.x).normalize();
      // Sweep the receiver's lateral envelope. A jamb can catch a shoulder
      // or handguard before it crosses the aiming line.
      for (const side of [.10, -.075, .26]) {
        cast.ray.origin.copy(position).addScaledVector(right, side);
        cast.ray.origin.y -= side < 0 ? .13 : .24;
        contacts.length = 0;
        cast.intersectObjects(nearby?.(cast) ?? colliders, false, contacts);
        if (contacts.length) cast.far = contacts[0].distance;
      }
      if (cast.far > .76 && right.lengthSq() > .5) {
        // A waist-high cart still crowds the elbows while the muzzle can
        // see over it. Look along the floor plane so a downward aim does
        // not count the floor itself as an obstruction.
        const upperContact = cast.far;
        cast.far = .76;
        cast.ray.direction.set(right.z, 0, -right.x);
        cast.ray.origin.copy(position).addScaledVector(right, .12);
        cast.ray.origin.y -= .74;
        contacts.length = 0;
        cast.intersectObjects(nearby?.(cast) ?? colliders, false, contacts);
        cast.far = contacts[0]?.distance ?? upperContact;
      }
      let load = Math.max(0, Math.min(1, (reach-cast.far)/(reach-.23)));
      for (const unit of units ?? []) {
        if (!unit.hp || unit.sleeping) continue;
        const p = unit.root.position;
        if (Math.abs(position.y-1.4-p.y) > .7) continue;
        relative.set(p.x-position.x, 0, p.z-position.z);
        if (relative.dot(direction) < .04 || Math.abs(relative.dot(right)) > .38) continue;
        load = Math.max(load, Math.max(0, Math.min(1, (.82-relative.length())/.31)));
      }
      target = load*load*(3-2*load);
    }
    compression += (target-compression)*(-Math.expm1(-dt*(target>compression ? 24 : 8)));
    return compression;
  }
  return { advance, reset() { time=compression=target=0; } };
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
