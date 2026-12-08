// Vertical Slice: 1 Tight Institutional Corridor + 1 Concrete/Metal Staircase + 1 Hyper-Detailed Side Room.
// Box coordinates are centres. Interactive fixtures use standing floor height.
export const RISE = 2.94;
export const CLEAR_HEIGHT = 2.75;
export const VERTICAL_SLICE_BOUNDS = {
  minX: -5.2,
  maxX: 5.5,
  minZ: -6.05,
  maxZ: 5.3,
  rise: RISE,
  clearHeight: CLEAR_HEIGHT,
  footprintWidth: 10.7,
  footprintDepth: 11.35,
};

export const START = { x: 0.98, y: 0, z: 4.75 };
export const STAIRS = { minX: 3.15, maxX: 5.4, near: 3.0, far: -3.0, rise: RISE, steps: 18 };
export const DOOR = { x: 1.37, y: 0, z: -1.6, w: 1.24, h: 2.18, d: 0.12 };
export const FIRE_DOOR_ANGLES = { closed: 0, ajar: -.62, open: -Math.PI * .52 };
export const HURDLE = { x: 0.52, y: 0, z: 3.1, w: 1.48, h: 0.38, d: 0.32 };
export const RADIO = { x: -4.65, y: RISE, z: 4.9 };

export const SIDE_ROOM_DOOR = {
  id: "side-room-door",
  x: -0.1,
  y: 0,
  z: 0.48,
  w: 1.24,
  h: 2.18,
  d: 0.12,
  state: "ajar",
  openAngle: 0.96,
  peekGapMeters: 0.22,
};

export const SIDE_ROOM_WINDOW = {
  id: "side-room-window",
  x: -0.1,
  y: 1.65,
  z: -0.7,
  w: 0.14,
  h: 1.0,
  d: 0.7,
  sill: 1.15,
  head: 2.15,
};

export const LOCKED_UPPER_DOOR = {
  id: "locked-upper-door",
  x: -2.05,
  y: RISE,
  z: -2.15,
  w: 1.24,
  h: 2.18,
  d: 0.12,
  state: "closed",
  locked: true,
};

export const BREAKER_PANEL = {
  id: "breaker-panel",
  x: -1.65,
  y: 1.46,
  z: -1.52,
  roomId: "duty_records_room",
  yaw: 0,
};

export const CORRIDOR_CART = {
  id: "corridor-utility-cart",
  x: 1.61,
  y: 0,
  z: 0.18,
  w: 0.48,
  h: 0.88,
  d: 0.86,
  yaw: 0.08,
  surface: "metal",
  friction: 0.34,
};

export const SURFACE_MATERIALS = {
  concrete: { friction: 0.86, footstepKind: "concrete", acousticAbsorption: 0.12 },
  linoleum: { friction: 0.68, footstepKind: "concrete", acousticAbsorption: 0.18 },
  tile: { friction: 0.62, footstepKind: "concrete", acousticAbsorption: 0.14 },
  metal: { friction: 0.48, footstepKind: "metal", acousticAbsorption: 0.08 },
  wood: { friction: 0.78, footstepKind: "timber", acousticAbsorption: 0.32 },
  debris: { friction: 0.56, footstepKind: "debris", acousticAbsorption: 0.38 },
};

const box = (id, kind, x, y, z, w, h, d, extra = {}) => ({
  id,
  kind,
  x,
  y,
  z,
  w,
  h,
  d,
  ...extra,
});
const horizontal = (id, a, b, z, base = 0, h = RISE, surface = "concrete") =>
  box(id, "wall", (a + b) / 2, base + h / 2, z, b - a, h, 0.14, {
    surface,
    friction: SURFACE_MATERIALS[surface].friction,
  });
const vertical = (id, x, a, b, base = 0, h = RISE, surface = "concrete") =>
  box(id, "wall", x, base + h / 2, (a + b) / 2, 0.14, h, b - a, {
    surface,
    friction: SURFACE_MATERIALS[surface].friction,
  });

export const WALLS = [
  // Compact outer architectural shell (10.7m x 11.35m)
  horizontal("facade-south", -5.2, 5.5, 5.3, 0, RISE * 2),
  horizontal("facade-north", -5.2, 5.5, -6.05, 0, RISE * 2),
  vertical("facade-west", -5.2, -6.05, 5.3, 0, RISE * 2),
  vertical("facade-east", 5.5, -6.05, 5.3, 0, RISE * 2),

  // 1F Main Institutional Corridor (x in [-0.10, 2.04], width 2.14m) vs Side Room (x in [-5.20, -0.10])
  vertical("corridor-west-south", -0.1, 1.1, 5.3),
  vertical("side-room-lintel", -0.1, -0.14, 1.1, SIDE_ROOM_DOOR.h, RISE - SIDE_ROOM_DOOR.h),
  vertical("corridor-west-mid", -0.1, -0.35, -0.14),
  vertical("side-window-sill", -0.1, -1.05, -0.35, 0, SIDE_ROOM_WINDOW.sill),
  vertical("side-window-head", -0.1, -1.05, -0.35, SIDE_ROOM_WINDOW.head, RISE - SIDE_ROOM_WINDOW.head),
  vertical("corridor-west-north", -0.1, -1.6, -1.05),
  // Seals off unused southwest quadrant so 1F has ZERO empty entry/laundry sprawl
  horizontal("side-room-south", -5.2, -0.1, 2.85),

  // Fire partition & Heavy Steel Fire Door opening (z = -1.60, DOOR spans [0.75, 1.99])
  horizontal("fire-wall", -5.2, 0.75, -1.6),
  horizontal("fire-lintel", 0.75, 1.99, -1.6, DOOR.h, RISE - DOOR.h),

  // East corridor partition -> Stairwell Return Passage (x in [1.99, 3.15], 1.16m wide)
  vertical("return-wall", 1.99, -1.6, 5.3),
  // Seals west side of North Fire Vestibule (keeps x in [-1.25, 3.15], z in [-6.05, -1.60])
  vertical("vestibule-west", -1.25, -6.05, -1.6),

  // Concrete Staircase spine & stairwell seals
  vertical("stair-spine", 3.15, -3.0, 3.0),
  vertical("stair-north-seal", 3.15, -6.05, -3.0),
  vertical("landing-rail", 3.15, -3.0, 3.0, RISE, 1.05),
  horizontal("landing-end", 3.15, 5.5, 3.0, RISE, 1.05),

  // 2F Compact Upper Landing & Overhead Maintenance Gallery (seals unused east/center 2F rooms)
  horizontal("upper-night-west", -2.05, 0.7, -3.3, RISE),
  horizontal("upper-night-east", 2.12, 3.15, -3.3, RISE),
  vertical("upper-gallery-east", -2.05, -3.3, 5.3, RISE),
  // Short stub separating upper stair landing from maintenance gallery alcove
  horizontal("upper-radio-stub", -5.2, -3.55, 2.95, RISE),
];

export const FLOORS = [
  box("tile-bottom", "floor", 0.15, -0.1, -0.375, 10.7, 0.2, 11.35, {
    surface: "linoleum",
    friction: SURFACE_MATERIALS.linoleum.friction,
  }),
  // Full overhead acoustic slab above 1F corridor & side room (grounds upstairs footsteps & pipe creaks)
  box("upper-west", "floor", (-5.2 + 3.15) / 2, RISE - 0.095, -0.375, 8.35, 0.19, 11.35, {
    surface: "wood",
    friction: SURFACE_MATERIALS.wood.friction,
  }),
  box("upper-north", "floor", 4.325, RISE - 0.095, -4.525, 2.35, 0.19, 3.05, {
    surface: "concrete",
    friction: SURFACE_MATERIALS.concrete.friction,
  }),
  box("upper-south", "floor", 4.325, RISE - 0.095, 4.15, 2.35, 0.19, 2.3, {
    surface: "concrete",
    friction: SURFACE_MATERIALS.concrete.friction,
  }),
  box("ceiling", "ceiling", 0.15, 2 * RISE + 0.08, -0.375, 10.7, 0.16, 11.35, {
    surface: "concrete",
    friction: SURFACE_MATERIALS.concrete.friction,
  }),
];

const furniture = (id, kind, x, z, w, h, d, upper = false, surface = "metal") =>
  box(id, kind, x, h / 2 + (upper ? RISE : 0), z, w, h, d, {
    surface,
    friction: SURFACE_MATERIALS[surface].friction,
  });

export const FURNITURE = [
  // Main Corridor: battered stainless utility cart (Blender 5.2 hero prop)
  furniture(
    CORRIDOR_CART.id,
    "cart",
    CORRIDOR_CART.x,
    CORRIDOR_CART.z,
    CORRIDOR_CART.w,
    CORRIDOR_CART.h,
    CORRIDOR_CART.d,
    false,
    "metal",
  ),
  // 1F Hyper-Detailed Side Room (Night-Duty Control & Records Room: x in [-5.20, -0.10], z in [-1.60, 2.85])
  furniture("duty-west-counter", "counter", -4.78, -0.45, 0.72, 0.92, 1.56, false, "metal"),
  furniture("duty-records-desk", "table", -2.35, 0.78, 1.32, 0.78, 0.72, false, "wood"),
  furniture("duty-south-rack-west", "rack", -3.85, 2.5, 1.5, 1.92, 0.48, false, "metal"),
  furniture("duty-south-rack-east", "rack", -1.65, 2.5, 1.45, 1.92, 0.48, false, "metal"),
  furniture("duty-north-cabinet", "cabinet", -4.65, -1.2, 0.92, 1.72, 0.56, false, "metal"),
  // 1F North Vestibule & Stair Base grounded utility props
  furniture("vestibule-locker", "cabinet", -0.88, -5.6, 0.62, 1.82, 0.62, false, "metal"),
  furniture("stair-base-locker", "cabinet", 4.98, 4.82, 0.68, 1.78, 0.64, false, "metal"),
  // 2F Upper Landing & Overhead Maintenance Gallery
  furniture("up-linen", "cabinet", -4.52, -5.6, 1.15, 1.74, 0.62, true, "metal"),
  furniture("up-archive-rack", "cabinet", -4.74, -2.0, 0.88, 1.82, 2.08, true, "metal"),
  furniture("up-equipment-rack", "cabinet", -4.76, 1.1, 0.78, 1.72, 1.75, true, "metal"),
  furniture("up-desk", "table", -4.82, 4.45, 0.62, 0.83, 1.32, true, "wood"),
];

export const ROOM_ZONES = [
  {
    id: "corridor_entry",
    label: "1F · Corridor Entry",
    labelZh: "一层 · 走廊入口",
    floor: 0,
    bounds: { minX: -0.1, maxX: 2.04, minZ: 3.1, maxZ: 5.05 },
    ceilingHeight: CLEAR_HEIGHT,
    surface: "tile",
    friction: SURFACE_MATERIALS.tile.friction,
    acousticPreset: "corridor",
    tags: ["entry", "sightline"],
  },
  {
    id: "corridor_main",
    label: "1F · Service Corridor",
    labelZh: "一层 · 检修走廊",
    floor: 0,
    bounds: { minX: -0.1, maxX: 2.04, minZ: -1.6, maxZ: 3.1 },
    ceilingHeight: CLEAR_HEIGHT,
    surface: "linoleum",
    friction: SURFACE_MATERIALS.linoleum.friction,
    acousticPreset: "corridor",
    tags: ["corridor", "under_upstairs_threat"],
  },
  {
    id: "duty_records_room",
    label: "1F · Night-Duty Utility & Records Room",
    labelZh: "一层 · 夜间值班档案室",
    floor: 0,
    bounds: { minX: -5.2, maxX: -0.1, minZ: -1.6, maxZ: 2.85 },
    ceilingHeight: CLEAR_HEIGHT,
    surface: "tile",
    friction: SURFACE_MATERIALS.tile.friction,
    acousticPreset: "plaster",
    tags: ["side_room", "breaker_panel", "medkit", "cover_loop", "under_upstairs_threat"],
  },
  {
    id: "north_vestibule",
    label: "1F · North Fire Vestibule",
    labelZh: "一层 · 北侧防火门厅",
    floor: 0,
    bounds: { minX: -1.25, maxX: 3.15, minZ: -5.4, maxZ: -1.6 },
    ceilingHeight: CLEAR_HEIGHT,
    surface: "concrete",
    friction: SURFACE_MATERIALS.concrete.friction,
    acousticPreset: "corridor",
    tags: ["ambush_zone", "under_upstairs_threat"],
  },
  {
    id: "stairwell_return",
    label: "1F · Stairwell Access Passage",
    labelZh: "一层 · 楼梯通道",
    floor: 0,
    bounds: { minX: 2.04, maxX: 3.15, minZ: -1.6, maxZ: 5.05 },
    ceilingHeight: CLEAR_HEIGHT,
    surface: "concrete",
    friction: SURFACE_MATERIALS.concrete.friction,
    acousticPreset: "stair",
    tags: ["corridor", "stair_approach"],
  },
  {
    id: "stairwell",
    label: "East Concrete Staircase",
    labelZh: "东侧楼梯",
    floor: 0.5,
    bounds: { minX: 3.15, maxX: 5.3, minZ: -3.0, maxZ: 5.05 },
    ceilingHeight: RISE * 2,
    surface: "metal",
    friction: SURFACE_MATERIALS.metal.friction,
    acousticPreset: "stair",
    tags: ["stairwell", "vertical_shaft"],
  },
  {
    id: "upper_landing",
    label: "2F · Upper Stair Landing",
    labelZh: "二层 · 楼梯平台",
    floor: 1,
    bounds: { minX: -2.05, maxX: 5.3, minZ: -5.4, maxZ: -3.0 },
    ceilingHeight: CLEAR_HEIGHT,
    surface: "concrete",
    friction: SURFACE_MATERIALS.concrete.friction,
    acousticPreset: "stair",
    tags: ["upstairs_threat", "locked_door"],
  },
  {
    id: "upper_duty_gallery",
    label: "2F · Overhead Maintenance Gallery & Radio",
    labelZh: "二层 · 值班室",
    floor: 1,
    bounds: { minX: -5.2, maxX: -2.05, minZ: -5.4, maxZ: 5.05 },
    ceilingHeight: CLEAR_HEIGHT,
    surface: "wood",
    friction: SURFACE_MATERIALS.wood.friction,
    acousticPreset: "timber",
    tags: ["upstairs_threat", "radio_objective"],
  },
];

export const DOORWAY_PORTALS = [
  {
    id: "fire-door",
    kind: "fire_door",
    x: DOOR.x,
    y: DOOR.y,
    z: DOOR.z,
    w: DOOR.w,
    h: DOOR.h,
    d: DOOR.d,
    axis: "z",
    defaultState: "closed",
    peekGapMeters: 0.18,
    connects: ["corridor_main", "north_vestibule"],
    surface: "metal",
  },
  {
    id: "side-room-door",
    kind: "ajar_door",
    x: SIDE_ROOM_DOOR.x,
    y: SIDE_ROOM_DOOR.y,
    z: SIDE_ROOM_DOOR.z,
    w: SIDE_ROOM_DOOR.w,
    h: SIDE_ROOM_DOOR.h,
    d: SIDE_ROOM_DOOR.d,
    axis: "x",
    defaultState: "ajar",
    peekGapMeters: SIDE_ROOM_DOOR.peekGapMeters,
    connects: ["corridor_main", "duty_records_room"],
    surface: "metal",
  },
  {
    id: "stairwell-entry",
    kind: "open_arch",
    x: 3.15,
    y: 0,
    z: 4.02,
    w: 0.14,
    h: CLEAR_HEIGHT,
    d: 2.0,
    axis: "x",
    defaultState: "open",
    peekGapMeters: 2.0,
    connects: ["stairwell_return", "stairwell"],
    surface: "concrete",
  },
  {
    id: "upper-stair-landing",
    kind: "open_arch",
    x: 3.15,
    y: RISE,
    z: -4.2,
    w: 0.14,
    h: CLEAR_HEIGHT,
    d: 2.2,
    axis: "x",
    defaultState: "open",
    peekGapMeters: 2.2,
    connects: ["stairwell", "upper_landing"],
    surface: "concrete",
  },
  {
    id: "locked-upper-door",
    kind: "locked_fire_door",
    x: LOCKED_UPPER_DOOR.x,
    y: LOCKED_UPPER_DOOR.y,
    z: LOCKED_UPPER_DOOR.z,
    w: LOCKED_UPPER_DOOR.w,
    h: LOCKED_UPPER_DOOR.h,
    d: LOCKED_UPPER_DOOR.d,
    axis: "x",
    defaultState: "closed",
    locked: true,
    peekGapMeters: 0,
    connects: ["upper_duty_gallery", "sealed_upper_wing"],
    surface: "metal",
  },
];

export const UPSTAIRS_THREAT_ZONE = {
  id: "upstairsThreatZone",
  // Sync bounds in ROOM_ZONES & UPSTAIRS_THREAT_ZONE
  minX: -5.2,
  maxX: 5.5,
  minZ: -6.05,
  maxZ: 5.3,
  floorY: RISE,
  slabThickness: 0.19,
  surface: "wood",
  acousticOcclusion: 0.72,
  lowpassHz: 730,
  hotspots: [
    { id: "over-corridor-mid", x: 0.95, y: RISE, z: 0.8, cue: "footstep_thud" },
    { id: "over-side-room", x: -2.6, y: RISE, z: 0.2, cue: "pipe_creak" },
    { id: "upper-landing-door", x: -2.05, y: RISE, z: -2.15, cue: "locked_door_rattle" },
    { id: "stairwell-top", x: 3.77, y: RISE, z: -3.72, cue: "stair_scrape" },
  ],
};

// Debris / plaster flake footprints for accurate surface/friction queries
export const DEBRIS_PATCHES = [
  { x: -2.1, y: 0, z: -1.32, rx: 1.4, rz: 0.36 },
  { x: 0.45, y: 0, z: 2.8, rx: 0.55, rz: 0.35 },
  { x: 2.6, y: 0, z: 2.4, rx: 0.42, rz: 0.85 },
  { x: 4.1, y: RISE, z: -3.65, rx: 0.85, rz: 0.35 },
  { x: -3.2, y: RISE, z: -1.6, rx: 0.65, rz: 0.45 },
];

export function portalState(id, doorOpen = false) {
  const portal = DOORWAY_PORTALS.find((p) => p.id === id);
  if (!portal) return "closed";
  if (portal.id === "fire-door") return doorOpen ? "open" : "closed";
  return portal.defaultState;
}

export function roomZoneAt(pos) {
  const x = pos.x ?? 0;
  const y = pos.y ?? 0;
  const z = pos.z ?? 0;
  if (x >= STAIRS.minX && z >= STAIRS.far && z <= STAIRS.near) {
    return ROOM_ZONES.find((r) => r.id === "stairwell");
  }
  const upper = y > RISE * 0.5;
  for (const zone of ROOM_ZONES) {
    if (upper && zone.floor < 1) continue;
    if (!upper && zone.floor >= 1) continue;
    const b = zone.bounds;
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) return zone;
  }
  return ROOM_ZONES[upper ? ROOM_ZONES.length - 1 : 1];
}

export function surfaceAt(pos) {
  const x = pos.x ?? 0;
  const y = pos.y ?? 0;
  const z = pos.z ?? 0;
  const zone = roomZoneAt(pos);
  for (const patch of DEBRIS_PATCHES) {
    if (Math.abs(y - patch.y) < 0.35) {
      const nx = (x - patch.x) / patch.rx;
      const nz = (z - patch.z) / patch.rz;
      if (nx * nx + nz * nz <= 1) {
        return { surface: "debris", ...SURFACE_MATERIALS.debris, roomId: zone.id };
      }
    }
  }
  const mat = SURFACE_MATERIALS[zone.surface] ?? SURFACE_MATERIALS.concrete;
  return { surface: zone.surface, ...mat, roomId: zone.id };
}

export function frictionAt(pos) {
  return surfaceAt(pos).friction;
}

export function isUnderUpstairsThreat(pos) {
  const y = pos.y ?? 0;
  if (y >= RISE * 0.5) return false;
  const x = pos.x ?? 0;
  const z = pos.z ?? 0;
  const u = UPSTAIRS_THREAT_ZONE;
  return x >= u.minX && x <= u.maxX && z >= u.minZ && z <= u.maxZ && !(x >= STAIRS.minX && z >= STAIRS.far && z <= STAIRS.near);
}

function spawn(x, z, stage, upper = false, ambush) {
  const position = { x, y: upper ? RISE : 0, z };
  const lookAt =
    ambush === "door"
      ? { x: 1.44, z: -2.04 }
      : ambush === "stair"
        ? { x: 3.77, z: -3.72 }
        : stage === 0
          ? START
          : stage === 1
            ? DOOR
            : stage === 2
              ? { x: 4.2, z: -3.2 }
              : { x: -3.2, z: -3.2 };
  return { ...position, stage, ambush, name: houseArea(position), yaw: Math.atan2(lookAt.x - x, lookAt.z - z) };
}

export const SPAWNS = [
  // Stage 0: Side Room (2) + Main Corridor (1)
  spawn(-4.1, 1.55, 0),
  spawn(-2.82, -0.7, 0),
  spawn(1.39, 1.72, 0),
  // Stage 1: North Fire Vestibule (2 incl. fire-door ambush) + Stairwell Base (1)
  spawn(-0.55, -3.55, 1),
  spawn(0.06, -2.05, 1, false, "door"),
  spawn(4.15, 4.1, 1),
  // Stage 2: 2F Upper Landing (2 incl. stair ambush)
  spawn(-0.85, -4.35, 2, true),
  spawn(2.35, -3.72, 2, true, "stair"),
  // Stage 3: 2F Overhead Maintenance Gallery & Radio Alcove (3)
  spawn(-3.35, -1.25, 3, true),
  spawn(-3.15, 1.35, 3, true),
  spawn(-3.65, 3.85, 3, true),
];

export function houseFloor(x, z, previousY = 0) {
  if (x >= STAIRS.minX && z >= STAIRS.far && z <= STAIRS.near) {
    return (RISE * (STAIRS.near - z)) / (STAIRS.near - STAIRS.far);
  }
  return previousY > RISE / 2 ? RISE : 0;
}

export function nearHouse(pos, target, radius = 1.45) {
  return Math.abs((pos.y ?? 0) - target.y) < 0.62 && Math.hypot(pos.x - target.x, pos.z - target.z) < radius;
}

// Preserves canonical Chinese identifiers translated by src/hud-english.js & quarters-language.test.mjs
export function houseArea(pos) {
  const { x, y, z } = pos;
  if (x >= STAIRS.minX && z >= STAIRS.far && z <= STAIRS.near) return "东侧楼梯";
  if (y > RISE / 2) return z > 2.95 ? "二层 · 值班室" : z < -3.3 ? "二层 · 布草间" : "二层 · 宿舍";
  if (z < -1.6) return "一层 · 备餐间";
  if (x > 2.04) return "一层 · 后梯入口";
  if (z > 3.8) return "一层 · 门厅";
  return "一层 · 公共休息室";
}

const obstacles = [...WALLS, ...FURNITURE];
const cover = box("hurdle", "hurdle", HURDLE.x, HURDLE.h / 2, HURDLE.z, HURDLE.w, HURDLE.h, HURDLE.d);
const door = box("fire-door", "door", DOOR.x, DOOR.h / 2, DOOR.z, DOOR.w, DOOR.h, DOOR.d);
const radius = 0.22;

function overlaps(b, x, y, z, jump) {
  // A crouched actor and a standing actor share the same shoulder clearance.
  if (b.y + b.h / 2 <= y + jump + 0.005 || b.y - b.h / 2 >= y + jump + 1.73) return false;
  const dx = Math.max(0, Math.abs(x - b.x) - b.w / 2);
  const dz = Math.max(0, Math.abs(z - b.z) - b.d / 2);
  return dx * dx + dz * dz < radius * radius;
}

function standable(x, y, z, doorOpen, jump, doorAngle = doorOpen ? FIRE_DOOR_ANGLES.open : 0) {
  if (
    x < VERTICAL_SLICE_BOUNDS.minX + radius ||
    x > VERTICAL_SLICE_BOUNDS.maxX - radius ||
    z < VERTICAL_SLICE_BOUNDS.minZ + radius ||
    z > VERTICAL_SLICE_BOUNDS.maxZ - radius
  )
    return false;
  if (!doorOpen && overlaps(door, x, y, z, jump)) return false;
  if (doorAngle && Math.abs(z - DOOR.z) < DOOR.w + radius &&
      Math.abs(x - DOOR.x) < DOOR.w + radius) {
    const hingeX = DOOR.x + DOOR.w / 2;
    const dx = x - hingeX, dz = z - DOOR.z;
    const cos = Math.cos(doorAngle), sin = Math.sin(doorAngle);
    if (overlaps(door, hingeX + dx * cos - dz * sin, y, DOOR.z + dx * sin + dz * cos, jump))
      return false;
  }
  if (overlaps(cover, x, y, z, jump)) return false;
  return !obstacles.some((b) => overlaps(b, x, y, z, 0) || (jump > 0 && overlaps(b, x, y, z, jump)));
}

function advance(pos, x, z, { doorOpen = false, doorAngle, jump = 0, units = [] }) {
  const y = houseFloor(x, z, pos.y);
  if (Math.abs(y - (pos.y ?? 0)) > 0.18 || !standable(x, y, z, doorOpen, jump, doorAngle)) return false;
  if (
    units.some(
      (u) =>
        u.hp > 0 &&
        u.root.visible !== false &&
        Math.abs(u.root.position.y - y) < 1.4 &&
        Math.hypot(x - u.root.position.x, z - u.root.position.z) < 0.44,
    )
  )
    return false;
  pos.x = x;
  pos.z = z;
  pos.y = y;
  return true;
}

export function moveHouse(pos, dx, dz, options = {}) {
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.075));
  for (let i = 0; i < steps; i++) {
    if (dx) advance(pos, pos.x + dx / steps, pos.z, options);
    if (dz) advance(pos, pos.x, pos.z + dz / steps, options);
  }
  return pos;
}

// Reuse a small reverse flow field for everyone chasing the same doorway.
const spacing = 0.4;
const graphs = new Map();
const key = (i, j) => i + ":" + j;

function connected(a, b, doorOpen) {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const steps = Math.max(1, Math.ceil(length / 0.1));
  let y = a.y;
  for (let n = 1; n <= steps; n++) {
    const t = n / steps;
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const next = houseFloor(x, z, y);
    if (Math.abs(next - y) > 0.18 || !standable(x, next, z, doorOpen, 0)) return false;
    y = next;
  }
  return Math.abs(y - b.y) < 0.18;
}

function buildGraph(doorOpen) {
  const cells = new Map();
  const nodes = [];
  for (let i = -13; i <= 13; i++) {
    for (let j = -14; j <= 13; j++) {
      const x = i * spacing;
      const z = j * spacing;
      const heights = new Set([houseFloor(x, z, 0), houseFloor(x, z, RISE)]);
      for (const y of heights) {
        if (!standable(x, y, z, doorOpen, 0)) continue;
        const node = { x, y, z, i, j, index: nodes.length, edges: [] };
        const k = key(i, j);
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(node);
        nodes.push(node);
        for (const [di, dj] of [
          [0, -1],
          [-1, 0],
        ]) {
          for (const other of cells.get(key(i + di, j + dj)) ?? []) {
            if (Math.abs(other.y - y) > 0.27 || !connected(node, other, doorOpen)) continue;
            node.edges.push(other.index);
            other.edges.push(node.index);
          }
        }
      }
    }
  }
  return { cells, nodes, fields: new Map() };
}

function anchor(pos, graph, doorOpen) {
  const i = Math.round(pos.x / spacing);
  const j = Math.round(pos.z / spacing);
  let nearest = null;
  let best = Infinity;
  for (const di of [0, -1, 1]) {
    for (const dj of [0, -1, 1]) {
      for (const point of graph.cells.get(key(i + di, j + dj)) ?? []) {
        const dist = (point.x - pos.x) ** 2 + (point.y - pos.y) ** 2 + (point.z - pos.z) ** 2;
        if (dist < best && Math.abs(point.y - pos.y) < 0.38 && connected(pos, point, doorOpen)) {
          best = dist;
          nearest = point;
        }
      }
    }
  }
  return nearest;
}

function reverseField(graph, target) {
  if (graph.fields.has(target.index)) return graph.fields.get(target.index);
  const toward = new Int32Array(graph.nodes.length).fill(-1);
  const queue = [target.index];
  toward[target.index] = target.index;
  for (let i = 0; i < queue.length; i++) {
    for (const neighbor of graph.nodes[queue[i]].edges) {
      if (toward[neighbor] >= 0) continue;
      toward[neighbor] = queue[i];
      queue.push(neighbor);
    }
  }
  graph.fields.set(target.index, toward);
  if (graph.fields.size > 10) graph.fields.delete(graph.fields.keys().next().value);
  return toward;
}

function roundJamb(graph, from, here, next, doorOpen) {
  let detour = here;
  let shortest = Infinity;
  for (const index of here.edges) {
    const p = graph.nodes[index];
    if (p === next || !connected(from, p, doorOpen) || !connected(p, next, doorOpen)) continue;
    const length = Math.hypot(p.x - from.x, p.z - from.z) + Math.hypot(next.x - p.x, next.z - p.z);
    if (length < shortest) {
      shortest = length;
      detour = p;
    }
  }
  return detour;
}

function graphForDoor(doorOpen) {
  if (!graphs.has(doorOpen)) graphs.set(doorOpen, buildGraph(doorOpen));
  return graphs.get(doorOpen);
}

export function prepareHouseRoutes() {
  graphForDoor(false);
  graphForDoor(true);
}

export function houseNext(from, to, doorOpen = false) {
  if (Math.hypot(from.x - to.x, from.z - to.z) < 2.3 && connected(from, to, doorOpen)) return to;
  const graph = graphForDoor(doorOpen);
  const here = anchor(from, graph, doorOpen);
  const target = anchor(to, graph, doorOpen);
  if (!here || !target) return null;
  const toward = reverseField(graph, target);
  let cursor = toward[here.index];
  if (cursor < 0) return null;
  let waypoint = here;
  for (let i = 0; i < 5; i++) {
    const point = graph.nodes[cursor];
    if (!connected(from, point, doorOpen)) {
      if (i === 0 && Math.hypot(from.x - here.x, from.z - here.z) < 0.19) {
        return roundJamb(graph, from, here, point, doorOpen);
      }
      break;
    }
    waypoint = point;
    if (cursor === target.index) return connected(from, to, doorOpen) ? to : waypoint;
    cursor = toward[cursor];
  }
  return waypoint;
}

export function onHurdle(pos) {
  return overlaps(cover, pos.x, 0, pos.z, 0) && pos.y < 0.01;
}

const overhead = [...FLOORS, ...WALLS];
export function jumpClearance(pos, eyeHeight) {
  let gap = Infinity;
  for (const box of overhead) {
    const underside = box.y - box.h / 2;
    if (
      underside <= pos.y + 0.05 ||
      Math.abs(pos.x - box.x) > box.w / 2 + 0.18 ||
      Math.abs(pos.z - box.z) > box.d / 2 + 0.18
    )
      continue;
    gap = Math.min(gap, underside - pos.y - eyeHeight - 0.13);
  }
  return Math.max(0, gap);
}
