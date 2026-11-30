import layout from "./yard-layout.json" with { type: "json" };

export const yardLayout = layout;
export const YARD_OFFSET = 100;
function worldPoint([x, z]) {
  return {x: x + YARD_OFFSET, z};
}
export const YARD_ENTRY = worldPoint(layout.points.lift);
export const YARD_MUSTER = worldPoint(layout.points.muster);
// Fronts of the existing north gate piers. The crew works from the yard side.
export const YARD_PHONES = {
  crank:{x:102, y:1.38, z:-15.60, access:{x:102,z:-15.34}},
  line:{x:106, y:1.38, z:-15.60, access:{x:106,z:-15.34}},
  seconds:2.6,
};
export function yardPhoneAt(p) {
  if (!p || p.z < -15.56) return null;
  for (const side of ["crank","line"]) {
    const {x,z}=YARD_PHONES[side].access;
    if (Math.hypot(p.x-x,p.z-z) <= .74) return side;
  }
  return null;
}
// A standing operator can keep their palm on the full sweep of the real grip here.
export function yardPhoneReach(p, side) {
  const {x,z} = YARD_PHONES[side].access;
  return !p.crouch && Math.hypot((p.x-x)/.25, (p.z-z)/.10) <= 1;
}
const [southWest, , northEast] = layout.walk[0].xz;
export const YARD_BOUNDS = {
  left: YARD_OFFSET + southWest[0], right: YARD_OFFSET + northEast[0],
  minZ: southWest[1], maxZ: northEast[1],
};

export function inYard(x, z) {
  return x >= YARD_BOUNDS.left && x <= YARD_BOUNDS.right &&
    z >= YARD_BOUNDS.minZ && z <= YARD_BOUNDS.maxZ;
}

// Each authored deck is a horizontal plane or a single-slope ramp.
const decks = layout.walk.slice(1).map(({xz, height}) => {
  const [x0, z0] = xz[0], [x1, z1] = xz[2];
  return {x0, x1, z0, z1, y: height[0],
    dx: (height[1] - height[0]) / (x1 - x0), dz: (height[3] - height[0]) / (z1 - z0)};
});
export function yardFloor(x, z) {
  const localX = x - YARD_OFFSET;
  let y = 0;
  for (const d of decks) {
    if (localX >= d.x0-1e-7 && localX <= d.x1+1e-7 && z >= d.z0-1e-7 && z <= d.z1+1e-7)
      y = Math.max(y, d.y + (localX - d.x0) * d.dx + (z - d.z0) * d.dz);
  }
  return y;
}
const {radius, maxStep} = layout.player;
const walls = layout.solids.map(s => s.rect);

export function yardStep(from, x, z) {
  if (x < YARD_BOUNDS.left + radius || x > YARD_BOUNDS.right - radius ||
      z < YARD_BOUNDS.minZ + radius || z > YARD_BOUNDS.maxZ - radius) return false;
  const lx = x - YARD_OFFSET;
  for (const [x0, x1, z0, z1] of walls) {
    if (lx < x0-radius || lx > x1+radius || z < z0-radius || z > z1+radius) continue;
    const dx = Math.max(x0-lx, 0, lx-x1), dz = Math.max(z0-z, 0, z-z1);
    if (dx * dx + dz * dz < radius * radius) return false;
  }
  const y = yardFloor(x,z);
  if (Math.abs(y-yardFloor(from.x,from.z)) > maxStep) return false;
  // A character beside a raised bay cannot overlap its vertical face.
  for (const d of decks) {
    if (lx < d.x0-radius || lx > d.x1+radius || z < d.z0-radius || z > d.z1+radius) continue;
    const px = Math.min(d.x1, Math.max(d.x0,lx)), pz = Math.min(d.z1, Math.max(d.z0,z));
    const dx = px-lx, dz = pz-z;
    if (dx*dx+dz*dz < radius*radius && d.y+(px-d.x0)*d.dx+(pz-d.z0)*d.dz > y+maxStep) return false;
  }
  return true;
}

// GLTFLoader sanitizes spaces in the authored node names. Keep impact materials
// identical on the two sides even when the host has stripped textures.
export function yardSurface(nodeName) {
  const name = nodeName.toLowerCase().replaceAll("_", " ");
  if (/sleeper|crossing boards/.test(name)) return "wood";
  if (/apron|ballast|bay block|ramp|plinth|construction joint|faded stripe|gate pier|retaining wall|pilaster|platform edge|platform podium|return wall|yard barriers|yard base/.test(name)) return "stone";
  return "metal";
}
