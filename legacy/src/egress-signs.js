import * as T from "three/webgpu";
import { areaName, PARTITIONS } from "./annex.js";

// Read the approach side of each opening from the same walls used by the map.
const exits = new Map([
  ["转运厅", ["维修车间", "收货库"]],
  ["维修车间", ["装配间"]],
  ["收货库", ["装配间"]],
  ["装配间", ["联络廊"]],
]);

export function egressMounts() {
  const mounts = [];
  for (const wall of PARTITIONS.filter(w => w.lintel)) {
    const along = (wall.lo + wall.hi) / 2;
    const x = wall.axis === "x" ? wall.at : along;
    const z = wall.axis === "z" ? wall.at : along;
    for (const side of [-1, 1]) {
      const nx = wall.axis === "x" ? side : 0;
      const nz = wall.axis === "z" ? side : 0;
      const from = areaName(x + 0.35 * nx, z + 0.35 * nz);
      const to = areaName(x - 0.35 * nx, z - 0.35 * nz);
      if (exits.get(from)?.includes(to)) mounts.push({ x, z, nx, nz, from, to });
    }
  }
  return mounts;
}

function letteredGlass() {
  const pane = document.createElement("canvas");
  pane.width = 768;
  pane.height = 208;
  const g = pane.getContext("2d");
  const glass = g.createLinearGradient(0, 0, 0, 208);
  glass.addColorStop(0, "#344c43");
  glass.addColorStop(0.5, "#506f5b");
  glass.addColorStop(1, "#344d43");
  g.fillStyle = glass;
  g.fillRect(0, 0, 768, 208);
  g.strokeStyle = "#9fab94";
  g.lineWidth = 3;
  g.strokeRect(13, 12, 742, 184);
  g.fillStyle = "#e4ebcb";
  g.beginPath();
  g.moveTo(40, 105);
  g.lineTo(100, 45);
  g.lineTo(160, 105);
  g.lineTo(141, 124);
  g.lineTo(115, 98);
  g.lineTo(115, 164);
  g.lineTo(86, 164);
  g.lineTo(86, 98);
  g.lineTo(60, 124);
  g.closePath();
  g.fill();
  g.font = "bold 100px sans-serif";
  g.fillText("FREIGHT LIFT", 201, 121, 530);
  g.font = "bold 34px monospace";
  g.fillText("EVACUATION ROUTE", 209, 171);
  for (const x of [24, 744]) {
    for (const y of [23, 185]) {
      g.fillStyle = "#43483e";
      g.fillRect(x - 4, y - 3, 8, 6);
      g.fillStyle = "#9f9f87";
      g.fillRect(x - 3, y - 1, 6, 2);
    }
  }
  const map = new T.CanvasTexture(pane);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

export function mountEgressSigns(root) {
  const mounts = egressMounts();
  const map = letteredGlass();
  const face = new T.MeshStandardMaterial({
    map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0,
    roughness: 0.55, metalness: 0.08,
  });
  const plates = new T.InstancedMesh(new T.PlaneGeometry(1.55, 0.42), face, mounts.length);
  const frames = new T.InstancedMesh(new T.BoxGeometry(1.62, 0.49, 0.085),
    new T.MeshStandardMaterial({ color: 0x343a35, metalness: 0.48, roughness: 0.64 }), mounts.length);
  plates.name = "Freight lift exit lights";
  const pose = new T.Matrix4();
  mounts.forEach(({ x, z, nx, nz }, index) => {
    pose.makeRotationY(Math.atan2(nx, nz));
    pose.setPosition(x + nx * 0.155, 3.04, z + nz * 0.155);
    frames.setMatrixAt(index, pose);
    pose.setPosition(x + nx * 0.199, 3.04, z + nz * 0.199);
    plates.setMatrixAt(index, pose);
  });
  root.add(frames, plates);
  return stage => { face.emissiveIntensity = stage === "egress" ? 1.65 : 0; };
}
