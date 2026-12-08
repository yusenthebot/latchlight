import { MathUtils, Quaternion, Raycaster, Vector3 } from "three/webgpu";
import { houseActorGround } from "./solo-actor-ground.js";
import { moveHouse, STAIRS } from "./solo-layout.js";

const { clamp, smoothstep } = MathUtils;
const along = new Vector3(), offset = new Vector3(), center = new Vector3();

export function traceHeroCapsule(ray, capsule, limit) {
  const { a, b, radius } = capsule;
  along.subVectors(b, a);
  offset.subVectors(ray.origin, a);
  const length2 = along.lengthSq();
  const parallel = along.dot(ray.direction), start = along.dot(offset);
  const radial = ray.direction.dot(offset);
  const A = length2 - parallel * parallel;
  const B = length2 * radial - start * parallel;
  const C = length2 * (offset.lengthSq() - radius * radius) - start * start;
  const discriminant = B * B - A * C;
  let nearest = Infinity, farthest = -Infinity;
  function include(t) {
    if (t < 0) return;
    nearest = Math.min(nearest, t);
    farthest = Math.max(farthest, t);
  }
  const initialAxial = length2 > 1e-8 ? clamp(start / length2, 0, 1) : 0;
  if (offset.distanceToSquared(center.copy(along).multiplyScalar(initialAxial)) <= radius * radius) nearest = 0;
  if (length2 > 1e-8 && A > 1e-8 && discriminant >= -1e-12) {
    const halfChord = Math.sqrt(Math.max(0, discriminant));
    for (const t of [(-B - halfChord) / A, (-B + halfChord) / A]) {
      const axial = start + t * parallel;
      if (axial >= 0 && axial <= length2) include(t);
    }
  }
  for (const end of [a, b]) {
    offset.subVectors(ray.origin, end);
    const projection = offset.dot(ray.direction);
    const square = projection ** 2 - offset.lengthSq() + radius ** 2;
    if (square >= -1e-12) {
      const halfChord = Math.sqrt(Math.max(0, square));
      for (const t of [-projection - halfChord, -projection + halfChord]) {
        const axial = start + t * parallel;
        if (length2 <= 1e-8 || (end === a ? axial <= 0 : axial >= length2)) include(t);
      }
    }
  }
  if (!Number.isFinite(nearest) || nearest > limit) return null;
  const point = ray.at(nearest, new Vector3());
  const axial = length2 ? clamp(offset.subVectors(point, a).dot(along) / length2, 0, 1) : 0;
  const normal = point.clone().sub(center.copy(a).addScaledVector(along, axial)).normalize();
  const exitPoint = farthest - nearest > .004 ? ray.at(farthest, new Vector3()) : null;
  return { capsule, point, normal, exitPoint, distance: nearest, directness: clamp(-normal.dot(ray.direction), 0, 1) };
}

export function newHeroTrauma() {
  return { head: 0, torso: 0, arm: 0, leg: 0 };
}

export function recordHeroTrauma(trauma, hit, rifle) {
  const { region, part } = hit.capsule;
  const directness = hit.directness;
  const damage = part === "head" ? (directness >= .53 ? 1 : .55) :
    part === "torso" ? (rifle ? .25 + .05 * directness : .19 + .035 * directness) : .36;
  trauma[part] += damage;
  const dead = trauma.head >= 1 || trauma.torso >= 1;
  return {
    region, part, dead, stage: Math.min(3, Math.ceil(trauma[part] * 3)), ruptured: trauma[part] > .55,
    clip: dead ? "collapse_death" : part === "head" ? "hit_head" : part === "torso" ? "hit_chest" : "stumble_reel",
  };
}

export function moveHero(actor, dx, dz, world, units = []) {
  return moveHouse(actor.root.position, dx, dz, {
    doorOpen: Boolean(world.doorPassable), doorAngle: world.doorAngle, units,
  });
}

export function createHeroFallSupport(root, body, volumes, refreshVolumes) {
  const cast = new Raycaster();
  const contacts = [];
  const sample = new Vector3(), desired = new Vector3(), worldPoint = new Vector3();
  const displacement = new Vector3();
  const rest = new Quaternion(), tilt = new Quaternion(), axis = new Vector3();
  const up = new Vector3(0, 1, 0);
  const corrected = new Map();
  const depths = new Map();
  for (const { endBone } of volumes) {
    let depth = 0;
    for (let node = endBone; node !== root && node; node = node.parent) depth++;
    depths.set(endBone, depth);
  }
  const ordered = [...volumes].sort((a, b) => depths.get(a.endBone) - depths.get(b.endBone));
  let lift = 0;
  let tilted = false;

  function restore() {
    body.position.y -= lift;
    lift = 0;
    if (tilted) body.quaternion.copy(rest);
    tilted = false;
    for (const [bone, prior] of corrected) bone.position.copy(prior);
    corrected.clear();
  }

  function solve(world, blend) {
    const p = root.position;
    let support = -Infinity;
    const floor = houseActorGround.surfaceAt;
    const onStairs = p.x >= STAIRS.minX && p.x <= STAIRS.maxX && p.z >= STAIRS.far && p.z <= STAIRS.near;
    if (onStairs) {
      // Fit the body to the incline before resolving individual tread contacts.
      // A flat pose lifted by its highest foot would otherwise hang across the flight.
      rest.copy(body.quaternion);
      axis.set(1, 0, 0).applyAxisAngle(up, -root.rotation.y);
      const slope = Math.atan2(STAIRS.rise, STAIRS.near - STAIRS.far);
      body.quaternion.premultiply(tilt.setFromAxisAngle(axis, slope * blend));
      tilted = true;
      refreshVolumes();
    }
    for (const volume of volumes) {
      for (const point of [volume.a, volume.b]) {
        const x = onStairs ? clamp(point.x, STAIRS.minX + .02, STAIRS.maxX - .02) : point.x;
        support = Math.max(support, floor(x, point.z, p.y) - point.y + volume.radius);
      }
    }
    if (!Number.isFinite(support)) return;
    // Use the clip's vertical fall until contact. Settle small authored clearance at rest.
    lift = clamp(Math.max(support, -.23 * blend), -.23, .38) * blend;
    body.position.y += lift;
    refreshVolumes();
    if (blend < .45) return;
    for (const volume of ordered) {
      const bone = volume.endBone;
      if (!bone || corrected.has(bone)) continue;
      sample.copy(volume.b);
      desired.copy(sample);
      if (onStairs) desired.x = clamp(desired.x, STAIRS.minX + volume.radius, STAIRS.maxX - volume.radius);
      desired.y = Math.max(desired.y, floor(desired.x, desired.z, p.y) + volume.radius);
      const sweepY = onStairs ? Math.max(desired.y, floor(p.x, p.z, p.y) + volume.radius + .02) : desired.y;
      worldPoint.set(p.x, sweepY, p.z);
      displacement.set(desired.x - p.x, 0, desired.z - p.z);
      const distance = displacement.length();
      if (distance > .025 && world.solidSurfaces) {
        cast.set(worldPoint, displacement.multiplyScalar(1 / distance));
        cast.near = .015;
        cast.far = distance + volume.radius;
        contacts.length = 0;
        cast.intersectObjects(world.solidSurfaces(cast), false, contacts);
        if (contacts[0]) {
          cast.ray.at(Math.max(0, contacts[0].distance - volume.radius), worldPoint);
          desired.x = worldPoint.x;
          desired.z = worldPoint.z;
        }
      }
      desired.y = Math.max(desired.y, floor(desired.x, desired.z, p.y) + volume.radius);
      displacement.subVectors(desired, sample);
      if (displacement.lengthSq() < .000025) continue;
      // Resolve the end of the capsule in its animated parent space without changing the mesh.
      corrected.set(bone, bone.position.clone());
      bone.getWorldPosition(worldPoint).addScaledVector(displacement, blend);
      bone.position.copy(bone.parent.worldToLocal(worldPoint));
      refreshVolumes();
    }
  }

  function cushion(meshes, blend) {
    if (blend <= .61) return;
    const p = root.position;
    const onStairs = p.x >= STAIRS.minX && p.x <= STAIRS.maxX && p.z >= STAIRS.far && p.z <= STAIRS.near;
    let clearance = Infinity;
    for (const mesh of meshes) {
      const count = mesh.geometry.attributes.position.count;
      const stride = Math.max(1, Math.ceil(count / 128));
      for (let i = 0; i < count; i += stride) {
        mesh.getVertexPosition(i, sample).applyMatrix4(mesh.matrixWorld);
        const x = onStairs ? clamp(sample.x, STAIRS.minX + .02, STAIRS.maxX - .02) : sample.x;
        const floor = houseActorGround.surfaceAt(x, sample.z, p.y);
        clearance = Math.min(clearance, sample.y - floor);
      }
    }
    const offset = clamp(.008 - clearance, -.23, .15) * smoothstep(blend, .61, 1);
    lift += offset;
    body.position.y += offset;
    refreshVolumes();
  }

  function settle(world, meshes) {
    const p = root.position;
    const onStairs = p.x >= STAIRS.minX && p.x <= STAIRS.maxX && p.z >= STAIRS.far && p.z <= STAIRS.near;
    const meshPoints = [];
    for (const mesh of meshes) {
      if (mesh.geometry.attributes.position.count < 240) continue;
      for (let i = 0; i < mesh.geometry.attributes.position.count; i += 3) {
        mesh.getVertexPosition(i, sample).applyMatrix4(mesh.matrixWorld);
        meshPoints.push(sample.x, sample.y, sample.z);
      }
    }
    if (!meshPoints.length) return;

    // Keep the settled skin back from a wall even where its collision volumes
    // stop at the joint and the hair, boots or fingers extend farther.
    const correction = displacement.set(0, 0, 0);
    if (onStairs) {
      let left = Infinity, right = -Infinity;
      for (let i = 0; i < meshPoints.length; i += 3) {
        left = Math.min(left, meshPoints[i]);
        right = Math.max(right, meshPoints[i]);
      }
      correction.x = clamp(0, STAIRS.minX + .018 - left, STAIRS.maxX - .018 - right);
    } else if (world.solidSurfaces) {
      for (const coordinate of ["x", "z"]) {
        const component = coordinate === "x" ? 0 : 2;
        for (const sign of [-1, 1]) {
          let reach = 0;
          for (let i = component; i < meshPoints.length; i += 3)
            reach = Math.max(reach, sign * (meshPoints[i] - p[coordinate]));
          axis.set(0, 0, 0)[coordinate] = sign;
          cast.set(worldPoint.copy(p).addScaledVector(up, .21), axis);
          cast.near = .012;
          cast.far = reach + .012;
          contacts.length = 0;
          cast.intersectObjects(world.solidSurfaces(cast), false, contacts);
          const hit = contacts[0];
          if (hit?.face && Math.abs(desired.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).dot(axis)) > .92)
            correction[coordinate] -= sign * Math.min(.22, reach + .012 - hit.distance);
        }
      }
    }
    p.add(correction);
    let clearance = Infinity;
    for (let i = 0; i < meshPoints.length; i += 3) {
      const floor = houseActorGround.surfaceAt(meshPoints[i] + correction.x, meshPoints[i + 2] + correction.z, p.y);
      clearance = Math.min(clearance, meshPoints[i + 1] - floor);
    }
    const supportOffset = clamp(.006 - clearance, -.09, .09);
    lift += supportOffset;
    body.position.y += supportOffset;
    refreshVolumes();
  }

  return { restore, solve, cushion, settle };
}
