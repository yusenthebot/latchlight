import { goggleMaterial } from "../src/goggle-contact.js";
import { skinTopology } from "../src/skin-topology.js";
import { Triangle, Vector3 } from "three";
import { makeInfected } from "../src/infected.js";
import { infectedState } from "../src/infected-state.js";
import { floorAt } from "../src/route.js";
import {
  recordPose,
  samplePose,
  posedBounds,
  writeVertices,
} from "./skin-history.mjs";
import { infectionRigs, respirator, geometryGLTF } from "./infected-rigs.mjs";

const dressing = (await geometryGLTF("infected-listener/dressing.glb")).scene;
const actors = new WeakMap();
const topology = new WeakMap(),
  p0 = new Vector3(),
  p1 = new Vector3(),
  p2 = new Vector3(),
  crossing = new Vector3(),
  bary = new Vector3();
function skinSurface(mesh) {
  const g = mesh.geometry;
  if (topology.has(g)) return topology.get(g);
  const { original, triangles } = skinTopology(g);
  const surface = {
    triangles,
    original,
    vertices: new Float32Array(original.length * 3),
  };
  topology.set(g, surface);
  return surface;
}
function intersectSurface(mesh, ray, limit, index, sample, brokenLens) {
  const sphere = posedBounds(mesh, index, sample);
  if (
    !ray.intersectsSphere(sphere) ||
    ray.origin.distanceTo(sphere.center) - sphere.radius >= limit
  )
    return null;
  const surface = skinSurface(mesh),
    { triangles, original, vertices } = surface;
  writeVertices(mesh, surface, index, sample);
  let face = -1;
  for (let i = 0; i < triangles.length; i += 3) {
    p0.fromArray(vertices, 3 * triangles[i]);
    p1.fromArray(vertices, 3 * triangles[i + 1]);
    p2.fromArray(vertices, 3 * triangles[i + 2]);
    if (!ray.intersectTriangle(p0, p1, p2, false, crossing)) continue;
    const distance = ray.origin.distanceTo(crossing);
    if (distance >= limit || (brokenLens && goggleMaterial(mesh, i / 3) === "glass")) continue;
    limit = distance;
    face = i;
    Triangle.getBarycoord(crossing, p0, p1, p2, bary);
  }
  if (face < 0) return null;
  return {
    object: mesh,
    faceIndex: face / 3,
    distance: limit,
    barycoord: bary.clone(),
    face: {
      a: original[triangles[face]],
      b: original[triangles[face + 1]],
      c: original[triangles[face + 2]],
    },
  };
}

function actorFor(e) {
  const caller = !!e.call, listener = !!e.listener;
  let a = actors.get(e);
  if (a && a.kind === e.kind && a.id === e.id && a.caller === caller && a.listener === listener) return a;
  const rig = makeInfected(
    infectionRigs[e.kind],
    e.id,
    caller ? respirator : null,
    caller, listener ? dressing : null, !!e.shunter,
  );
  const meshes = [];
  rig.root.traverse((m) => {
    if (m.isMesh) {
      if (!m.isSkinnedMesh && !m.geometry.boundingSphere)
        m.geometry.computeBoundingSphere();
      meshes.push(m);
    }
  });
  const tags = new Map(
    rig.volumes.map((v) => [
      v.bone,
      { part: v.part, ...(v.side ? { side: v.side } : {}), bone: v.bone.name },
    ]),
  );
  const labels = new Map();
  for (const m of meshes) {
    if (!m.isSkinnedMesh) {
      let tag;
      for (let n = m.parent; n && !tag; n = n.parent) tag = tags.get(n);
      labels.set(m, tag ?? { part: "head" });
      continue;
    }
    labels.set(
      m,
      m.skeleton.bones.map((joint) => {
        for (let n = joint; n; n = n.parent)
          if (tags.has(n)) return tags.get(n);
        return null;
      }),
    );
  }
  a = { rig, meshes, labels, history: [], id: e.id, kind: e.kind, caller, listener };
  actors.set(e, a);
  return a;
}
export function advanceInfectedPose(e, dt, now) {
  const a = actorFor(e);
  const state = infectedState(e, now),
    previous = a.history.at(-1);
  if (Number.isFinite(now) && a.firstTime === undefined) a.firstTime = now;
  // Attack clips contain quick changes of direction between simulation ticks.
  // Sample the real clip inside that tick so an extended hand keeps its arc.
  const substeps =
    state.attacking &&
    previous &&
    dt > 0 &&
    Math.abs(now - previous.now - dt) < 1e-5
      ? 4
      : 1;
  const startX = previous?.x ?? e.x,
    startZ = previous?.z ?? e.z,
    startYaw = previous?.yaw ?? e.yaw;
  const turn = Math.atan2(
    Math.sin(e.yaw - startYaw),
    Math.cos(e.yaw - startYaw),
  );
  for (let step = 1; step <= substeps; step++) {
    const t = step / substeps,
      x = startX + (e.x - startX) * t,
      z = startZ + (e.z - startZ) * t;
    a.rig.root.position.set(x, floorAt(x, z), z);
    a.rig.root.rotation.y = step === substeps ? e.yaw : startYaw + t * turn;
    if (e.brace) {
      state.brace = e.brace;
      state.braceAge = now - (1-t)*dt - e.brace.at;
    }
    state.poseTime = now - (1 - t) * dt;
    if (!Number.isFinite(state.poseTime)) delete state.poseTime;
    a.rig.update(dt / substeps, state);
    recordPose(a, now - (1 - t) * dt);
  }
  e.clipTime = a.rig.clipTime;
  e.clipBlend = a.rig.clipBlend;
  if (a.rig.breathCut >= 0) e.breathCut = a.rig.breathCut;
  e.corner = a.rig.corner;
  a.ready = true;
}
export function reactToContact(e, dir, region) {
  const a = actorFor(e);
  if (!a.ready) advanceInfectedPose(e, 0);
  const bone = a.rig.volumes.find((v) => v.bone.name === region.bone)?.bone;
  a.rig.hit(dir, region.part, bone, region.side);
}
function faceRegion(hit, labels) {
  if (!hit.object.isSkinnedMesh) return labels.get(hit.object);
  const mesh = hit.object,
    attrs = mesh.geometry.attributes,
    tags = labels.get(mesh),
    totals = new Map();
  const { a, b, c } = hit.face,
    bary = hit.barycoord;
  for (const [vertex, share] of [
    [a, bary?.x ?? 1 / 3],
    [b, bary?.y ?? 1 / 3],
    [c, bary?.z ?? 1 / 3],
  ]) {
    for (let i = 0; i < 4; i++) {
      const tag = tags[attrs.skinIndex.getComponent(vertex, i)];
      if (tag)
        totals.set(
          tag,
          (totals.get(tag) ?? 0) +
            share * attrs.skinWeight.getComponent(vertex, i),
        );
    }
  }
  let best = null,
    weight = 0;
  for (const [tag, sum] of totals)
    if (sum > weight) {
      best = tag;
      weight = sum;
    }
  return best ?? { part: "torso" };
}
export function intersectInfected(e, ray, limit, time) {
  const a = actorFor(e),
    root = a.rig.root;
  if (
    !a.ready ||
    root.position.x !== e.x ||
    root.position.z !== e.z ||
    root.rotation.y !== e.yaw
  )
    advanceInfectedPose(e, 0);
  if (Number.isFinite(time) && time < a.firstTime - 1e-7) return null;
  const sample = samplePose(a.history, time);
  let body = null, gear = null;
  for (const [i, mesh] of a.meshes.entries()) {
    const eyewear = mesh.userData.goggle === true;
    const bound = eyewear ? Math.min(limit, gear?.distance ?? Infinity) : limit;
    const hit = intersectSurface(mesh, ray, bound, i, sample, eyewear && !!e.goggleCrack);
    if (!hit) continue;
    if (eyewear) {
      const surface = skinSurface(mesh), n = hit.faceIndex * 3;
      const corners = [p0, p1, p2];
      for (let k = 0; k < 3; k++)
        corners[k].fromArray(surface.vertices, 3 * surface.triangles[n + k]);
      const normal = Triangle.getNormal(p0, p1, p2, new Vector3());
      const reversed = normal.dot(ray.direction) > 0;
      if (reversed) normal.negate();
      const local = new Vector3();
      for (let k = 0; k < 3; k++) {
        const vertex = mesh.geometry.index?.getX(n + k) ?? n + k;
        corners[k].fromBufferAttribute(mesh.geometry.attributes.position, vertex);
        local.addScaledVector(corners[k], hit.barycoord.getComponent(k));
      }
      const localNormal = Triangle.getNormal(p0, p1, p2, new Vector3());
      if (reversed) localNormal.negate();
      gear = {distance:hit.distance, contact:{kind:"goggles", infectedId:e.id,
        material:goggleMaterial(mesh, hit.faceIndex), local:local.toArray(), localNormal:localNormal.toArray(),
        point:ray.at(hit.distance, new Vector3()).toArray(), normal:normal.toArray()}};
    } else {
      limit = hit.distance;
      body = hit;
    }
  }
  const region = body ? faceRegion(body, a.labels) : null;
  if (gear && gear.distance < limit)
    return {distance:gear.distance, gear:gear.contact, region, bodyDistance:body?.distance};
  return body ? {distance:body.distance, region} : null;
}

// Cache the shared topology before the first player input.
for (const asset of infectionRigs)
  asset.model.traverse((m) => {
    if (m.isSkinnedMesh) skinSurface(m);
  });
