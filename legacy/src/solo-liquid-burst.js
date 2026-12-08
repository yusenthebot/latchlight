import * as T from "three/webgpu";
import { liquidRate, liquidTakes, liquidTopology, liquidUnit } from "../assets/fx/wound-liquid.js";

const burstLimit = 12;
const duration = (liquidTakes[0].length - 1) / liquidRate;
const frames = liquidTakes.map(clip => new Array(clip.length));
const topology = new Map();
const vertical = new T.Vector3(0, 1, 0);
const front = new T.Vector3(0, 0, 1);

function bakedFrame(take, frame) {
  const cached = frames[take][frame];
  if (cached) return cached;

  const bytes = Uint8Array.from(atob(liquidTakes[take][frame]), char => char.charCodeAt(0));
  const data = new DataView(bytes.buffer);
  const vertices = data.getUint8(0);
  const positions = new Float32Array(vertices * 3), normals = new Float32Array(vertices * 3);
  const normalOffset = 3 + vertices * 6;
  for (let i = 0; i < positions.length; i++) {
    positions[i] = data.getInt16(3 + i * 2, true) * liquidUnit;
    normals[i] = data.getInt8(normalOffset + i) / 127;
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new T.BufferAttribute(normals, 3));
  if (!topology.has(vertices)) {
    const indices = Uint16Array.from(atob(liquidTopology[vertices]),char=>char.charCodeAt(0));
    topology.set(vertices,new T.BufferAttribute(indices,1));
  }
  geometry.setIndex(topology.get(vertices));
  geometry.computeBoundingSphere();
  frames[take][frame] = geometry;
  return geometry;
}

export function createLiquidBursts(scene, firstSurface) {
  const slots = [];
  const side = new T.Vector3(), up = new T.Vector3(), drift = new T.Vector3();
  const probe = new T.Vector3(), center = new T.Vector3(), basis = new T.Matrix4();
  let sequence = 0;

  function emit(point, facing, incoming, scale, stage) {
    const serial = sequence++;
    const take = serial % frames.length;
    const slot = serial % burstLimit;
    let burst = slots[slot];
    if (!burst) {
      const material = new T.MeshPhysicalMaterial({
        color: 0x5e1410, roughness: .35, metalness: 0, specularIntensity: .36,
        transparent: true, depthWrite: true,
      });
      const mesh = new T.Mesh(bakedFrame(take, 0), material);
      mesh.name = "Infected impacts · liquid burst";
      mesh.receiveShadow = true;
      scene.add(mesh);
      burst = slots[slot] = { mesh };
    }
    // On a glancing hit, the broad side opens across the incoming tangent.
    // A square hit chooses a slightly different roll for each baked take.
    side.crossVectors(Math.abs(facing.y) > .91 ? front : vertical, facing).normalize();
    up.crossVectors(facing, side);
    drift.copy(incoming).addScaledVector(facing, -incoming.dot(facing));
    let mirror = 1;
    if (drift.lengthSq() > .027) {
      const tangent = drift.normalize().dot(side);
      if (tangent < 0) mirror = -1;
      side.addScaledVector(up, .27 * drift.dot(up) * mirror).normalize();
    } else {
      side.applyAxisAngle(facing, (take - 1) * .28);
    }
    up.crossVectors(facing, side);
    burst.mesh.quaternion.setFromRotationMatrix(basis.makeBasis(side, up, facing));
    burst.mesh.position.copy(point).addScaledVector(facing, .009);
    // Scene depth occludes the actual surface. The sweep also limits growth
    // when the launch is immediately adjacent to a wall or door.
    let clearance = .26 * scale;
    for (const bias of [0, .52, -.29]) {
      probe.copy(facing).addScaledVector(side, bias * mirror).normalize();
      const barrier = firstSurface(burst.mesh.position, probe, clearance);
      if (barrier) clearance = Math.max(0, barrier.distance * probe.dot(facing) - .010);
    }
    burst.take = take;
    burst.age = 0;
    burst.playRate = stage >= 3 ? .96 : stage === 2 ? 1.03 : 1.12;
    burst.scale = scale;
    burst.mirror = mirror;
    burst.clearance = clearance;
    burst.fresh = true;
    burst.mesh.geometry = bakedFrame(take, 0);
    burst.mesh.visible = clearance > .009;
  }

  function update(dt, eye) {
    for (const burst of slots) {
      const { mesh, take, clearance, scale } = burst;
      if (burst.fresh) burst.fresh = false;
      else burst.age += dt * burst.playRate;
      if (burst.age >= duration || clearance <= .009) {
        mesh.visible = false;
        continue;
      }
      const frame = Math.round(burst.age * liquidRate);
      mesh.geometry = bakedFrame(take, frame);
      const depthScale = Math.min(scale, clearance / .245);
      mesh.scale.set(scale * burst.mirror, scale, depthScale);
      let near = 1;
      if (eye) {
        const bounds = mesh.geometry.boundingSphere;
        center.copy(bounds.center).multiply(mesh.scale).applyQuaternion(mesh.quaternion).add(mesh.position);
        const edge = center.distanceTo(eye) - bounds.radius * scale;
        near = T.MathUtils.smoothstep(edge, .095, .26);
      }
      mesh.visible = near > .01;
      mesh.material.opacity = .84*near * (1 - T.MathUtils.smoothstep(burst.age, .076, duration));
      if (mesh.material.opacity <= .012) mesh.visible = false;
    }
  }

  return {
    emit,
    update,
    reset() {
      for (const burst of slots) {
        burst.fresh = false;
        burst.age = duration;
        burst.mesh.visible = false;
      }
      sequence = 0;
    },
  };
}
