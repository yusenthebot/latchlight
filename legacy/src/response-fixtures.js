import { BoxGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial } from "three";
import { responseEntries, responseHoldOpen } from "./response-entry.js";

import { depth, hitsFrame, innerHalf, touches } from "./response-footprint.js";
const top = 2.185, travel = 2.16, bottom = top - travel;
const smooth = (t) => {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
};

export function responseDoorLift(response, now) {
  if (!response) return 0;
  const close = response.closeAt ?? response.arrival + responseHoldOpen;
  if (response.reverseAt != null && now >= response.reverseAt && now < response.reverseAt + .30) {
    return response.reverseLift + (1 - response.reverseLift) * smooth((now - response.reverseAt) / .30);
  }
  if (now >= close) return 1 - smooth((now - close) / 1.25);
  return smooth((now - response.strikeAt) / (response.arrival - response.strikeAt));
}

// The safety edge reverses from its current height if someone enters during descent.
export function holdResponseDoor(response, now) {
  const close = response.closeAt ?? response.arrival + responseHoldOpen;
  if (now >= close) {
    const lift = responseDoorLift(response, now);
    if (lift <= 0) return;
    response.reverseAt = now;
    response.reverseLift = lift;
  }
  response.closeAt = Math.max(close, now + .35);
}

const cube = new BoxGeometry(1, 1, 1);
const metal = new MeshBasicMaterial({ side: DoubleSide });
function box(parent, x, y, z, w, h, d) {
  const mesh = new Mesh(cube, metal);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  mesh.userData.surface = "metal";
  parent.add(mesh);
  return mesh;
}

export function placeResponseFixtures() {
  const meshes = [];
  const gates = responseEntries.map(entry => {
    const root = new Group();
    root.position.set(entry.x, 0, entry.z);
    root.rotation.y = entry.yaw;
    for (const side of [-1, 1])
      box(root, side * .955, 1.15, -.3775, .11, 2.3, .845);
    box(root, 0, 1.15, -.79, 1.80, 2.30, .025);
    box(root, 0, 2.285, -.37, 1.80, .20, .86);
    const door = box(root, 0, (top + bottom) / 2, 0, 1.80, travel, .038);
    root.updateMatrixWorld(true);
    meshes.push(...root.children);
    return { entry, door, lift:0, cs:Math.cos(entry.yaw), sn:Math.sin(entry.yaw) };
  });

  function update(response, now) {
    const lift = responseDoorLift(response, now);
    for (const [index, g] of gates.entries()) {
      const next = index === response?.gate ? lift : 0;
      if (next === g.lift) continue;
      g.lift = next;
      const height = Math.max(.001, travel * (1 - next));
      g.door.position.y = top - height / 2;
      g.door.scale.y = height;
      g.door.updateWorldMatrix(true, false);
    }
  }

  function blocks(x, z, radius = .22, bodyHeight = 1.75) {
    for (const { entry, cs, sn, lift } of gates) {
      const dx = x - entry.x, dz = z - entry.z;
      if (Math.abs(dx) > 1.4 + radius || Math.abs(dz) > 1.4 + radius) continue;
      const across = dx * cs - dz * sn, along = dx * sn + dz * cs;
      if (hitsFrame(across, along, radius) ||
          (bottom + travel * lift < bodyHeight &&
           touches(across, along, -innerHalf, innerHalf, -.019, .019, radius))) return true;
    }
    return false;
  }
  function occupied(index, player) {
    const { entry, cs, sn } = gates[index];
    const dx = player.x - entry.x, dz = player.z - entry.z;
    return touches(dx * cs - dz * sn, dx * sn + dz * cs, -innerHalf, innerHalf, -depth, .019, .23);
  }
  return { meshes, update, blocks, occupied };
}
