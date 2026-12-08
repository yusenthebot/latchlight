import { inYard, YARD_OFFSET } from "./yard.js";
import { yardLights } from "./yard-lights.js";
import * as T from "three/webgpu";
import { BAYS, BRIDGE, CABLE_SHOP, LIFT, PUMP_ROOM, clearRoofZ, bayLampColors } from "./annex.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { flashlightCookie } from "./flashlight-cookie.js";
import { createBeamMotes, createParticles } from "./particles.js";
import { shoulderReturn } from "./quarters-bounce.js";
import { lampRange, setBeamDirection, setShoulderOrigin, shoulderOptics, shoulderReturnEnergy } from "./shoulder-beam.js";

class BodycamBeamNode extends T.SpotLightNode {
  getSpotAttenuation(builder, cosine) {
    const { cutoff, near } = shoulderOptics;
    const uv = this.getLightCoord(builder).xy.mul(2).sub(1);
    const offset = this.getLightVector(builder);
    const distance = offset.dot(offset).toVar();
    const closeProtection = distance.smoothstep(.20, 9).oneMinus().mul(4.2);
    return flashlightCookie(cosine, uv, cutoff, T.TSL)
      .mul(distance.div(distance.add(near).add(closeProtection)));
  }
}
class BodycamBeamLight extends T.SpotLight {}
BodycamBeamLight.registerNode(BodycamBeamNode);

export const shoulderShadow = Object.freeze({ size: 2048, near: .10, bias: -.000085, normalBias: .0028, radius: 3.2 });

export function bodycamShoulderLamp(scene) {
  const light = new BodycamBeamLight(shoulderOptics.color, 0, lampRange, shoulderOptics.cutoff, .72, 2);
  light.name = "Bodycam shoulder LED";
  light.castShadow = true;
  light.shadow.mapSize.setScalar(shoulderShadow.size);
  light.shadow.camera.near = shoulderShadow.near;
  light.shadow.bias = shoulderShadow.bias;
  light.shadow.normalBias = shoulderShadow.normalBias;
  light.shadow.radius = shoulderShadow.radius;
  light.shadow.autoUpdate = false;
  scene.add(light, light.target);
  const indirect = shoulderReturn(scene);
  const dust = createBeamMotes(scene);
  const cast = new T.Raycaster(undefined, undefined, .10, 8);
  const axis = new T.Vector3(), normal = new T.Vector3(), hit = new T.Vector3();
  const air = light.userData.bodycamAir = { axis, reach: 0 };
  const shadowPosition = new T.Vector3(), shadowDirection = new T.Vector3();
  const normalMatrix = new T.Matrix3(), albedo = new T.Color();
  const intersections = [];
  let nearby, debris, nextReading = 0, nextShadow = 0, distance = 7, level = 0, last;
  function bindScene(surfaces, maps) {
    nearby = surfaces;
    debris = createParticles(scene, maps, 12);
  }
  function update(origin, yaw, pitch, enabled, time) {
    const dt = last === undefined ? 0 : Math.max(0, Math.min(.08, time - last));
    last = time;
    debris?.update(dt);
    if (!origin || !enabled) {
      light.intensity = 0;
      air.reach = 0;
      indirect.update(hit, normal, albedo, 0);
      dust.update(null);
      level = 0;
      nextReading = nextShadow = 0;
      return;
    }
    setShoulderOrigin(light.position, origin.x, origin.y, origin.z, yaw);
    setBeamDirection(axis, yaw, pitch);
    light.target.position.copy(light.position).add(axis);
    light.intensity = shoulderOptics.candela;
    const moved = light.position.distanceToSquared(shadowPosition) > .0009 ||
      axis.dot(shadowDirection) < .9996;
    if (time >= nextShadow && (moved || time >= nextShadow + .125)) {
      light.shadow.needsUpdate = true;
      shadowPosition.copy(light.position);
      shadowDirection.copy(axis);
      nextShadow = time + 1 / 48;
    }
    if (nearby && time >= nextReading) {
      cast.set(light.position, axis);
      intersections.length = 0;
      cast.intersectObjects(nearby(cast), false, intersections);
      const contact = intersections[0];
      distance = contact?.distance ?? 7;
      level = 0;
      if (contact?.face) {
        normalMatrix.getNormalMatrix(contact.object.matrixWorld);
        normal.copy(contact.face.normal).applyNormalMatrix(normalMatrix);
        hit.copy(contact.point).addScaledVector(normal, .018);
        const material = contact.object.material;
        const finish = Array.isArray(material) ? material[contact.face.materialIndex] : material;
        if (finish?.color) albedo.copy(finish.color);
        else albedo.setHex(0xa8a69c);
        const luma = .2126 * albedo.r + .7152 * albedo.g + .0722 * albedo.b;
        level = shoulderReturnEnergy(distance, luma * (1 - .72 * (finish?.metalness ?? 0)), -normal.dot(axis));
      }
      nextReading = time + 1 / 30;
    }
    indirect.update(hit, normal, albedo, level);
    air.reach = Math.min(7, distance);
    dust.update(light.position, axis, air.reach, time);
  }
  return {
    bindScene, update,
    contactDebris(point, normal, material) { debris?.contactDebris(point, normal, material); },
  };
}

let workshop;
export function workshopEnvironment() {
  workshop ??= new HDRLoader().loadAsync("assets/foundry.hdr").then((map) => {
    map.mapping = T.EquirectangularReflectionMapping;
    return map;
  });
  return workshop;
}

// Keep the first lit frame even when a network event lands between renderer updates.
export function shotLight(scene, foreground = false, quarters = false) {
  const echo = quarters && !foreground;
  const lamp = echo
    ? new T.SpotLight(0xffdfb1, 0, 8, 1.30, .73, 2)
    : new T.PointLight(0xffcd88, 0, foreground ? 1.6 : 6, 2);
  if (echo) {
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(384,384);
    lamp.shadow.camera.near = .045;
    lamp.shadow.normalBias = .007;
    lamp.shadow.bias = -.0003;
    lamp.shadow.autoUpdate = false;
    scene.add(lamp.target);
  }
  scene.add(lamp);
  let age = Infinity,
    peak = 0,
    fresh = false;
  return {
    fire(position, slot, direction, pulse=1) {
      lamp.position.copy(position);
      if (echo) {
        lamp.target.position.copy(position).add(direction);
        lamp.shadow.needsUpdate = true;
      }
      if (quarters) lamp.color.setHex(0xffe2b5);
      peak = (slot ? 1 : 0.64) * (quarters ? pulse*(foreground ? 1.48 : 37) : (foreground ? .78 : 31));
      age = 0;
      fresh = true;
      lamp.intensity = peak;
    },
    follow(position) { lamp.position.copy(position); },
    update(dt) {
      if (age === Infinity) return;
      if (fresh) {
        if (dt > 0) fresh = false;
        return;
      }
      age += dt;
      const tail = quarters ? Math.max(0,age-.005) : age;
      if (quarters && tail>0) lamp.color.setHex(0xffab69);
      lamp.intensity = peak * (quarters ? .80*Math.exp(-tail*54) + .20*Math.exp(-tail*24) : Math.exp(-age*46));
      if (age >= 0.16) {
        lamp.intensity = 0;
        age = Infinity;
      }
    },
    reset() {
      lamp.intensity = 0;
      age = Infinity;
      fresh = false;
    },
  };
}

// Sample the same window and pendant positions in the separate foreground pass.
export function fixtureLevel(time) {
  const phase = time % 9.8;
  return (phase > 3.8 && phase < 3.89) || (phase > 4.06 && phase < 4.34)
    ? 8 / 47
    : 1;
}
// Direction from the factory toward the last daylight, in world coordinates.
export const eveningSky = new T.Vector3(-31, 21, 8);
const hallWindows = [
  [3, 0.78, 2.91],
  [-1.6, 0.78, 2.91],
  [-6.2, 0.78, 2.91],
  [-10.8, 0.78, 2.91],
  [-18.15, 2.84, 5.36],
];
const pendants = [2, -4.3, -10.6, -19.8];

function outside(value, low, high) {
  return Math.max(low - value, 0, value - high);
}

// Rectangular windows and roof apertures provide cool ambient bounce. The direct
// component is found by projecting the foreground point back toward the opening.
export function fillAt(x, z, time = 0, circuit, y = 1.6) {
  const light = { sky: 0.16, lamp: 0, dx: 0, dy: 0, dz: 0, color: 0xffd299 };
  function practical(px, py, pz, strength, color) {
    if (strength <= 0) return;
    if (strength > light.lamp) light.color = color;
    light.lamp += strength;
    light.dx += (px - x) * strength;
    light.dy += (py - y) * strength;
    light.dz += (pz - z) * strength;
  }
  if (inYard(x,z)) {
    const covered = T.MathUtils.smoothstep(x - YARD_OFFSET,3.3,5) *
      (1-T.MathUtils.smoothstep(x-YARD_OFFSET,11.7,12.7)) *
      T.MathUtils.smoothstep(z,-11.7,-10.3) * (1-T.MathUtils.smoothstep(z,12,13.2));
    light.sky = .62 - .41*covered;
    for(const p of yardLights) {
      const distance = (p.x-x)**2 + (p.y-y)**2 + (p.z-z)**2;
      practical(p.x,p.y,p.z,covered*.86/(1+.30*distance),0xffc27a);
    }
    return light;
  }
  if (x <= 2.2 && z <= 6) {
    const distance = Math.max(0, x + 2.14);
    const windowY = y - (distance * eveningSky.y) / eveningSky.x;
    const windowZ = z - (distance * eveningSky.z) / eveningSky.x;
    let sky = 0;
    for (const [cz, low, high] of hallWindows) {
      const gap = outside(z, cz - 1.5, cz + 1.5);
      const bounce =
        0.29 *
        Math.exp(
          -0.31 * distance - 0.48 * gap * gap - 0.6 * outside(y, low, high),
        );
      const edge = Math.hypot(
        outside(windowZ, cz - 1.5, cz + 1.5),
        outside(windowY, low, high),
      );
      sky = Math.max(sky, bounce + 0.35 * Math.exp(-4 * edge * edge));
    }
    const hallWeight =
      T.MathUtils.smoothstep(2.2 - x, 0, 0.65) *
      T.MathUtils.smoothstep(6 - z, 0, 0.65);
    light.sky += sky * hallWeight;
    for (const cz of pendants) {
      const py = cz < -15 ? 6.01 : 2.87;
      const d2 = x * x + (z - cz) ** 2 + (py - y) ** 2;
      practical(
        0,
        py,
        cz,
        (1.8 * hallWeight * (circuit?.level("hall" + cz) ?? 1)) / (2 + d2),
        0xffd299,
      );
    }
  }
  for (const [i, [, l, r, n, s]] of BAYS.entries()) {
    if (x < l || x > r || z < n || z > s) continue;
    const roof = Math.max(0, 4.75 - y);
    const rx = x + (roof * eveningSky.x) / eveningSky.y;
    const rz = z + (roof * eveningSky.z) / eveningSky.y;
    const edge = Math.hypot(
      outside(rx, l + 1.8, l + 4.05),
      outside(rz, n + 1.45, s - 1.4),
    );
    const below = Math.hypot(
      outside(x, l + 1.8, l + 4.05),
      outside(z, n + 1.45, s - 1.4),
    );
    const bayWeight = T.MathUtils.smoothstep(
      Math.min(x - l, r - x, z - n, s - z),
      0,
      0.65,
    );
    const clearZ = clearRoofZ(i, n, s);
    const bounce =
      clearZ === null
        ? 0
        : (i === 3 ? 0.45 : 0.24) * Math.exp(-0.17 * ((x - l - 5.1) ** 2 + (z - clearZ) ** 2));
    light.sky +=
      bayWeight *
      (0.12 * Math.exp(-0.38 * below) +
        0.42 * Math.exp(-1.8 * edge * edge) +
        bounce);
    const cx = (l + r) / 2,
      cz = (n + s) / 2,
      d2 = (x - cx) ** 2 + (z - cz) ** 2;
    const level =
      circuit?.level(cx + "," + cz) ?? (i === 0 ? fixtureLevel(time) : 1);
    practical(
      cx,
      3.87,
      cz,
      bayWeight * level * 1.28 * Math.exp(-0.125 * d2),
      bayLampColors[i],
    );
    break;
  }
  // The always-on service lights throw a little light through adjoining
  // doorways. Fade their influence beyond each room instead of snapping it off.
  function spill(left, right, north, south) {
    const distance = Math.hypot(
      outside(x, left, right),
      outside(z, north, south),
    );
    return 1 - T.MathUtils.smoothstep(distance, 0, 1.25);
  }
  practical(
    4.3,
    2.3,
    -5.2,
    (spill(2, 6, -7.6, -1.4) * 0.38) / (1 + (x - 4.3) ** 2 + (z + 5.2) ** 2),
    0xffbd75,
  );
  practical(
    5,
    2.75,
    8.3,
    (spill(...BRIDGE) * 0.67) / (1 + 0.17 * ((x - 5) ** 2 + (z - 8.3) ** 2)),
    0xffdcb8,
  );
  const shopSpill = spill(CABLE_SHOP.left, CABLE_SHOP.right, CABLE_SHOP.north, CABLE_SHOP.south);
  if (shopSpill > 0) {
    const lamp = CABLE_SHOP.lamp;
    practical(lamp.x,lamp.y,lamp.z,shopSpill * (circuit?.level(lamp.id) ?? 1) * .96 /
      (1 + .32*((x-lamp.x)**2 + (z-lamp.z)**2)),lamp.color);
  }
  const pumpSpill = spill(PUMP_ROOM.left, PUMP_ROOM.right, PUMP_ROOM.front, PUMP_ROOM.rear);
  if (pumpSpill > 0) {
    practical(26.75, 3.18, 9.27,
      pumpSpill * (circuit?.level("cooling-pumps") ?? 1) * 0.95 /
        (1 + 0.18 * ((x - 26.75) ** 2 + (z - 9.27) ** 2)), 0xffdfad);
  }
  practical(
    LIFT.x,
    3.12,
    11.75,
    (spill(LIFT.left, LIFT.right, LIFT.front, LIFT.rear) * 0.7) /
      (1 + 0.5 * ((x - LIFT.x) ** 2 + (z - 11.75) ** 2)),
    0xffe9c8,
  );
  return light;
}
