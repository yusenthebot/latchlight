import * as T from "three/webgpu";
import { eyeHeight } from "./stance.js";

// On the hall side of the cable shop, beside its southern door jamb.
export const lampNote = { x: 1.986, y: 1.48, z: 3.15 };
export const lampNoteText = "晃了一下，他回头看了看。灯没关，他就跟到了门口。";

export function readingLampNote(p) {
  const dx = lampNote.x - p.x, dz = lampNote.z - p.z;
  const dy = lampNote.y - eyeHeight(p.crouch);
  const range = Math.hypot(dx, dy, dz);
  if (dx <= 0 || range > 1.8 || range < .08) return false;
  const bearing = -Math.sin(p.yaw) * dx - Math.cos(p.yaw) * dz;
  return (bearing * Math.cos(p.pitch) + dy * Math.sin(p.pitch)) / range > .948;
}

export async function mountLampNote(scene) {
  const texture = await new T.TextureLoader().loadAsync("assets/shift-record/lamp-note.webp");
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  const sheet = new T.PlaneGeometry(.54, .36, 6, 5);
  const vertices = sheet.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    const u = vertices.getX(i) / .54, v = vertices.getY(i) / .36;
    // The upper nail pins the paper flat. The lower corners lift off the plaster.
    vertices.setZ(i, .001 + (.5 - v) ** 2 * (.006 + .045 * u * u));
  }
  sheet.computeVertexNormals();
  const card = new T.Mesh(sheet, new T.MeshStandardMaterial({map:texture, roughness:.94}));
  card.name = "Inspection lamp shift record";
  card.position.set(lampNote.x, lampNote.y, lampNote.z);
  card.rotation.order = "YXZ";
  card.rotation.y = -Math.PI / 2;
  card.rotation.z = -.025;
  card.receiveShadow = true;
  const nail = new T.Mesh(new T.CylinderGeometry(.008, .009, .006, 10),
    new T.MeshStandardMaterial({color:0x4f4942, metalness:.6, roughness:.57}));
  nail.rotation.x = Math.PI / 2;
  nail.position.set(.003,.154,.004);
  card.add(nail);
  scene.add(card);
}
