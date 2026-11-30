import { seededRandom } from "./seeded-random.js";
import * as T from "three/webgpu";

function markMaterial(kind, plaster) {
  const random = seededRandom({ stone: 51343, wood: 11351, metal: 90347 }[kind]);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const c = canvas.getContext("2d");
  c.translate(48, 48);
  const stone = kind === "stone",
    wood = kind === "wood";
  const halo = c.createRadialGradient(0, 0, 2, 0, 0, 44);
  halo.addColorStop(0, stone ? "#c6b9a7bf" : wood ? "#ac795eaa" : "#625a5399");
  halo.addColorStop(1, "#51493b00");
  c.fillStyle = halo;
  c.fillRect(-48, -48, 96, 96);
  function fracture(rad, color, squash = 1) {
    c.beginPath();
    for (let i = 0; i < 19; i++) {
      const angle = (i * Math.PI * 2) / 19,
        r = rad * (0.66 + 0.34 * random());
      const x = Math.cos(angle) * r * squash,
        y = Math.sin(angle) * r;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.closePath();
    c.fillStyle = color;
    c.fill();
  }
  fracture(
    stone ? 29 : 20,
    stone ? "#b5a897" : wood ? "#aa8058" : "#a4a49a",
    wood ? 0.55 : 1,
  );
  fracture(
    stone ? 21 : 15,
    stone ? "#786b5d" : wood ? "#68503e" : "#454746",
    wood ? 0.54 : 1,
  );
  fracture(11, "#302b28", wood ? 0.56 : 1);
  for (let i = 0; i < (stone ? 22 : 10); i++) {
    const a = random() * Math.PI * 2,
      r = 14 + random() * 21;
    c.fillStyle = i % 2 ? "#d3c6b399" : "#60564c88";
    c.fillRect(
      Math.cos(a) * r * (wood ? 0.45 : 1),
      Math.sin(a) * r,
      1 + random() * 2,
      wood ? 4 : 1.5,
    );
  }
  if (stone && plaster) {
    // Grayscale coverage masks the scanned substrate; chips keep the source normal map.
    const coverage = document.createElement("canvas");
    coverage.width = coverage.height = 96;
    const mask = coverage.getContext("2d");
    mask.fillStyle = "black";
    mask.fillRect(0, 0, 96, 96);
    mask.translate(48, 48);
    mask.beginPath();
    for (let i = 0; i < 45; i++) {
      const angle = (i * 2 * Math.PI) / 45,
        r = 29 + 7 * Math.sin(angle * 3.0) + random() * 8;
      const x = Math.cos(angle) * r,
        y = Math.sin(angle) * r * 0.78;
      if (!i) mask.moveTo(x, y);
      else mask.lineTo(x, y);
    }
    mask.closePath();
    mask.fillStyle = "white";
    mask.fill();
    return new T.MeshStandardMaterial({
      ...plaster,
      color: 0xa89c8e,
      normalScale: new T.Vector2(1.35, 1.35),
      alphaMap: new T.CanvasTexture(coverage),
      alphaTest: 0.48,
      roughness: 0.96,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshStandardMaterial({
    map,
    transparent: true,
    depthWrite: false,
    roughness: stone ? 0.95 : wood ? 0.83 : 0.53,
    metalness: kind === "metal" ? 0.48 : 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
}

export function createImpactMarks(scene, plaster) {
  const materials = Object.fromEntries(
    ["stone", "wood", "metal"].map((k) => [k, markMaterial(k, plaster)]),
  );
  const geometry = new T.PlaneGeometry(1, 1),
    marks = [],
    front = new T.Vector3(0, 0, 1);
  let next = 0;
  return {
    add(pos, normal, kind, id) {
      if (kind === "armor") return 0;
      if (kind === "stone") {
        const scar = marks.find(
          (m) =>
            m.visible &&
            m.material === materials.stone &&
            m.userData.normal.dot(normal) > 0.93 &&
            Math.abs(
              (pos.x - m.position.x) * normal.x +
                (pos.y - m.position.y) * normal.y +
                (pos.z - m.position.z) * normal.z,
            ) < 0.026 &&
            m.position.distanceToSquared(pos) <
              (0.1 + m.userData.hits * 0.012) ** 2,
        );
        if (scar) {
          scar.userData.hits = Math.min(6, scar.userData.hits + 1);
          scar.scale.setScalar(0.18 + scar.userData.hits * 0.061);
          return scar.userData.hits;
        }
      }
      const index = next++ % 64;
      let mark = marks[index];
      if (!mark) {
        mark = new T.Mesh(geometry, materials.stone);
        scene.add(mark);
        mark.userData.normal = new T.Vector3();
        marks[index] = mark;
      }
      mark.material = materials[kind] || materials.stone;
      mark.visible = true;
      mark.userData.hits = 1;
      mark.userData.normal.copy(normal);
      mark.position.copy(pos).addScaledVector(normal, 0.006);
      mark.quaternion.setFromUnitVectors(front, normal);
      const angle =
        id === undefined
          ? Math.random()
          : (Math.imul(id, 2654435761) >>> 0) / 4294967296;
      const size =
        id === undefined
          ? Math.random()
          : (Math.imul(id, 2246822519) >>> 0) / 4294967296;
      mark.rotateZ(angle * Math.PI * 2);
      mark.scale.setScalar(
        (kind === "stone" ? 0.16 : 0.105) * (0.76 + size * 0.51),
      );
      return 1;
    },
    reset() {
      for (const mark of marks) mark.visible = false;
      next = 0;
    },
  };
}
