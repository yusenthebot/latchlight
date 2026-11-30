import { inYard, YARD_OFFSET } from "./yard.js";
import { GALLERY, ROLLER } from "./transfer-gallery.js";

// Fictional industrial annex. Every wall interval is shared by rendering and player collision.
export const BAYS = [
  ["装配间", 6, 16, -8, 7],
  ["维修车间", 16, 26, -8, 7],
  ["发电机房", 26, 36, -8, 7],
  ["收货库", 6, 16, -21, -8],
  ["转运厅", 16, 26, -21, -8],
  ["备件库", 26, 36, -21, -8],
];
// The glazed replacement sections face the north end of these two roof bays.
export function clearRoofZ(index, north, south) {
  if (index !== 1 && index !== 3) return null;
  return north + 1.45 + (south - north - 2.85) * 0.165;
}
export const bayLampColors = [0xffe2b9, 0xffe2b9, 0xffb87a, 0xffe2b9, 0xc0d9ef, 0xffe2b9];
export const BRIDGE = [-2, 12, 6, 10];
// Freight lift beyond the connecting corridor, with a recessed shared doorway.
export const LIFT = { x: 9.5, z: 11.9, left: 7.8, right: 11.2, front: 10, rear: 13.4 };
// Clear opening above the cabin's rear occupancy panel.
export const LIFT_WINDOW = { width: 2.26, bottom: 2.17, top: 2.82 };
export const aboardLift = p => p.hp > 0 && p.x > LIFT.left && p.x < LIFT.right &&
  p.z >= LIFT.front + 0.65 && p.z < LIFT.rear;
// This low southern annex joins the workshop and power bay around a shared pump skid.
export const PUMP_ROOM = {
  left: 19.5, right: 34, front: 7, rear: 13.1,
  doors: [[21.2, 23.45], [30.2, 32.45]],
  pad: { left: 23.45, right: 30.05, front: 9.28, rear: 10.95, height: 0.24 },
  stations: [25.06, 28.44],
};
// The cable shop occupies the old gap between the duty office and the link corridor.
export const CABLE_SHOP = {
  left: 2.14, right: 6, north: -1.30, south: 6,
  hallDoor: [.62, 2.62], assemblyDoor: [2.60, 4.35],
  lamp: {id:"cable-shop", x:4.18, y:2.87, z:.74, color:0xffd3a1},
  winder: { x: 4.25, z: -.58, halfWidth: .7515, halfDepth: .392 },
};
export const PARTITIONS = [];
function wall(axis, at, start, end, openings = []) {
  let from = start;
  for (const [lo, hi] of [...openings, [end, end]]) {
    if (lo > from)
      PARTITIONS.push({ axis, at, lo: from, hi: lo, lintel: false });
    if (hi > lo) PARTITIONS.push({ axis, at, lo, hi, lintel: true });
    from = hi;
  }
}
wall("x", 6, -21, 7, [[-5.15, -3.05], CABLE_SHOP.assemblyDoor]);
wall("x", 36, -21, 7);
wall("z", GALLERY.south, 6, 36, GALLERY.doors);
wall("x", GALLERY.left, GALLERY.north, GALLERY.south);
wall("x", GALLERY.right, GALLERY.north, GALLERY.south);
wall("z", GALLERY.north, GALLERY.left, GALLERY.right);
wall("z", 7, 6, 36, [[8.2, 10.8], ...PUMP_ROOM.doors]);
wall("x", PUMP_ROOM.left, PUMP_ROOM.front, PUMP_ROOM.rear);
wall("x", PUMP_ROOM.right, PUMP_ROOM.front, PUMP_ROOM.rear);
wall("z", PUMP_ROOM.rear, PUMP_ROOM.left, PUMP_ROOM.right);
wall("x", 16, -21, 7, [
  [-15.5, -12.6],
  [-4.9, -2.3],
]);
wall("x", 26, -21, 7, [
  [-18.3, -15.6],
  [-0.8, 1.8],
]);
wall("z", -8, 6, 36, [
  [9.8, 12.4],
  [19.6, 23.1],
  [29.1, 31.9],
]);
wall("z", LIFT.front, -2, 12, [[8.5, 10.5]]);
wall("x", LIFT.left, LIFT.front, LIFT.rear);
wall("x", LIFT.right, LIFT.front, LIFT.rear);
wall("z", LIFT.rear, LIFT.left, LIFT.right);
wall("x", -2, 6, 10);
wall("x", 12, 7, 10);
wall("z", 6, -2, 2, [[-1.0, 1.0]]);
wall("z", 6, 2, 6);
export function inAnnex(x, z) {
  return (
    (x > 2.28 && x < CABLE_SHOP.right + .30 && z > CABLE_SHOP.north && z < CABLE_SHOP.south) ||
    (x > 1.75 && x < 2.31 && z > CABLE_SHOP.hallDoor[0] && z < CABLE_SHOP.hallDoor[1]) ||
    (x > 6 && x < 36 && z > -21 && z < 7) ||
    (x > GALLERY.left && x < GALLERY.right && z > GALLERY.north && z <= GALLERY.south) ||
    (x > PUMP_ROOM.left && x < PUMP_ROOM.right && z >= PUMP_ROOM.front && z < PUMP_ROOM.rear) ||
    (x > -2 && x < 12 && z > 6 && z < 10) ||
    (x > LIFT.left && x < LIFT.right && z >= LIFT.front && z < LIFT.rear) ||
    (x > 5.8 && x < 6.35 && z > -5.15 && z < -3.05) ||
    (Math.abs(x) < 1 && z > 5.7 && z < 6.35)
  );
}
export function blocksAnnex(x, z, r) {
  const drum = CABLE_SHOP.winder;
  const axle = Math.max(0, Math.abs(x-drum.x)-drum.halfWidth);
  const base = Math.max(0, Math.abs(z-drum.z)-drum.halfDepth);
  if (axle*axle + base*base < r*r) return true;
  const dx = Math.max(ROLLER.left - x, 0, x - ROLLER.right);
  const dz = Math.max(Math.abs(z - ROLLER.z) - ROLLER.width / 2, 0);
  if (dx * dx + dz * dz < r * r) return true;
  const pad = PUMP_ROOM.pad;
  if (z > pad.front-r && z < pad.rear+r && x > pad.left-r && x < pad.right+r) {
    const dx = Math.max(pad.left-x, 0, x-pad.right);
    const dz = Math.max(pad.front-z, 0, z-pad.rear);
    if (dx*dx + dz*dz < r*r) return true;
  }
  for (const w of PARTITIONS) {
    if (w.lintel) continue;
    const across = w.axis === "x" ? x : z,
      along = w.axis === "x" ? z : x;
    if (
      Math.abs(across - w.at) < 0.11 + r &&
      along > w.lo - r &&
      along < w.hi + r
    )
      return true;
  }
  return false;
}
export function areaName(x, z) {
  if (inYard(x,z)) {
    if (z < -14.3 && x > YARD_OFFSET + 1 && x < YARD_OFFSET + 7) return "北侧集合门";
    if (z > 13.7 && Math.abs(x - YARD_OFFSET) < 2) return "编组场货梯";
    if (Math.abs(z) < 1.35 && x > YARD_OFFSET-6 && x < YARD_OFFSET+4) return "轨间横道";
    if (x < YARD_OFFSET-5.8) return "西侧高台";
    if (x > YARD_OFFSET+3.2 && z > -12 && z < 13.3) return "东装卸棚";
    return "夜班编组场";
  }
  if (x >= CABLE_SHOP.left && x < CABLE_SHOP.right && z > CABLE_SHOP.north && z < CABLE_SHOP.south) return "电缆检修间";
  if (x >= GALLERY.left && x <= GALLERY.right && z >= GALLERY.north && z < GALLERY.south)
    return "北侧检修廊";
  if (x >= PUMP_ROOM.left && x <= PUMP_ROOM.right && z > PUMP_ROOM.front && z <= PUMP_ROOM.rear)
    return "循环水泵房";
  if (x > LIFT.left && x < LIFT.right && z > LIFT.front) return "撤离货梯";
  const bay = BAYS.find(
    ([, x0, x1, z0, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1,
  );
  return (
    bay?.[0] ||
    (z >= 6
      ? "联络廊"
      : x > 2.15
        ? "值班室"
        : z < -14.2
          ? "楼梯间"
          : "一层走廊")
  );
}
const placements = [];
const prop = (model, x, z, height, yaw, radius, y = 0) =>
  placements.push({ model, x, z, height, yaw, radius, y });
for (const [i, [, l, r, n, s]] of BAYS.entries()) {
  prop("hanging_industrial_lamp", (l + r) / 2, (n + s) / 2, 0.77, 0, 0, 3.93);
  prop("worn_metal_rack", r - 1.15, s - 2.5, 1.98, Math.PI / 2, 1.02);
  prop("industrial_storage_cart", l + 1.35, n + (i === 4 ? 4.0 : 2.0), 1.22, i * 0.45, 0.68);
  prop("wooden_crate_01", l + 1.4, s - 2.15, 0.82, 0.13 * i, 0.54);
  prop("wooden_crate_01", l + 3.4, s - 2.1, 0.54, -0.07 * i, 0.48);
  prop("cardboard_box_01", l + 1.4, s - 2.15, 0.49, -0.12, 0.0, 0.82);
  prop("barrel_03", r - 1.35, n + 1.4, 0.91, 0.28 * i, 0.36);
  prop("barrel_03", r - 2.2, n + 1.55, 0.88, 0.73 * i, 0.36);
}
prop("portable_generator", 33, 4.3, 1.28, -0.5, 0.94);
prop("portable_generator", 29.1, -4.4, 1.34, 0.1, 0.94);
prop("mid_century_lounge_chair", 3.3, 6.8, 0.96, 0.5, 0.55);
// Freestanding equipment islands give the production floor different silhouettes.
prop("industrial_storage_cart", 13.8, 1.8, 1.26, -0.27, 0.7);
prop("wooden_crate_01", 18, -11.2, 0.9, -0.22, 0.8);
prop("cardboard_box_01", 18, -11.2, 0.62, 0.1, 0, 0.9);
// A scanned packing crate supports the transfer rollers. Every mode shares its footprint.
export const TRANSFER_BENCH = { x: 19.15, z: -20.26, height: 0.76 };
prop("wooden_crate_01", TRANSFER_BENCH.x, TRANSFER_BENCH.z, TRANSFER_BENCH.height, 0, 0.75);
prop("wooden_crate_01", 24, -18.4, 0.78, 0.09, 0.7);
prop("wooden_crate_01", 24, -18.4, 0.62, -0.05, 0, 0.78);
export const RECORDS_RACK = {x:33.6,z:-12,height:2.08,yaw:0};
prop("worn_metal_rack", RECORDS_RACK.x, RECORDS_RACK.z, RECORDS_RACK.height, RECORDS_RACK.yaw, 0.8);
prop("old_gas_mask", 33.5, -11.77, 0.75, 0.12, 0, 0.86);
prop("portable_generator", 24, -5.8, 1.07, 1.13, 0.8);
export const STORES_CART = { x: 8.7, z: -18.1, height: 1.32, yaw: 0.45 };
prop("industrial_storage_cart", STORES_CART.x, STORES_CART.z, STORES_CART.height, STORES_CART.yaw, 0.75);
prop("metal_toolbox", 1.69, -1.92, 0.31, -0.35, 0.2);
prop("metal_toolbox", 14.35, 4.3, 0.33, 0.78, 0.2);
// The open toolbox rests on the top deck measured on the scanned cart.
const cartHeight = 1.07;
prop("industrial_storage_cart", 24.7, -26.18, cartHeight, .06, .61);
prop("metal_toolbox", 24.52, -26.15, .35, -.15, 0, .9341 * cartHeight);
// Leave a turning pocket between the east end of the line and the returns rack.
const shelfHeight = 2.10;
prop("worn_metal_rack", 34.46, -23.98, shelfHeight, -Math.PI / 2, .54);
prop("cardboard_box_01", 34.42, -24.17, .34, 1.48, 0, .7422 * shelfHeight);
prop("cardboard_box_01", 34.48, -23.84, .39, 1.60, 0, .2265 * shelfHeight);
prop("barrel_03", 34.13, -25.43, .92, -.38, .34);
export const ANNEX_PROPS = placements;
export const UNITS = [
  { name: "走廊", x: 0.42, z: -9, dx: 0.7, dz: 0 },
  { name: "装配间", x: 10.8, z: -3.8, dx: 0.25, dz: 1.3 },
  { name: "维修车间", x: 20.6, z: -2.8, dx: 1.3, dz: 0.3 },
  { name: "发电机房", x: 30.5, z: -0.1, dx: 1.1, dz: 0.45 },
  { name: "收货库", x: 11.1, z: -14, dx: 0.96, dz: 0.8 },
  { name: "转运厅", x: 21.3, z: -14, dx: 1.55, dz: 0.2 },
  { name: "备件库", x: 31, z: -15.3, dx: 0.15, dz: 1.5 },
];
