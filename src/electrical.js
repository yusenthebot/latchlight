// Shared cosmetic intersections use the same resting cable paths in both clients.
import * as T from "three/webgpu";
import { floorAt } from "./route.js";
import { circuitFor, circuitLevel } from "./factory-power.js";
import { fixtureLevel } from "./lighting.js";

export function createElectrical(scene, groundAt = floorAt) {
  const wires = [],
    lamps = new Map(),
    sparks = [],
    up = new T.Vector3(0, 1, 0),
    dummy = new T.Object3D();
  const ray = new T.Ray(),
    onRay = new T.Vector3(),
    onWire = new T.Vector3(),
    delta = new T.Vector3();
  const linkGeometry = new T.CylinderGeometry(1, 1, 1, 7);
  const copper = new T.MeshStandardMaterial({
    color: 0xae7446,
    roughness: 0.45,
    metalness: 0.65,
  });
  const flash = new T.PointLight(0xcfeaff, 0, 4, 2);
  const sparkMesh = new T.InstancedMesh(
    linkGeometry,
    new T.MeshBasicMaterial({ color: new T.Color(5.8, 2.85, 0.7) }),
    96,
  );
  sparkMesh.frustumCulled = false;
  sparkMesh.count = 0;
  scene.add(sparkMesh, flash);
  let sparkNext = 0,
    flashTime = 0;
  const spareEnds = new Map();
  const tipGeometry = new T.CylinderGeometry(0.56, 0.5, 0.041, 6);
  function acquireEnd(mat) {
    let spare = spareEnds.get(mat);
    if (!spare) spareEnds.set(mat, (spare = []));
    if (spare.length) {
      const end = spare.pop();
      scene.add(end.mesh, end.tip);
      return end;
    }
    // A resting wire has at most 52 segments plus one cut intersection.
    const mesh = new T.InstancedMesh(linkGeometry, mat, 53);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    const tip = new T.Mesh(tipGeometry, copper);
    scene.add(mesh, tip);
    return { mesh, tip };
  }
  function releaseEnd({ mesh, tip }) {
    scene.remove(mesh, tip);
    spareEnds.get(mesh.material).push({ mesh, tip });
  }
  function link(mesh, i, a, b, r) {
    delta.subVectors(b, a);
    const len = delta.length();
    dummy.position.copy(a).lerp(b, 0.5);
    dummy.quaternion.setFromUnitVectors(up, delta.divideScalar(len || 1));
    dummy.scale.set(r, Math.max(0.0001, len), r);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  function addWire(coords, r, mat, twoAnchors, lights = []) {
    const curve = new T.CatmullRomCurve3(
      coords.map((v) => new T.Vector3(...v)),
    );
    const points = curve.getSpacedPoints(
      Math.max(10, Math.min(52, Math.ceil(curve.getLength() / 0.15))),
    );
    const whole = new T.Mesh(
      new T.TubeGeometry(curve, points.length - 1, r, 8, false),
      mat,
    );
    whole.castShadow = true;
    scene.add(whole);
    wires.push({ points, r, mat, twoAnchors, lights, whole, halves: null });
  }
  function half(points, anchored, r, mat, force) {
    const { mesh, tip } = acquireEnd(mat);
    mesh.count = points.length - 1;
    tip.scale.set(r, 1, r);
    const prev = points.map((v, i) =>
      v.clone().addScaledVector(force, (-0.014 * i) / (points.length - 1)),
    );
    const lengths = points.slice(1).map((v, i) => v.distanceTo(points[i]));
    return { points, prev, lengths, mesh, tip, anchored, r };
  }
  function draw(h) {
    for (let i = 1; i < h.points.length; i++)
      link(h.mesh, i - 1, h.points[i - 1], h.points[i], h.r);
    h.mesh.instanceMatrix.needsUpdate = true;
    const end = h.points.at(-1),
      dir = delta.subVectors(end, h.points.at(-2)).normalize();
    h.tip.position.copy(end).addScaledVector(dir, 0.018);
    h.tip.quaternion.setFromUnitVectors(up, dir);
  }
  function advance(h, dt) {
    for (let i = h.anchored ? 1 : 0; i < h.points.length; i++) {
      const p = h.points[i],
        prev = h.prev[i];
      delta.subVectors(p, prev).multiplyScalar(0.983);
      prev.copy(p);
      p.add(delta);
      p.y -= 9.2 * dt * dt;
    }
    for (let k = 0; k < 6; k++)
      for (let i = 1; i < h.points.length; i++) {
        const a = h.points[i - 1],
          b = h.points[i];
        delta.subVectors(b, a);
        const len = delta.length();
        if (len > 0.00001) {
          delta.multiplyScalar(1 - h.lengths[i - 1] / len);
          if (i === 1 && h.anchored) b.sub(delta);
          else {
            a.addScaledVector(delta, 0.5);
            b.addScaledVector(delta, -0.5);
          }
        }
        b.y = Math.max(groundAt(b.x, b.z, b.y) + h.r, b.y);
        if (i === 1 && !h.anchored)
          a.y = Math.max(groundAt(a.x, a.z, a.y) + h.r, a.y);
      }
  }
  function burst(pos, audio, contacts) {
    if (!audio) return;
    if (contacts) {
      const point = pos.clone();
      contacts.push(() => burst(point, audio));
      return;
    }
    flash.position.copy(pos);
    flashTime = 0.09;
    flash.intensity = 22;
    audio.electric(pos);
    for (let i = 0; i < 14; i++) {
      const index = sparkNext++ % 96;
      sparks[index] = {
        p: pos.clone(),
        v: new T.Vector3(
          (Math.random() - 0.5) * 4.3,
          0.3 + Math.random() * 2.5,
          (Math.random() - 0.5) * 4.3,
        ),
        life: 0.09 + Math.random() * 0.27,
      };
    }
  }
  function sever(w, i, p, dir, audio, age, contacts) {
    const first = w.points.slice(0, i + 1).map((v) => v.clone()),
      second = w.points
        .slice(i + 1)
        .reverse()
        .map((v) => v.clone());
    first.push(p.clone());
    second.push(p.clone());
    const impulse = dir.clone().multiplyScalar(1.6);
    impulse.x += 0.8;
    w.halves = [
      half(first, true, w.r, w.mat, impulse),
      half(second, w.twoAnchors, w.r, w.mat, impulse.negate()),
    ];
    w.whole.visible = false;
    const live =
      !w.lights.length ||
      w.lights.some((id) => (lamps.get(id)?.supply ?? 1) > 0);
    for (const id of w.lights) {
      const fixture = lamps.get(id);
      if (fixture && fixture.age === null)
        fixture.age = fixture.supply > 0 ? age : Math.max(age, 0.42);
    }
    w.age = age;
    w.nextArc = audio && live ? 0.12 : Infinity;
    w.accum = 0;
    for (const h of w.halves) {
      for (let n = 0; n < Math.floor(Math.min(8, age) * 90); n++)
        advance(h, 1 / 90);
      draw(h);
    }
    if (live) burst(p, audio, contacts);
  }
  function lamp(id, light, bounds, material = null, unreliable = false, batteryLevel = 0) {
    lamps.set(id, {
      light,
      bounds,
      material,
      base: light.intensity,
      batteryLevel,
      circuit: circuitFor(id, light.position.z),
      unreliable,
      age: null,
      level: 1,
      supply: 1,
    });
  }
  function bulb(id, material, bounds, meshes) {
    const l = lamps.get(id);
    if (!l) return;
    l.material = material;
    l.bounds = bounds;
    l.meshes = meshes;
  }
  const lampRay = new T.Raycaster();
  function trace(start, end, audio, age = 0, contacts = null) {
    const len = delta.subVectors(end, start).length();
    if (len < 0.00001) return;
    ray.set(start, delta.divideScalar(len));
    for (const w of wires) {
      if (w.halves) continue;
      let closest = Infinity,
        part = -1,
        point = null;
      for (let i = 0; i < w.points.length - 1; i++) {
        const d = ray.distanceSqToSegment(
          w.points[i],
          w.points[i + 1],
          onRay,
          onWire,
        );
        if (d > (w.r + 0.012) ** 2) continue;
        const along = onRay.distanceTo(start);
        // The nearest point on a ray may be its origin even for a cable behind it.
        if (
          along > len + 0.0001 ||
          onWire.clone().sub(start).dot(ray.direction) < 0 ||
          along >= closest
        )
          continue;
        closest = along;
        part = i;
        point = onWire.clone();
      }
      if (part >= 0) sever(w, part, point, ray.direction, audio, age, contacts);
    }
    for (const l of lamps.values()) {
      if (
        l.age !== null ||
        !l.bounds ||
        (!l.bounds.containsPoint(start) &&
          (!ray.intersectBox(l.bounds, onRay) ||
            start.distanceTo(onRay) > len + 0.006))
      )
        continue;
      if (l.bounds.containsPoint(start)) onRay.copy(start);
      if (l.meshes) {
        lampRay.set(start, ray.direction);
        lampRay.far = len + 0.006;
        const hit = lampRay.intersectObjects(l.meshes, false)[0];
        if (!hit) continue;
        onRay.copy(hit.point);
      }
      l.age = l.supply > 0 ? age : Math.max(age, 0.42);
      if (l.supply > 0) burst(onRay, audio, contacts);
    }
  }
  function setLevel(l, k) {
    l.level = k;
    l.light.intensity = l.base * k;
    if (l.material) l.material.emissiveIntensity = 2.8 * k;
  }
  function update(dt, time, audio, eye, powerAge = Infinity) {
    for (const l of lamps.values()) {
      if (l.age !== null) l.age += dt;
      const k =
        l.age === null
          ? l.unreliable
            ? fixtureLevel(time)
            : 1
          : l.age < 0.07
            ? 1.6
            : l.age < 0.16
              ? 0.035
              : l.age < 0.24
                ? 0.8
                : l.age < 0.34
                  ? 0.03
                  : l.age < 0.41
                    ? 0.23
                    : 0;
      const supply = Math.max(l.batteryLevel, circuitLevel(l.circuit, powerAge));
      l.supply = supply;
      if (
        supply === 1 &&
        l.age === null &&
        l.unreliable &&
        k < 1 &&
        l.level === 1 &&
        eye &&
        Math.hypot(eye.x - l.light.position.x, eye.z - l.light.position.z) < 6
      )
        audio.fixtureTick(l.light.position);
      setLevel(l, k * supply);
    }
    for (const w of wires) {
      if (!w.halves || w.age > 8) continue;
      w.age += dt;
      w.accum += dt;
      while (w.accum >= 1 / 90) {
        for (const h of w.halves) advance(h, 1 / 90);
        w.accum -= 1 / 90;
      }
      for (const h of w.halves) draw(h);
      if (w.age >= w.nextArc && w.nextArc < 0.55) {
        burst(w.halves[0].points.at(-1), audio);
        w.nextArc += 0.28;
      }
    }
    flashTime = Math.max(0, flashTime - dt);
    flash.intensity = 22 * (flashTime / 0.09) ** 2;
    let n = 0;
    for (const s of sparks) {
      if (s.life <= 0) continue;
      s.life -= dt;
      s.v.y -= 5.7 * dt;
      s.p.addScaledVector(s.v, dt);
      onWire.copy(s.p).addScaledVector(s.v, -0.03);
      link(sparkMesh, n++, s.p, onWire, 0.0036);
    }
    if (n || sparkMesh.count) sparkMesh.instanceMatrix.needsUpdate = true;
    sparkMesh.count = n;
  }
  function reset() {
    for (const w of wires) {
      if (!w.halves) continue;
      for (const h of w.halves) {
        releaseEnd(h);
      }
      w.halves = null;
      w.whole.visible = true;
    }
    for (const l of lamps.values()) {
      l.age = null;
      l.supply = 1;
      setLevel(l, 1);
    }
    sparkMesh.count = 0;
    sparks.length = 0;
    sparkNext = flashTime = flash.intensity = 0;
  }
  return {
    addWire,
    previewBreaks(point) {
      const end = point.clone().add(new T.Vector3(0.05, -0.15, 0));
      const previews = [];
      for (const mat of new Set(wires.map((w) => w.mat))) {
        for (let i = 0; i < 2; i++) {
          const h = half([point, end], true, 0.02, mat, up);
          draw(h);
          previews.push(h);
        }
      }
      link(sparkMesh, 0, point, end, 0.0036);
      sparkMesh.count = 1;
      sparkMesh.instanceMatrix.needsUpdate = true;
      return () => {
        for (const h of previews) releaseEnd(h);
        sparkMesh.count = 0;
      };
    },
    lamp,
    bulb,
    trace,
    update,
    reset,
    level: (id) => lamps.get(id)?.level ?? 1,
    get cutCount() {
      return wires.filter((w) => w.halves).length;
    },
    get darkCount() {
      return [...lamps.values()].filter((l) => l.age !== null).length;
    },
  };
}
