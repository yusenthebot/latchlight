import { DOOR, FIRE_DOOR_ANGLES, FLOORS, RISE, WALLS } from "./solo-layout.js";
import { commonReturn, commonReturnAt } from "./quarters-bounce.js";
import { sampleRoomIrradiance } from "./level-gi.js";
import { Box3, Vector3 } from "three/webgpu";

// Fit the moon's orthographic shadow camera to the playable shell in light
// space. A supplied slice box can re-fit the same light when layout changes.
export function focusQuartersShadows(scene, bounds) {
  const corner = new Vector3();
  const region = new Box3();
  if (!bounds) {
    bounds = new Box3();
    for (const wall of [...WALLS, ...FLOORS]) {
      bounds.expandByPoint(corner.set(wall.x - wall.w / 2, wall.y - wall.h / 2, wall.z - wall.d / 2));
      bounds.expandByPoint(corner.set(wall.x + wall.w / 2, wall.y + wall.h / 2, wall.z + wall.d / 2));
    }
  }
  for (const light of scene.children) {
    if (!light.isLight || !light.castShadow) continue;
    if (light.userData.quartersCone) {
      const resolution = light.userData.quartersReturn ? 1024 : 768;
      light.shadow.mapSize.setScalar(resolution);
      // Keep the shadow attached to nosings and thin metal uprights at
      // grazing angles. The static receiver layers and refresh schedule
      // are left to the level's existing shadow updater.
      light.shadow.normalBias = .0032;
      light.shadow.bias = -.00020;
      light.shadow.needsUpdate = true;
    } else if (light.isDirectionalLight) {
      const shadow = light.shadow;
      light.updateWorldMatrix(true, false);
      light.target.updateWorldMatrix(true, false);
      shadow.updateMatrices(light);
      region.makeEmpty();
      for (const x of [bounds.min.x, bounds.max.x]) {
        for (const y of [bounds.min.y, bounds.max.y]) {
          for (const z of [bounds.min.z, bounds.max.z]) {
            corner.set(x, y, z).applyMatrix4(shadow.camera.matrixWorldInverse);
            region.expandByPoint(corner);
          }
        }
      }
      Object.assign(shadow.camera, {
        left: region.min.x - .4, right: region.max.x + .4,
        bottom: region.min.y - .4, top: region.max.y + .4,
        near: Math.max(.15, -region.max.z - 1.1), far: -region.min.z + .6,
      });
      shadow.camera.updateProjectionMatrix();
      shadow.normalBias = .006;
      shadow.needsUpdate = true;
    }
  }
}

// Aim heights are relative to the storey. The yoke, lamp beam and foreground
// light sample all use the same axis in the finished room.
export const quartersFixtures = [
  {x:-1.88, z:5.25, ground:0, color:0xffd0a4, power:10.8,
    aim:[-2.03,.80,3.88], angle:1.18, penumbra:.85},
  {x:-1.62, z:-.84, ground:0, color:0xffcfaa, power:20,
    aim:[-2.70,.38,.52], angle:.91, penumbra:.61},
  {x:.65, z:-5.69, ground:0, color:0xc2d6cf, power:10,
    aim:[.97,.31,-4.67], angle:1.08, penumbra:.72, flutters:true},
  {x:3.96, z:-4.3, ground:RISE, color:0xe6c7a6, power:10,
    aim:[3.63,.20,-4.01], angle:1.02, penumbra:.68},
  {x:-2.90, z:.81, ground:RISE, color:0xb8ccda, power:8.5,
    aim:[-3.23,.32,1.46], angle:1.08, penumbra:.70},
  {x:-3.94, z:5.05, ground:RISE, color:0xffc58b, power:14,
    aim:[-4.60,.82,4.91], angle:.99, penumbra:.62},
];

// Store the actual light cone once; the connected circuit only varies power.
export function cacheFixtureCone(light) {
  const a=light.position, b=light.target.position;
  const x=b.x-a.x, y=b.y-a.y, z=b.z-a.z, distance=Math.hypot(x,y,z);
  light.userData.quartersCone = {
    x:x/distance, y:y/distance, z:z/distance,
    outer:Math.cos(light.angle), inner:Math.cos(light.angle*(1-light.penumbra)),
  };
}

// Optical apertures, in metres. The same rectangles cut the building shell
// and supply light to the separately rendered hands and exposure meter.
export const windows = [
  ...[0, RISE].flatMap(y => [-5, 0, 5].map(z => ({
    x: -5.5, z, width: 2.45, bottom: y + .92, top: y + 2.38,
  }))),
  { x: 5.5, z: -.85, width: 2.75, bottom: 2.77, top: 5.05 },
];
const partitions = [...WALLS.filter(w => !w.id.startsWith("facade")), ...FLOORS];
const leaf = { x: DOOR.x, y: DOOR.h / 2, z: DOOR.z, w: DOOR.w, h: DOOR.h, d: DOOR.d };
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
// Slab intersection for the finite segment only. An adjoining room or a
// ceiling between the hands and a fixture must block the direct fill.
function crosses(a, dx, dy, dz, box) {
  let near = .015, far = .985;
  for (let i = 0; i < 3; i++) {
    const o = i === 0 ? a.x-box.x : i === 1 ? a.y-box.y : a.z-box.z;
    const d = i === 0 ? dx : i === 1 ? dy : dz;
    const h = .5 * (i === 0 ? box.w : i === 1 ? box.h : box.d);
    if (Math.abs(d) < .00001) {
      if (Math.abs(o) > h) return false;
    } else {
      const t1=(-h-o)/d, t2=(h-o)/d;
      near = Math.max(near, Math.min(t1,t2));
      far = Math.min(far, Math.max(t1,t2));
      if (near > far) return false;
    }
  }
  return true;
}
function visible(a,x,y,z,doorAngle) {
  const dx=x-a.x, dy=y-a.y, dz=z-a.z;
  if (partitions.some(b=>crosses(a,dx,dy,dz,b))) return false;
  const hingeX = DOOR.x + DOOR.w / 2;
  const cos = Math.cos(doorAngle), sin = Math.sin(doorAngle);
  const localX = a.x - hingeX, localZ = a.z - DOOR.z;
  const local = {x: hingeX + localX * cos - localZ * sin, y: a.y, z: DOOR.z + localX * sin + localZ * cos};
  return !crosses(local, dx * cos - dz * sin, dy, dx * sin + dz * cos, leaf);
}

export function quartersLight(p, yaw, pitch, fixtures, doorAngle, apertures = windows, powerBlend = 0) {
  if (typeof doorAngle === "boolean") doorAngle = doorAngle ? FIRE_DOOR_ANGLES.open : 0;
  const bounce = sampleRoomIrradiance(p, powerBlend);
  let sky = .038 + bounce.intensity * .33, skyPeak = 0, skyX = -1, skyY = .5, skyZ = 0, lamp = 0;
  let dx = 0, dy = 0, dz = 0, color = 0xffd5ab, peak = 0, meter = 0;
  const fx = -Math.sin(yaw)*Math.cos(pitch), fy = Math.sin(pitch), fz = -Math.cos(yaw)*Math.cos(pitch);
  for (const w of apertures) {
    const wy = (w.top + w.bottom)*.5;
    const vx=w.x-p.x, vy=wy-p.y, vz=w.z-p.z, dist=Math.hypot(vx,vy,vz);
    if (dist > 9.5 || !visible(p, w.x, wy, w.z, doorAngle)) continue;
    const projectedArea = w.width*(w.top-w.bottom)*Math.abs(vx)/Math.max(.14,dist);
    const fill = projectedArea/(2 + dist*dist);
    sky += fill * .72;
    if (fill > skyPeak) { skyPeak = fill; skyX = vx; skyY = vy+.5; skyZ = vz; }
    const facing = Math.max(0, (fx*vx+fy*vy+fz*vz)/Math.max(.1,dist));
    meter += fill * (.12+1.72*facing**3);
  }
  for (const source of fixtures) {
    const q=source.position, vx=q.x-p.x, vy=q.y-p.y, vz=q.z-p.z;
    const d2 = vx*vx+vy*vy+vz*vz;
    if (vy < -.32 || d2 > 42 || source.intensity <= .01 || !visible(p,q.x,q.y,q.z,doorAngle)) continue;
    let filter=1;
    const cone=source.userData?.quartersCone;
    if(cone) {
      const cosine=-(vx*cone.x+vy*cone.y+vz*cone.z)/Math.max(.001,Math.sqrt(d2));
      const t=clamp((cosine-cone.outer)/(cone.inner-cone.outer),0,1);
      // Painted plaster gives back a little of the lit pool outside the shade.
      filter=.075+.925*t*t*(3-2*t);
    }
    const gain=source.intensity*.12*filter/(1.55+d2);
    lamp+=gain; dx+=vx*gain; dy+=vy*gain; dz+=vz*gain;
    if(source.userData?.quartersReturn) {
      const reflected=.22*commonReturnAt(p)*source.intensity/quartersFixtures[1].power;
      lamp+=reflected;
      dx+=(commonReturn.x-p.x)*reflected;
      dy+=(commonReturn.y-p.y)*reflected;
      dz+=(commonReturn.z-p.z)*reflected;
    }
    if (gain>peak) {peak=gain; color=source.color.getHex();}
    meter += gain*.41;
  }
  return {sky:Math.min(1.40,sky), skyX,skyY,skyZ, lamp,dx,dy,dz,color,
    exposure:clamp(1.06/(.94+.54*meter),.69,1.12)};
}

export function meterExposure(current, target, dt) {
  const rate = target < current ? 5.8 : 1.65;
  return current+(target-current)*(-Math.expm1(-rate*dt));
}
