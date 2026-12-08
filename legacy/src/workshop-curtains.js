import * as T from "three/webgpu";
import { curtainContact, curtainSwing, entrances } from "./reinforcements.js";

// Bent, overlapping strips suspended from a steel rail. The center split stays traversable.
function stripGeometry() {
  const pos = [],
    uv = [],
    indices = [];
  const bands = 7;
  for (let i = 0; i <= bands; i++) {
    const t = i / bands;
    for (const side of [-1, 1]) {
      pos.push(side * 0.5, -t, 0.024 * Math.sin(5 * t) + side * 0.015 * t);
      uv.push((side + 1) / 2, 1 - t);
    }
    if (i < bands) {
      const j = 2 * i;
      indices.push(j, j + 2, j + 1, j + 1, j + 2, j + 3);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
function vinyl() {
  const c = document.createElement("canvas");
  c.width = 96;
  c.height = 384;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#afa47c";
  ctx.fillRect(0, 0, c.width, c.height);
  let seed = 8147;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 130; i++) {
    ctx.fillStyle =
      random() < 0.6 ? "rgba(48,44,33,0.09)" : "rgba(241,231,193,0.13)";
    ctx.fillRect(
      random() * 96,
      random() * 384,
      1 + random() * 2,
      8 + random() * 89,
    );
  }
  ctx.fillStyle = "#756c4c";
  ctx.fillRect(0, 0, 2, 384);
  ctx.fillStyle = "#c2b892";
  ctx.fillRect(91, 0, 3, 384);
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshStandardMaterial({
    map,
    transparent: true,
    opacity: 0.57,
    roughness: 0.53,
    side: T.DoubleSide,
    depthWrite: false,
  });
}
export function mountWorkshopCurtains(scene, onBrush) {
  const railMat = new T.MeshStandardMaterial({
    color: 0x575850,
    roughness: 0.71,
    metalness: 0.48,
  });
  const rails = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), railMat, 3);
  const count = 8;
  const strips = new T.InstancedMesh(
    stripGeometry(),
    vinyl(),
    entrances.length * count,
  );
  strips.name = "Service bay curtain";
  strips.frustumCulled = false;
  strips.instanceMatrix.setUsage(T.DynamicDrawUsage);
  const transform = new T.Object3D();
  const gates = entrances.map((gate, index) => {
    const root = new T.Object3D();
    root.position.set(gate.x, 2.7, gate.z);
    root.rotation.y = gate.yaw;
    root.updateMatrix();
    transform.position.set(0, 0.022, 0);
    transform.rotation.set(0, 0, 0);
    transform.scale.set(gate.width - 0.07, 0.084, 0.115);
    transform.updateMatrix();
    rails.setMatrixAt(
      index,
      new T.Matrix4().multiplyMatrices(root.matrix, transform.matrix),
    );
    return { root, gate, sides: new Map(), lastBrush: -Infinity };
  });
  scene.add(rails, strips);
  const matrix = new T.Matrix4();
  const angles = new Float64Array(entrances.length * count).fill(NaN);
  const displacement = new Float64Array(angles.length);
  const velocity = new Float64Array(angles.length);
  let lastTime, lastState;
  function update(state, now, listener, peer) {
    if (lastTime === now && lastState === state) return;
    const dt = now - lastTime;
    const newRun = !state || !lastState || state.epoch !== lastState.epoch || dt < 0;
    const reset = newRun || !Number.isFinite(dt) || dt > 0.3;
    // Closed-form damped hinge. Apply the body as a one-sided stop below.
    const step = reset ? 0 : dt;
    const drag = 3.8, frequency = 8.6;
    const decay = Math.exp(-drag * step);
    const cos = Math.cos(frequency * step), sin = Math.sin(frequency * step);
    if (reset) { displacement.fill(0); velocity.fill(0); }
    lastTime = now;
    lastState = state;
    const people = state ? [listener, peer, ...state.enemies] : [];
    let dirty = false;
    const cue = state?.waveCue;
    for (const [index, frame] of gates.entries()) {
      const {root, gate, sides} = frame;
      if (newRun) { sides.clear(); frame.lastBrush = -Infinity; }
      const present = new Set();
      const warning = cue?.gate === index ? now - cue.at : -10;
      const rebound = cue?.gate === index && cue.reboundAt != null ? now - cue.reboundAt : -10;
      const cs = Math.cos(gate.yaw),
        sn = Math.sin(gate.yaw);
      const contacts = [];
      for (const [slot, p] of people.entries()) {
        if (!p?.hp) continue;
        const key = (slot < 2 ? "player-" : "infected-") + (p.id ?? slot);
        const contact = curtainContact(index, p);
        if (!contact) continue;
        const {along, across} = contact;
        const signedGate = state.curtainSides?.[key];
        const hostSide = Math.abs(signedGate) === index + 1 ? Math.sign(signedGate) : null;
        present.add(key);
        let body = sides.get(key);
        if (!body || (hostSide && hostSide !== body.side)) {
          const side = hostSide ?? (across >= 0 ? 1 : -1);
          body = {side, previous:across, crossed:side * across < -0.06};
          sides.set(key, body);
        } else if (!body.crossed && across * body.side < -0.06) {
          body.crossed = true;
          if (step > 0 && now - frame.lastBrush > 0.22) {
            frame.lastBrush = now;
            onBrush?.({x: gate.x + along * cs, z: gate.z - along * sn}, Math.abs(across - body.previous) / step);
          }
        }
        body.previous = across;
        contacts.push({along, across, side:body.side});
      }
      for (const key of sides.keys()) if (!present.has(key)) sides.delete(key);
      for (let i = 0; i < count; i++) {
        const center = i - (count - 1) / 2,
          offset = (center * (gate.width - 0.18)) / count;
        let push = 0;
        for (const { along, across, side } of contacts) {
          push +=
            side *
            0.69 *
            (1 - Math.abs(across) / 0.57) *
            Math.max(0, 1 - Math.abs(along - offset) / 0.48);
        }
        transform.position.set(offset, -0.028, (i % 2) * 0.009);
        const length =
          1.75 +
          0.14 * Math.cos(i * 3.2 + index) -
          (Math.abs(center) < 1 ? 0.48 : 0);
        const lag = 0.037 * Math.abs(center);
        const swing = curtainSwing(warning - lag, rebound - lag);
        const slot = index * count + i;
        const prior = displacement[slot], v = velocity[slot];
        let swingAngle = decay * (prior * cos + (v + drag * prior) / frequency * sin);
        let swingRate = decay * (v * cos - (drag * v + (drag * drag + frequency * frequency) * prior) / frequency * sin);
        const stop = Math.max(-0.9, Math.min(0.9, push));
        if ((stop > 0 && swingAngle < stop) || (stop < 0 && swingAngle > stop)) {
          swingAngle = stop;
          swingRate = 0;
        } else if (Math.abs(swingAngle) < 0.001 && Math.abs(swingRate) < 0.012) {
          swingAngle = swingRate = 0;
        }
        displacement[slot] = swingAngle;
        velocity[slot] = swingRate;
        const angle =
          -swing * (1 - 0.07 * Math.abs(center)) +
          swingAngle +
          0.035 * Math.sin(i * 4);
        if (angles[slot] === angle) continue;
        angles[slot] = angle;
        dirty = true;
        transform.rotation.set(angle, 0, 0.012 * Math.cos(i + index));
        transform.scale.set((gate.width - 0.2) / count + 0.022, length, 1);
        transform.updateMatrix();
        strips.setMatrixAt(
          index * count + i,
          matrix.multiplyMatrices(root.matrix, transform.matrix),
        );
      }
    }
    if (dirty) strips.instanceMatrix.needsUpdate = true;
  }
  update(null, 0);
  return update;
}
