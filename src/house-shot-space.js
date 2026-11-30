import {DOOR, FLOORS, RISE, WALLS} from "./solo-layout.js";

const closedLeaf = {...DOOR, y:DOOR.h/2};
const openLeaf = {...closedLeaf, x:DOOR.x+DOOR.w/2, z:DOOR.z-DOOR.w/2, w:DOOR.d, d:DOOR.w};
const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const clamp = n => Math.max(0, Math.min(1, n));

// Clip the sound path against the solid while ignoring contacts at either end.
export function crossesHouseSolid(a, b, box) {
  let enter = .012, leave = .988;
  for (const [key, size] of [["x","w"],["y","h"],["z","d"]]) {
    const half = box[size] / 2, diff = b[key] - a[key], from = a[key] - box[key];
    if (Math.abs(diff) < .00001) {
      if (Math.abs(from) >= half) return false;
    } else {
      const lo = (-half - from) / diff, hi = (half - from) / diff;
      enter = Math.max(enter, Math.min(lo, hi));
      leave = Math.min(leave, Math.max(lo, hi));
      if (enter >= leave) return false;
    }
  }
  return true;
}

function faceDistance(ear, dx, dz, box) {
  if (Math.abs(ear.y-box.y) > box.h/2) return Infinity;
  const x = box.x-ear.x, z = box.z-ear.z;
  if (dx ? Math.abs(z) > box.d/2 : Math.abs(x) > box.w/2) return Infinity;
  const centre = dx*x + dz*z, half = dx ? box.w/2 : box.d/2;
  return centre+half <= 0 ? Infinity : Math.max(.05, centre-half);
}

// Mirror the source in each of the six nearest wall, floor and ceiling
// planes. All delays are relative to the direct path to the chest microphone.
export function houseShotSpace(ear, floor, yaw, doorOpen, muzzle) {
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  let sx = muzzle ? muzzle.x-ear.x : .13*rx+.32*rz;
  let sz = muzzle ? muzzle.z-ear.z : .13*rz-.32*rx;
  let sy = muzzle ? muzzle.y-ear.y : -.15;
  // A near-wall animation can push the projected viewmodel behind the listener.
  // Keep this acoustic source in its immediate vicinity even during the transition.
  const scale = Math.max(1, Math.hypot(sx,sy,sz)/.85);
  sx /= scale; sy /= scale; sz /= scale;
  const direct = Math.hypot(sx,sy,sz);
  const paths = [];
  const leaf = doorOpen ? openLeaf : closedLeaf;
  function reflect(nx, ny, nz, distance, surface) {
    const projected = Math.min(distance-.025, sx*nx+sy*ny+sz*nz);
    const offset = 2*(distance-projected);
    const ix=sx+nx*offset, iy=sy+ny*offset, iz=sz+nz*offset;
    const length = Math.hypot(ix,iy,iz);
    const metal = surface === "door", soft = surface === "wood";
    const strength = metal ? .90 : soft ? .34 : surface === "ceiling" ? .42 : .59;
    paths.push({
      surface, distance,
      delay:Math.min(.083, Math.max(.0007,(length-direct)/343)),
      gain:strength/(1+.63*distance),
      cutoff:Math.max(1700, (metal ? 10500 : soft ? 4200 : 7400)/(1+.09*distance)),
      pan:.82*(ix*rx+iz*rz)/Math.max(.10,length),
    });
  }
  for (const [dx,dz] of directions) {
    let distance=15;
    for (const wall of WALLS) distance=Math.min(distance,faceDistance(ear,dx,dz,wall));
    const doorDistance=faceDistance(ear,dx,dz,leaf);
    reflect(dx,0,dz,Math.min(distance,doorDistance),doorDistance<distance ? "door" : "wall");
  }
  let ceiling=2*RISE;
  for (const slab of FLOORS) {
    const bottom=slab.y-slab.h/2;
    if (bottom>ear.y && Math.abs(slab.x-ear.x)<=slab.w/2 && Math.abs(slab.z-ear.z)<=slab.d/2)
      ceiling=Math.min(ceiling,bottom);
  }
  reflect(0,-1,0,Math.max(.08,ear.y-floor),floor>=RISE-.03 ? "wood" : "tile");
  reflect(0,1,0,Math.max(.08,ceiling-ear.y),"ceiling");
  const width=paths[0].distance+paths[1].distance;
  const depth=paths[2].distance+paths[3].distance;
  const tightness=clamp((6.7-Math.sqrt(width*depth))/4.3);
  const toDoor={x:DOOR.x,y:ear.y,z:DOOR.z};
  const portalRange=Math.hypot(Math.max(0,Math.abs(ear.x-DOOR.x)-DOOR.w/2),ear.z-DOOR.z);
  const portal=ear.y<DOOR.h && portalRange<3.3 && !WALLS.some(w=>crossesHouseSolid(ear,toDoor,w))
    ? 1-portalRange/3.3 : 0;
  return {paths,tightness,shut:doorOpen ? 0 : portal,open:doorOpen ? portal : 0};
}
