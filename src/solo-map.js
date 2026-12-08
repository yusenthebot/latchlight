import {
  DOOR,
  FLOORS,
  FURNITURE,
  RADIO,
  RISE,
  SIDE_ROOM_DOOR,
  STAIRS,
  VERTICAL_SLICE_BOUNDS,
  WALLS,
  houseArea,
} from "./solo-layout.js";
import { englishHud } from "./hud-english.js";

const roomLabels = [
  [
    [0.95, 4.35, 1, "走廊入口", "Corridor entry"],
    [-2.55, 0.65, -1, "夜间值班室", "Duty & records room"],
    [0.95, -3.55, -1, "北侧门厅", "North vestibule"],
    [4.25, 0.2, 1, "东侧楼梯", "East stairs"],
  ],
  [
    [-1.2, -4.4, -1, "二层平台", "Upper landing"],
    [-3.45, -0.4, -1, "上层走廊", "Overhead gallery"],
    [-3.85, 4.35, -1, "值班室", "Duty radio alcove"],
    [4.25, -2.1, 1, "东侧楼梯", "East stairs"],
  ],
];

export function drawHouseMap(canvas, player, yaw, doorOpen, en) {
  const ctx = canvas.getContext("2d"),
    w = canvas.width,
    h = canvas.height;
  ctx.fillStyle = "#101616";
  ctx.fillRect(0, 0, w, h);
  const upper = player.y >= RISE * 0.56,
    floor = upper ? RISE : 0;
  const spanX = VERTICAL_SLICE_BOUNDS.footprintWidth + 0.6;
  const spanZ = VERTICAL_SLICE_BOUNDS.footprintDepth + 0.6;
  const centerX = (VERTICAL_SLICE_BOUNDS.minX + VERTICAL_SLICE_BOUNDS.maxX) * 0.5;
  const centerZ = (VERTICAL_SLICE_BOUNDS.minZ + VERTICAL_SLICE_BOUNDS.maxZ) * 0.5;
  const scale = Math.min((h - 110) / spanZ, (w - 72) / spanX);
  const x = (n) => w * 0.5 + (n - centerX) * scale;
  const z = (n) => h * 0.51 + (n - centerZ) * scale;
  const rect = (block) =>
    ctx.fillRect(x(block.x - block.w / 2), z(block.z - block.d / 2), block.w * scale, block.d * scale);

  ctx.fillStyle = "#2f3a39";
  FLOORS.filter((b) => Math.abs(b.y + b.h / 2 - floor) < 0.2).forEach(rect);
  ctx.fillStyle = "#5c6a66";
  FURNITURE.filter((b) => Math.abs(b.y - b.h / 2 - floor) < 0.35).forEach(rect);
  ctx.fillStyle = "#b8bbb0";
  WALLS.filter((b) => b.y - b.h / 2 < floor + 1 && b.y + b.h / 2 > floor + 1).forEach(rect);

  // Stair treads
  ctx.strokeStyle = "#9a9c8f";
  ctx.lineWidth = 1;
  for (let i = 0; i < 14; i++) {
    const line = z(2.9 - i * 0.43);
    ctx.beginPath();
    ctx.moveTo(x(STAIRS.minX + 0.1), line);
    ctx.lineTo(x(STAIRS.maxX - 0.1), line);
    ctx.stroke();
  }

  // Highlight Fire Door & ajar Side Room Door state on 1F
  if (!upper) {
    ctx.strokeStyle = doorOpen ? "#77c7a5" : "#d98256";
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (doorOpen) {
      ctx.moveTo(x(DOOR.x + DOOR.w / 2), z(DOOR.z));
      ctx.lineTo(x(DOOR.x + DOOR.w / 2), z(DOOR.z - DOOR.w));
    } else {
      ctx.moveTo(x(DOOR.x - DOOR.w / 2), z(DOOR.z));
      ctx.lineTo(x(DOOR.x + DOOR.w / 2), z(DOOR.z));
    }
    ctx.stroke();

    // Ajar side-room door leaf
    ctx.strokeStyle = "#a5beb2";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x(SIDE_ROOM_DOOR.x), z(SIDE_ROOM_DOOR.z + SIDE_ROOM_DOOR.w / 2));
    ctx.lineTo(x(SIDE_ROOM_DOOR.x - 0.72), z(SIDE_ROOM_DOOR.z - 0.1));
    ctx.stroke();
  }

  if (w >= 500) {
    ctx.font = "14px system-ui";
    for (const [px, pz, side, zh, text] of roomLabels[Number(upper)]) {
      const edge = x(side < 0 ? VERTICAL_SLICE_BOUNDS.minX - 0.15 : VERTICAL_SLICE_BOUNDS.maxX + 0.15),
        lineY = z(pz);
      ctx.strokeStyle = "#74837b88";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(edge, lineY);
      ctx.lineTo(x(px), lineY);
      ctx.stroke();
      ctx.fillStyle = "#bcc7bc";
      ctx.textAlign = side < 0 ? "right" : "left";
      ctx.fillText(en ? text : zh, edge + 8 * side, lineY + 4, Math.max(38, w / 2 - (spanX * 0.5) * scale - 8));
    }
  }

  const goal = upper ? RADIO : doorOpen ? { x: (STAIRS.minX + STAIRS.maxX) / 2, z: STAIRS.near - 0.2 } : DOOR;
  ctx.fillStyle = "#efb67b";
  ctx.fillRect(x(goal.x) - 4, z(goal.z) - 4, 8, 8);
  ctx.save();
  ctx.translate(x(player.x), z(player.z));
  ctx.rotate(-yaw);
  ctx.fillStyle = "#83d0bb";
  ctx.beginPath();
  ctx.moveTo(0, -9);
  ctx.lineTo(6, 6);
  ctx.lineTo(-6, 6);
  ctx.fill();
  ctx.restore();

  ctx.font = "18px system-ui";
  ctx.fillStyle = "#e2e2d6";
  ctx.textAlign = "center";
  const place = houseArea(player);
  ctx.fillText(en ? englishHud(place) : place, w / 2, 27);
  ctx.font = "15px system-ui";
  ctx.fillStyle = "#efb67b";
  ctx.fillText(
    upper
      ? en
        ? "Objective · Duty room radio"
        : "目标 · 值班室电台"
      : doorOpen
        ? en
          ? "Objective · East stairs to 2F"
          : "目标 · 沿东侧楼梯上楼"
        : en
          ? "Objective · Fire door latch"
          : "目标 · 防火门门闩",
    w / 2,
    h - 14,
  );
}
