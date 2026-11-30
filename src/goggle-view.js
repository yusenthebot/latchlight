import { Raycaster, Sphere, Vector3 } from "three/webgpu";
import { goggleMaterial } from "./goggle-contact.js";

const emptyFilter = new WeakMap();

function brokenGeometry(mesh, whole) {
  let replacement = emptyFilter.get(whole);
  if (replacement) return replacement;
  const index = whole.index, kept = [];
  for (let i = 0; i < index.count; i += 3) {
    if (goggleMaterial(mesh, i / 3) !== "glass")
      kept.push(index.getX(i), index.getX(i + 1), index.getX(i + 2));
  }
  replacement = whole.clone();
  replacement.setIndex(kept);
  emptyFilter.set(whole, replacement);
  return replacement;
}

export function goggleView(root, liveSkin) {
  const pair = root.getObjectByName("Grinder goggles");
  const mesh = pair?.getObjectByProperty("isMesh", true);
  if (!mesh) return null;
  const whole = mesh.geometry;
  const skull = root.getObjectByName("Z_Head"), skinMeshes = liveSkin ?? [];
  if (!liveSkin) root.traverse(o => { if (o.isSkinnedMesh) skinMeshes.push(o); });
  const raycast = new Raycaster(), hits = [];
  const point = new Vector3(), normal = new Vector3();
  const sphere = new Sphere(), nearest = new Vector3();
  if (!whole.boundingSphere) whole.computeBoundingSphere();
  function crossesSegment(target) {
    if (!target.visible) return false;
    // Animated meshes already carry a conservative pose bound from
    // trackSkinBounds. A ray whose next metre is empty never needs their skin.
    const local = target.isSkinnedMesh ? target.boundingSphere : target.geometry.boundingSphere;
    if (!local) return true;
    sphere.copy(local).applyMatrix4(target.matrixWorld);
    const ray = raycast.ray;
    const t = nearest.subVectors(sphere.center, ray.origin).dot(ray.direction);
    ray.at(Math.max(0, Math.min(raycast.far, t)), nearest);
    return sphere.containsPoint(nearest);
  }
  return {
    mesh,
    filterBroken(broken, queued = false) {
      if (broken && queued) return;
      if (broken && mesh.geometry === whole) mesh.geometry = brokenGeometry(mesh, whole);
      else if (!broken && mesh.geometry !== whole) mesh.geometry = whole;
    },
    // The annex uses finite projectile steps. At a filter crossing, include
    // the remaining head depth but never look through the first wall.
    trace(ray, step, remaining) {
      raycast.ray.copy(ray);
      raycast.far = step;
      hits.length = 0;
      const g = crossesSegment(mesh) && raycast.intersectObject(mesh, false, hits)[0];
      if (g) raycast.far = Math.min(remaining, Math.max(step, g.distance + .23));
      hits.length = 0;
      // Around the frame use the actual apron and limbs as well. A raised
      // hand can cover the metalwork in the single-player attack clip.
      if (g) {
        for (const part of skinMeshes) {
          if (crossesSegment(part)) raycast.intersectObject(part, false, hits);
        }
      } else if (skull && crossesSegment(skull)) raycast.intersectObject(skull, false, hits);
      const skin = hits[0];
      if (!g || (skin && skin.distance < g.distance)) return {skin, precise:!!g};
      const n = g.face.normal.clone();
      const world = n.clone().transformDirection(mesh.matrixWorld);
      if (world.dot(ray.direction) > 0) { n.negate(); world.negate(); }
      return {skin, precise:true, distance:g.distance, gear:{
        material:goggleMaterial(mesh, g.faceIndex), local:mesh.worldToLocal(g.point.clone()).toArray(),
        localNormal:n.toArray(), normal:world.toArray(),
      }};
    },
    contact(gear, fx, audio) {
      // The shot can be queued while the skull is turning or falling.
      mesh.localToWorld(point.fromArray(gear.local));
      if (gear.localNormal) normal.fromArray(gear.localNormal).transformDirection(mesh.matrixWorld);
      else normal.fromArray(gear.normal);
      fx.goggleHit(point, normal, gear.material);
      audio.goggleHit(point, gear.material);
    },
  };
}
