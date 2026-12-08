import { MathUtils, Vector3 } from "three/webgpu";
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
  function surfaceNormal(at) {
    const axial = length2 ? clamp(offset.subVectors(at, a).dot(along) / length2, 0, 1) : 0;
    return at.clone().sub(center.copy(a).addScaledVector(along, axial)).normalize();
  }
  const normal = surfaceNormal(point);
  const thickness = capsule.part === "head" ? .08 : capsule.part === "torso" ? .14 : .035;
  const exitPoint = farthest - nearest >= thickness ? ray.at(farthest, new Vector3()) : null;
  return { capsule, point, normal, exitPoint, exitNormal: exitPoint && surfaceNormal(exitPoint),
    distance: nearest, directness: clamp(-normal.dot(ray.direction), 0, 1) };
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
