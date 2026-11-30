import * as T from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { PUMP_JET, placePumpFixtures } from "./pump-relief.js";

function condensingMist() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const pixels = ctx.createImageData(128, 128);
  let seed = 718;
  const grain = new Float32Array(32 * 32);
  for (let i = 0; i < grain.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    grain[i] = seed / 4294967296;
  }
  const noise = (x, y, scale) => {
    x *= scale; y *= scale;
    const ix = Math.floor(x), iy = Math.floor(y);
    const at = (dx, dy) => grain[((iy + dy) & 31) * 32 + ((ix + dx) & 31)];
    const tx = T.MathUtils.smootherstep(x - ix, 0, 1);
    const ty = T.MathUtils.smootherstep(y - iy, 0, 1);
    return T.MathUtils.lerp(T.MathUtils.lerp(at(0, 0), at(1, 0), tx),
      T.MathUtils.lerp(at(0, 1), at(1, 1), tx), ty);
  };
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const i = (y * 128 + x) * 4;
      const density = noise(x, y, .052) * .68 + noise(x, y, .13) * .32;
      const radius = Math.hypot((x - 63.5) / 64, (y - 63.5) / 64);
      const opacity = T.MathUtils.smootherstep(1 - radius + (density - .50) * .30, .10, .80);
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 245;
      pixels.data[i + 3] = Math.round(opacity * (.22 + density * .72) * 255);
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const material = new T.MeshBasicMaterial({
    color: 0xd9d5c9, map, transparent: true, depthWrite: false, opacity: 0,
    side: T.DoubleSide, forceSinglePass: true,
  });
  const count = 39;
  const mesh = new T.InstancedMesh(new T.PlaneGeometry(1, 1), material, count);
  mesh.name = "Pump relief plume";
  mesh.position.set(PUMP_JET.x, PUMP_JET.y - .025, PUMP_JET.z - .181);
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.boundingSphere = new T.Sphere(new T.Vector3(0, -.82, -.86), 2.25);
  mesh.visible = false;
  const particles = Array.from({ length: count }, (_, i) => ({
    phase: i / count,
    spread: Math.sin(i * 29.31), drift: Math.cos(i * 17.71), angle: i * 2.4,
  }));
  const dummy = new T.Object3D(), spin = new T.Quaternion();
  const axis = new T.Vector3(0, 0, 1);
  let clock = 0;
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    camera.getWorldQuaternion(spin);
    for (let i = 0; i < count; i++) {
      const particle = particles[i];
      const age = (clock * 1.24 + particle.phase) % 1;
      const width = age * (1.06 * particle.spread + .11 * Math.sin(clock * 4 + particle.angle));
      dummy.position.set(width, -.18 * age - 1.40 * age * age + age * .20 * particle.drift,
        -age * (1.15 + .50 * (1 + particle.drift)));
      dummy.quaternion.copy(spin);
      dummy.rotateOnAxis(axis, particle.angle + age * particle.drift);
      const size = (.09 + .84 * age) * (1 - T.MathUtils.smootherstep(age, .77, 1));
      dummy.scale.set(size, size * 1.38, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  return { mesh, show(time, opacity) {
    clock = time;
    mesh.visible = opacity > .001;
    material.opacity = opacity;
  }};
}

export async function mountPumpRelief(scene, addMetalCollider) {
  const { scene: root } = await new GLTFLoader().loadAsync("assets/pump-relief/relief-station.glb");
  root.name = "Pump relief station";
  const surfaces = placePumpFixtures(root);
  const [cabinet, consoleUnit] = surfaces;
  const lever = root.getObjectByName("LeverMesh");
  const needle = root.getObjectByName("NeedleMesh");
  const pack = root.getObjectByName("PackMesh");
  root.traverse(node => {
    if (node.isMesh) { node.castShadow = true; node.receiveShadow = true; }
  });
  const glass = new T.MeshStandardMaterial({color: 0x9c6035, emissive: 0xffa344,
    emissiveIntensity: 0, roughness: .34, metalness: .16});
  const bezel = new T.MeshStandardMaterial({color: 0x4e5045, metalness: .68, roughness: .59});
  const socketShape = new T.CylinderGeometry(.036, .043, .023, 18);
  const lensShape = new T.SphereGeometry(.029, 16, 8);
  for (const [parent, x, y, z] of [[consoleUnit, .135, .307, .031], [cabinet, -.229, .242, .087]]) {
    const socket = new T.Mesh(socketShape, bezel);
    socket.position.set(x, y, z); socket.rotation.x = Math.PI / 2;
    parent.add(socket);
    const lens = new T.Mesh(lensShape, glass);
    lens.position.set(x, y, z + .014); lens.scale.z = .61;
    parent.add(lens);
  }
  const mist = condensingMist();
  root.add(mist.mesh);
  scene.add(root);
  root.updateWorldMatrix(true, true);
  for (const metal of surfaces) addMetalCollider(metal);
  let previousTime = null;
  function update(pump, viewTime) {
    const time = Number.isFinite(viewTime) ? viewTime : 0;
    const dt = previousTime === null ? Infinity : Math.min(.16, Math.max(0, time - previousTime));
    previousTime = time;
    const phase = pump?.phase ?? "off";
    root.userData.phase = phase;
    pack.visible = !!pump && pump.claimedBy == null;
    // The kit is eased out of its retaining shelf as its transfer completes.
    pack.position.z = pump?.taker != null ? .078 * (pump.progress ?? 0) : 0;
    const pressure = phase === "held" || phase === "off" ? 0 : phase === "quiet"
      ? .16 + .48 * T.MathUtils.clamp(pump.time / 3.5, 0, 1)
      : phase === "warning" ? .64 + .33 * T.MathUtils.clamp((pump.time - 3.5) / 1.2, 0, 1)
      : .94 - .71 * T.MathUtils.clamp((pump.time - 4.7) / 1.6, 0, 1);
    needle.rotation.z = 2.22 - 4.5 * pressure +
      (phase === "warning" || phase === "spray" ? .055 * Math.sin(time * 34) : 0);
    const target = phase === "held" ? -1.43 : 0;
    lever.rotation.z = T.MathUtils.lerp(lever.rotation.z, target,
      phase === "off" ? 1 : 1 - Math.exp(-dt * 11));
    glass.emissiveIntensity = phase === "warning" ? 1.5 + .95 * Math.sin(time * 9)
      : phase === "spray" ? 1.75 : phase === "held" ? .16 : .02;
    const strength = phase === "spray" ? T.MathUtils.smoothstep(pump.time, 4.7, 4.84)
      * (1 - .7 * T.MathUtils.smoothstep(pump.time, 6.05, 6.3)) : 0;
    mist.show(time, strength * .40);
  }
  function handPoint(kind, target) {
    if (kind === "valve") return lever.localToWorld(target.set(.145, .184, 0));
    if (kind === "cabinet") return pack.localToWorld(target.set(0, .09, .14));
    throw new RangeError("Unknown pump interaction " + kind);
  }
  function dispose() {
    root.removeFromParent();
    const geometries = new Set(), materials = new Set(), textures = new Set();
    root.traverse(node => {
      if (!node.isMesh) return;
      geometries.add(node.geometry);
      for (const material of [node.material].flat()) materials.add(material);
    });
    for (const material of materials) {
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
      material.dispose();
    }
    for (const geometry of geometries) geometry.dispose();
    for (const texture of textures) texture.dispose();
    mist.mesh.dispose();
  }
  update(null, 0);
  return { update, handPoint, dispose };
}
