import { eyeHeight, crewHeight } from "../src/stance.js";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  BufferGeometry,
  Float32BufferAttribute,
  Uint32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  DoubleSide,
  Raycaster,
  Vector3,
  Sphere,
} from "three";
import { floorAt, movePlayer } from "../src/route.js";
import { inYard } from "../src/yard.js";
import { LOADOUT } from "../src/loadout.js";

const material = new MeshBasicMaterial({ side: DoubleSide });
function array(encoded, Type) {
  const buf = Buffer.from(encoded, "base64");
  return new Type(
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  );
}
function loadMap(file) {
  const pack = JSON.parse(gunzipSync(readFileSync(new URL(file, import.meta.url))));
  const geometries = pack.shapes.map(({ xyz, index }) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new Float32BufferAttribute(array(xyz, Float32Array), 3),
    );
    if (index)
      geometry.setIndex(new Uint32BufferAttribute(array(index, Uint32Array), 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  });
  return pack.instances.map(({ shape, matrix, surface }) => {
    const mesh = new Mesh(geometries[shape], material);
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorld.fromArray(matrix);
    mesh.userData.surface = surface;
    return mesh;
  });
}
const map = loadMap("./arena-collision.gz");
let yardMap;
function yardSurfaces() {
  return yardMap ??= loadMap("./yard-collision.gz");
}
const cast = new Raycaster();
const sight = new Raycaster();
export function sceneOccludes(origin, direction, distance, surfaces) {
  sight.set(origin, direction);
  sight.near = 0.012;
  sight.far = distance;
  return sight.intersectObjects(surfaces ?? (inYard(origin.x, origin.z) ? yardSurfaces() : map), false).length > 0;
}
const spawns = [
  { x: -0.25, z: 3.9, yaw: 0 },
  { x: -0.25, z: -9.3, yaw: Math.PI },
];
const blank = () => ({
  dx: 0,
  dz: 0,
  crouch: false,
  aim: false,
  sprint: false,
  trigger: false,
});
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export function capsule(ray, p) {
  const bottom = floorAt(p.x, p.z) + 0.28,
    r = 0.29,
    top = floorAt(p.x, p.z) + crewHeight(p.crouch) - r;
  const x = ray.origin.x - p.x,
    z = ray.origin.z - p.z,
    { direction: d } = ray;
  const a = d.x * d.x + d.z * d.z,
    b = x * d.x + z * d.z,
    dis = b * b - a * (x * x + z * z - r * r);
  let nearest = Infinity;
  if (a > 1e-8 && dis >= 0) {
    const t = (-b - Math.sqrt(dis)) / a,
      y = ray.origin.y + d.y * t;
    if (t >= 0 && y >= bottom && y <= top) nearest = t;
  }
  for (const y of [bottom, top]) {
    const point = ray.intersectSphere(
      new Sphere(new Vector3(p.x, y, p.z), r),
      new Vector3(),
    );
    if (point) nearest = Math.min(nearest, ray.origin.distanceTo(point));
  }
  return nearest;
}
export class Arena {
  constructor(extraSurfaces = []) {
    this.shotSurfaces = extraSurfaces.length ? [...map, ...extraSurfaces] : map;
  }
  surfacesAt(x,z) {
    return inYard(x,z) ? yardSurfaces() : this.shotSurfaces;
  }
  downedSpeed = 0;
  players = new Map();
  generation = 0;
  events = [];
  eventId = 0;
  now = 0;
  spawn(p, protectedLife = false) {
    let spawn = spawns[p.id];
    const other = this.players.get(1 - p.id);
    if (
      protectedLife &&
      other?.hp &&
      Math.hypot(other.x - spawn.x, other.z - spawn.z) < 4
    ) {
      spawn = [...spawns, { x: 10.4, z: -3.9, yaw: Math.PI / 2 }].sort(
        (a, b) =>
          Math.hypot(other.x - b.x, other.z - b.z) -
          Math.hypot(other.x - a.x, other.z - a.z),
      )[0];
    }
    Object.assign(p, spawn, {
      pitch: 0,
      lamp: false,
      vx: 0,
      vz: 0,
      hp: 100,
      slot: 1,
      ammo: LOADOUT.map((w) => w.capacity),
      reloadAt: 0,
      respawnAt: 0,
      shieldUntil: protectedLife ? this.now + 1 : 0,
      lastShot: -10,
      input: blank(),
      crouch: false,
      aim: false,
      life: ++this.generation,
      fireEvent: 0,
      hitEvent: 0,
      reloadEvent: 0,
      lastInputAt: this.now,
    });
  }
  add() {
    if (this.players.size === 2) return null;
    const p = { id: this.players.has(0) ? 1 : 0, seq: -1, kills: 0, deaths: 0 };
    this.players.set(p.id, p);
    this.spawn(p);
    if (this.players.size === 2) {
      this.events = [];
      for (const peer of this.players.values()) {
        peer.kills = peer.deaths = 0;
        this.spawn(peer);
      }
    }
    return p;
  }
  remove(p) {
    if (!this.players.delete(p.id)) return;
    this.events = [];
    for (const peer of this.players.values()) {
      peer.kills = peer.deaths = 0;
      this.spawn(peer);
    }
  }
  emit(kind, data) {
    this.events.push({ eid: ++this.eventId, kind, ...data });
  }
  command(p, m) {
    if (
      !m ||
      typeof m !== "object" ||
      !Number.isSafeInteger(m.seq) ||
      m.seq <= p.seq ||
      m.life !== p.life ||
      (!p.hp && !(this.downedSpeed && m.kind === "input")) ||
      this.players.get(p.id) !== p ||
      this.players.size !== 2
    )
      return;
    p.seq = m.seq;
    if (m.kind === "input") {
      if (![m.dx, m.dz, m.yaw, m.pitch].every(Number.isFinite)) return;
      p.yaw = Math.atan2(Math.sin(m.yaw), Math.cos(m.yaw));
      p.pitch = clamp(m.pitch, -1.36, 1.36);
      p.input = {
        dx: clamp(m.dx, -1, 1),
        dz: clamp(m.dz, -1, 1),
        sprint: !!p.hp && m.sprint === true,
        aim: !!p.hp && m.aim === true,
        crouch: !!p.hp && m.crouch === true,
        trigger: !!p.hp && m.trigger === true,
        viewTime: m.viewTime,
        use: !!p.hp && m.use === true,
        patchOther: !!p.hp && m.patchOther === true,
        patch: !!p.hp && m.patch === true,
      };
      // A local timeout can cancel work, but only a received release rearms a spent kit.
      if (m.patchOther !== true && p.fieldPatchSpent) p.fieldPatchSpent = false;
      p.lastInputAt = this.now;
    } else if (m.kind === "lamp") {
      p.lamp = !p.lamp;
    } else if (
      m.kind === "slot" &&
      (m.slot === 0 || m.slot === 1) &&
      p.slot !== m.slot
    ) {
      p.slot = m.slot;
      p.reloadAt = 0;
      p.input.trigger = false;
    } else if (m.kind === "reload" && !p.reloadAt && this.reloadAmount(p) > 0) {
      p.reloadAt = this.now + LOADOUT[p.slot].refill;
      p.reloadEvent++;
    } else if (m.kind === "shot") this.shoot(p, m.viewTime);
  }
  reloadAmount(p) {
    return LOADOUT[p.slot].capacity - p.ammo[p.slot];
  }
  finishReload(p) {
    p.ammo[p.slot] += this.reloadAmount(p);
  }
  shoot(p, viewTime) {
    const w = LOADOUT[p.slot];
    if (
      !p.hp ||
      p.reloadAt ||
      !p.ammo[p.slot] ||
      this.now - p.lastShot + 1e-6 < w.interval
    )
      return;
    const other = this.players.get(1 - p.id);
    if (!other) return;
    p.lastShot = this.now;
    p.ammo[p.slot]--;
    p.fireEvent++;
    const eye = new Vector3(p.x, floorAt(p.x, p.z) + eyeHeight(p.crouch), p.z);
    const c = Math.cos(p.pitch),
      d = new Vector3(
        -Math.sin(p.yaw) * c,
        Math.sin(p.pitch),
        -Math.cos(p.yaw) * c,
      );
    cast.set(eye, d);
    cast.near = 0.012;
    cast.far = 65;
    const wall = cast.intersectObjects(this.surfacesAt(p.x,p.z), false)[0],
      wallDistance = wall?.distance ?? 65;
    const hit = this.hitActor(p, cast.ray, wallDistance, viewTime);
    const distance = hit?.distance ?? wallDistance;
    const surface = hit?.surface ?? wall?.object.userData.surface ?? null;
    const normal = hit
      ? (hit.normal ?? d.clone().negate())
      : (wall?.face.normal
          .clone()
          .transformDirection(wall.object.matrixWorld) ?? d.clone().negate());
    const target = hit?.target ?? null;
    this.emit("shot", {
      at: this.now,
      actor: p.id,
      life: p.life,
      slot: p.slot,
      target,
      surface,
      ...(hit?.movingFixture && {movingFixture: true}),
      ...(hit?.gear && {gear:hit.gear}),
      ...(hit?.infectedId !== undefined
        ? { infectedId: hit.infectedId, down: hit.down, region: hit.region }
        : {}),
      origin: eye.toArray(),
      point: eye.addScaledVector(d, distance).toArray(),
      normal: normal.toArray(),
      dir: d.toArray(),
    });
  }
  hitActor(p, ray, wallDistance) {
    const other = this.players.get(1 - p.id);
    const distance = other.hp ? capsule(ray, other) : Infinity;
    if (distance >= wallDistance) return null;
    let target = null;
    if (this.now >= other.shieldUntil) {
      target = other.id;
      other.hp = Math.max(0, other.hp - 25);
      other.hitEvent++;
      if (!other.hp) {
        other.deaths++;
        p.kills++;
        other.reloadAt = 0;
        other.respawnAt = this.now + 3;
        other.input = blank();
        other.vx = other.vz = 0;
      }
    }
    return { distance, surface: "armor", target };
  }
  movementObstacles(p) {
    const other = this.players.get(1 - p.id);
    return [{ hp: other.hp, root: { position: other } }];
  }
  moveWithInput(p, speed, dt) {
    const i = p.input;
    const dx = i.dx ?? 0,
      dz = i.dz ?? 0;
    const length = Math.max(1, Math.hypot(dx, dz));
    const oldX = p.x,
      oldZ = p.z;
    movePlayer(
      p,
      ((dx * Math.cos(p.yaw) + dz * Math.sin(p.yaw)) * speed * dt) / length,
      ((-dx * Math.sin(p.yaw) + dz * Math.cos(p.yaw)) * speed * dt) / length,
      this.movementObstacles(p),
      this.blocksMovement,
    );
    p.vx = (p.x - oldX) / dt;
    p.vz = (p.z - oldZ) / dt;
  }
  tick(dt) {
    this.now += dt;
    if (this.players.size !== 2) return;
    for (const p of this.players.values()) {
      if (this.now - p.lastInputAt > 0.4) p.input = blank();
      if (!p.hp) {
        if (this.now >= p.respawnAt) this.spawn(p, true);
        else if (this.downedSpeed) {
          const ready = !p.aid && this.now - (p.downAt ?? -Infinity) >= 1.05;
          this.moveWithInput(p, ready ? this.downedSpeed : 0, dt);
        }
        continue;
      }
      const i = p.input;
      p.crouch = i.crouch;
      p.aim = i.aim;
      if (p.reloadAt && p.reloadAt <= this.now) {
        this.finishReload(p);
        p.reloadAt = 0;
      }
      this.moveWithInput(
        p,
        p.crouch ? 1.02 : p.aim ? 1.35 : i.sprint ? 3.55 : 2.28,
        dt,
      );
    }
    for (const p of this.players.values())
      if (p.hp && p.input.trigger && LOADOUT[p.slot].automatic)
        this.shoot(p, p.input.viewTime);
  }
  snapshot() {
    const players = [...this.players.values()].map((p) => ({
      id: p.id,
      x: p.x,
      z: p.z,
      y: floorAt(p.x, p.z),
      vx: p.vx,
      vz: p.vz,
      yaw: p.yaw,
      pitch: p.pitch,
      crouch: p.crouch,
      lamp: p.hp > 0 && p.lamp,
      aim: p.aim,
      hp: p.hp,
      life: p.life,
      slot: p.slot,
      ammo: p.ammo,
      fireEvent: p.fireEvent,
      hitEvent: p.hitEvent,
      reloadEvent: p.reloadEvent,
      reload: Math.max(0, p.reloadAt - this.now),
      respawn: Math.max(0, p.respawnAt - this.now),
      shield: Math.max(0, p.shieldUntil - this.now),
      kills: p.kills,
      deaths: p.deaths,
    }));
    return {
      type: "frame",
      now: this.now,
      players,
      events: this.events.splice(0),
    };
  }
}
