import { MathUtils, Raycaster, Vector3 } from "three/webgpu";
import { houseActorGround } from "./solo-actor-ground.js";
import { moveHouse } from "./solo-layout.js";

const { clamp } = MathUtils;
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
  let nearest = Infinity;
  const initialAxial = length2 > 1e-8 ? clamp(start / length2, 0, 1) : 0;
  if (offset.distanceToSquared(center.copy(along).multiplyScalar(initialAxial)) <= radius * radius) nearest = 0;
  if (length2 > 1e-8 && A > 1e-8 && discriminant >= 0) {
    const t = (-B - Math.sqrt(discriminant)) / A;
    const axial = start + t * parallel;
    if (t >= 0 && axial >= 0 && axial <= length2) nearest = Math.min(nearest, t);
  }
  for (const end of [a, b]) {
    offset.subVectors(ray.origin, end);
    const projection = offset.dot(ray.direction);
    const square = projection ** 2 - offset.lengthSq() + radius ** 2;
    if (square >= 0) {
      const t = -projection - Math.sqrt(square);
      if (t >= 0) nearest = Math.min(nearest, t);
    }
  }
  if (!Number.isFinite(nearest) || nearest > limit) return null;
  const point = ray.at(nearest, new Vector3());
  const axial = length2 ? clamp(offset.subVectors(point, a).dot(along) / length2, 0, 1) : 0;
  const normal = point.clone().sub(center.copy(a).addScaledVector(along, axial)).normalize();
  return { capsule, point, normal, distance: nearest, directness: clamp(-normal.dot(ray.direction), 0, 1) };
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

export function createHeroFallSupport(root, body, refreshVolumes) {
  const cast = new Raycaster();
  const contacts = [];
  const sample = new Vector3(), desired = new Vector3(), worldPoint = new Vector3();
  const displacement = new Vector3();
  const corrected = new Map();
  let lift = 0;

  function restore() {
    body.position.y -= lift;
    lift = 0;
    for (const [bone, prior] of corrected) bone.position.copy(prior);
    corrected.clear();
  }

  function solve(volumes, world, blend) {
    const p = root.position;
    let support = -Infinity;
    const floor = houseActorGround.surfaceAt;
    for (const volume of volumes) {
      for (const point of [volume.a, volume.b]) {
        support = Math.max(support, floor(point.x, point.z, p.y) - point.y + volume.radius);
      }
    }
    if (!Number.isFinite(support)) return;
    // Use the clip's vertical fall until contact. Settle small authored clearance at rest.
    lift = clamp(Math.max(support, -.23 * blend), -.23, .38) * blend;
    body.position.y += lift;
    refreshVolumes();
    if (blend < .45) return;
    for (const volume of volumes) {
      const bone = volume.endBone;
      if (!bone || corrected.has(bone)) continue;
      sample.copy(volume.b);
      desired.copy(sample);
      desired.y = Math.max(desired.y, floor(desired.x, desired.z, p.y) + volume.radius);
      worldPoint.set(p.x, desired.y, p.z);
      displacement.subVectors(desired, worldPoint);
      const distance = displacement.length();
      if (distance > .025 && world.solidSurfaces) {
        cast.set(worldPoint, displacement.multiplyScalar(1 / distance));
        cast.near = .015;
        cast.far = distance + volume.radius;
        contacts.length = 0;
        cast.intersectObjects(world.solidSurfaces(cast), false, contacts);
        if (contacts[0]) desired.copy(cast.ray.at(Math.max(0, contacts[0].distance - volume.radius), worldPoint));
      }
      displacement.subVectors(desired, sample);
      if (displacement.lengthSq() < .000025) continue;
      // Resolve the end of the capsule in its animated parent space without changing the mesh.
      corrected.set(bone, bone.position.clone());
      bone.getWorldPosition(worldPoint).addScaledVector(displacement, blend);
      bone.position.copy(bone.parent.worldToLocal(worldPoint));
      refreshVolumes();
    }
  }
  return { restore, solve };
}
