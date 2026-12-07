import * as T from "three/webgpu";
import { GENERATOR } from "./chapter.js";

// The workshop's portable unit has a raised control head on its rear frame.
export function mountGeneratorStarter(scene) {
  const head = new T.Group();
  head.position.set(GENERATOR.x, 1.26, GENERATOR.z - 0.18);
  // Face both the west doorway and the clear operating position to the south.
  head.rotation.y = -0.64;
  scene.add(head);
  const steel = new T.MeshStandardMaterial({
    color: 0x484b45,
    roughness: 0.62,
    metalness: 0.48,
  });
  function block(parent, material, size, position) {
    const mesh = new T.Mesh(new T.BoxGeometry(...size), material);
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }
  for (const x of [-0.25, 0.25])
    block(head, steel, [0.044, 0.32, 0.05], [x, -0.21, -0.01]);
  const panel = block(head, steel, [0.77, 0.32, 0.075], [0, 0, 0]);
  panel.rotation.x = -0.17;
  const plate = document.createElement("canvas");
  plate.width = 960;
  plate.height = 400;
  const ctx = plate.getContext("2d");
  ctx.fillStyle = "#b5b09b";
  ctx.fillRect(0, 0, 960, 400);
  ctx.fillStyle = "#29312e";
  ctx.fillRect(12, 12, 936, 376);
  ctx.fillStyle = "#e9d7a4";
  ctx.font = "bold 85px system-ui";
  ctx.fillText("STANDBY SET", 43, 120);
  ctx.fillStyle = "#bcb9a8";
  ctx.fillRect(43, 154, 855, 4);
  ctx.font = "bold 49px system-ui";
  ctx.fillText("RUN", 160, 286);
  ctx.fillText("START", 447, 286);
  ctx.strokeStyle = "#cbb986";
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.arc(750, 285, 84, -2.32, -0.78);
  ctx.stroke();
  for (const x of [25, 935])
    for (const y of [26, 374]) {
      ctx.fillStyle = "#929282";
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#4c4f49";
      ctx.fillRect(x - 4, y - 1, 8, 2);
    }
  const map = new T.CanvasTexture(plate);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const face = new T.Mesh(
    new T.PlaneGeometry(0.75, 0.31),
    new T.MeshStandardMaterial({
      map,
      emissiveMap: map,
      emissive: 0x514e43,
      roughness: 0.78,
    }),
  );
  face.position.z = 0.039;
  panel.add(face);
  const pivot = new T.Group();
  pivot.name = "Standby generator starter";
  pivot.position.set(0.211, -0.066, 0.065);
  panel.add(pivot);
  const rubber = new T.MeshStandardMaterial({
    color: 0xd4a44e,
    roughness: 0.78,
  });
  block(pivot, steel, [0.023, 0.091, 0.028], [0, 0.042, 0]);
  const gripGeometry = new T.CapsuleGeometry(0.016, 0.084, 4, 12);
  gripGeometry.rotateZ(Math.PI / 2);
  const dockedGrip = new T.Mesh(gripGeometry, rubber);
  dockedGrip.position.set(0, 0.092, 0.008);
  pivot.add(dockedGrip);
  const lampMaterial = new T.MeshStandardMaterial({
    color: 0x526655,
    emissive: 0x7fe1a7,
    roughness: 0.32,
  });
  const lamp = new T.Mesh(new T.SphereGeometry(0.029, 14, 8), lampMaterial);
  lamp.name = "Generator pilot lamp";
  lamp.scale.set(1, 1, 0.45);
  lamp.position.set(-0.291, -0.054, 0.05);
  panel.add(lamp);

  const handle = new T.Mesh(gripGeometry, rubber);
  head.add(handle);
  handle.name = "Starter cord grip";
  const cable = new T.Mesh(
    new T.CylinderGeometry(0.006, 0.006, 1, 8),
    new T.MeshStandardMaterial({ color: 0x343b37, roughness: 0.91 }),
  );
  head.add(cable);
  const port = new T.Vector3(),
    end = new T.Vector3(),
    span = new T.Vector3(),
    up = new T.Vector3(0, 1, 0);
  function pullTo(palm, dt = 0) {
    if (!palm && (!handle.visible || !dt)) {
      handle.visible = cable.visible = false;
      dockedGrip.visible = true;
      return;
    }
    head.worldToLocal(dockedGrip.getWorldPosition(port));
    if (palm) {
      head.worldToLocal(end.copy(palm));
    } else {
      end.copy(handle.position).lerp(port, 1 - Math.exp(-dt * 28));
    }
    handle.position.copy(end);
    span.subVectors(end, port);
    handle.visible = cable.visible = !!palm || span.lengthSq() > 0.00015;
    dockedGrip.visible = !handle.visible;
    handle.rotation.y = Math.atan2(span.x, span.z);
    cable.position.copy(port).lerp(end, 0.5);
    cable.scale.y = span.length();
    cable.quaternion.setFromUnitVectors(up, span.normalize());
  }
  pullTo(null);
  function display(progress, running) {
    pivot.rotation.z = 0.73 - 1.46 * (running ? 0 : progress);
    lampMaterial.emissiveIntensity = running ? 2.3 : 0;
  }
  display(0, false);
  return { display, pullTo };
}
