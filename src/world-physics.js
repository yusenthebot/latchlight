import { Box3, Matrix4, Quaternion, Vector3 } from "three/webgpu";
import { CORRIDOR_CART, DOOR, FIRE_DOOR_ANGLES, WALLS, houseFloor, shiftHouse, surfaceAt } from "./solo-layout.js";

export const PHYSICS_STEP = 1 / 60;
const gravity = 9.81;
const axes = ["x", "y", "z"];
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const vector = (point) => new Vector3(point.x, point.y, point.z);
const pointAt = (position, dx, dz) => ({ x: position.x + dx, y: position.y, z: position.z + dz });
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
const waterPools = [[-2.55, -.95, 2.25, 1.15], [-.95, .35, 1.55, 1.35], [.85, .85, .92, 1.85]];

export function stepContact(position, surface, shattered = false) {
  if (surface === "debris" || shattered) return { type: "debris-crunch", surface: "debris" };
  if (surface === "metal") return { type: "metal-step", surface };
  if (position.y < .14 && surface !== "wood" && waterPools.some(([x, z, rx, rz]) =>
    ((position.x - x) / rx) ** 2 + ((position.z - z) / rz) ** 2 < .73 ** 2)) {
    return { type: "puddle-step", surface: "wet" };
  }
  return { type: "footstep", surface };
}

// Sweep each axis against expanded wall boxes. Tangential motion remains free.
// If a hand-placed prop starts overlapped, allow movement out of the overlap.
function moveAgainstWalls(position, half, axis, delta, walls) {
  if (!delta) return false;
  const start = position[axis], sign = Math.sign(delta);
  let end = start + delta;
  for (const wall of walls) {
    if (axes.some(other => other !== axis &&
      (position[other] + half[other] <= wall.min[other] + 1e-6 ||
       position[other] - half[other] >= wall.max[other] - 1e-6))) continue;
    const low = wall.min[axis] - half[axis], high = wall.max[axis] + half[axis];
    if (sign > 0 && start <= low + 1e-6 && end > low) end = low;
    else if (sign < 0 && start >= high - 1e-6 && end < high) end = high;
    else if (start > low && start < high && sign * (start - wall.center[axis]) < 0) end = start;
  }
  position[axis] = end;
  return Math.abs(end - start - delta) > 1e-6;
}

function wallBounds(walls) {
  return walls.map(({ x, y, z, w, h, d }) => ({
    center: { x, y, z },
    min: { x: x - w / 2, y: y - h / 2, z: z - d / 2 },
    max: { x: x + w / 2, y: y + h / 2, z: z + d / 2 },
  }));
}

export class DoorPhysics {
  constructor(leaf, emit, layout = DOOR) {
    this.leaf = leaf;
    this.emit = emit;
    this.layout = layout;
    this.hinge = new Vector3(layout.x + layout.w / 2, layout.y, layout.z);
    this.inertia = 48 * layout.w ** 2 / 3;
    this.reset();
  }
  get opening() { return this.angle / FIRE_DOOR_ANGLES.open; }
  // moveHouse receives the rotating leaf at every angle and uses its extra
  // closed-plane obstacle only while the latch is seated.
  get passable() { return this.angle < -.015; }
  get moving() { return Math.abs(this.velocity) > .03 || Math.abs(this.shudder) > .001; }
  reset() { this.setTarget(0, true); }
  setTarget(angle, immediate = false) {
    this.target = clamp(angle, FIRE_DOOR_ANGLES.open, 0);
    this.detent = this.target !== 0;
    this.held = 0;
    if (this.target !== 0) this.latched = false;
    if (immediate) {
      this.angle = this.target;
      this.latched = this.angle === 0;
      this.velocity = this.shudder = this.shudderVelocity = this.creakAt = 0;
      this.actorId = undefined;
      this.sync();
    }
  }
  local(point, angle = this.angle) {
    const x = point.x - this.hinge.x, z = point.z - this.hinge.z;
    const c = Math.cos(angle), s = Math.sin(angle);
    return { x: c * x - s * z, z: s * x + c * z };
  }
  overlaps(point, angle, radius = .22) {
    if (point.y >= this.hinge.y + this.layout.h || point.y + 1.55 < this.hinge.y) return false;
    const { x, z } = this.local(point, angle);
    return Math.hypot(Math.max(0, x, -this.layout.w - x),
      Math.max(0, Math.abs(z) - this.layout.d / 2)) < radius;
  }
  makeRoomForPlayer(foot, next, { jump, units }) {
    // Give the opening leaf enough shoulder clearance while respecting the
    // current leaf, walls and other occupants. Closing still stops on contact.
    const { x, z } = this.local(foot, next);
    const edgeX = x - clamp(x, -this.layout.w, 0);
    const edgeZ = z - clamp(z, -this.layout.d / 2, this.layout.d / 2);
    const distance = Math.hypot(edgeX, edgeZ);
    const localX = distance ? edgeX / distance : 0;
    const localZ = distance ? edgeZ / distance : Math.sign(this.local(foot).z) || 1;
    const offset = .222 - distance;
    const sin = Math.sin(next), cos = Math.cos(next);
    const normalX = cos * localX + sin * localZ, normalZ = -sin * localX + cos * localZ;
    const options = { doorOpen: this.passable, doorAngle: this.angle, jump, units };
    // If the shortest displacement meets a prop, try sliding along its edge.
    for (const slide of [0, .012, -.012, .025, -.025, .048, -.048, .065, -.065]) {
      const dx = offset * normalX - slide * normalZ;
      const dz = offset * normalZ + slide * normalX;
      if (Math.hypot(dx, dz) > .075) continue;
      const candidate = { ...foot };
      if (shiftHouse(candidate, dx, dz, options) && !this.overlaps(candidate, next)) {
        Object.assign(foot, candidate);
        return true;
      }
    }
    return false;
  }
  shoulder(foot, dx, dz, dt) {
    if (this.latched || !this.overlaps(pointAt(foot, dx, dz), this.angle, .27)) return;
    const edge = this.local(foot);
    const travel = this.local(pointAt(foot, dx, dz));
    const push = edge.z - travel.z;
    if (edge.z < -.035 || push <= 0 || edge.x > -.1) return;
    const torque = Math.min(104, push / dt * 39) * clamp(-edge.x, .16, this.layout.w);
    this.velocity -= torque * dt / this.inertia;
    if (this.target !== FIRE_DOOR_ANGLES.open) this.detent = false;
    this.held = .42;
    this.actorId = "player";
  }
  contact(type, intensity, actorId) {
    const offset = this.layout.w * .73;
    // Creaks radiate from the fixed hinge and frame. Put the source in the
    // portal plane so the leaf does not acoustically occlude its own hinge.
    const hingeContact = type === "door-creak";
    this.emit(type, { x: this.hinge.x - (hingeContact ? .14 : offset * Math.cos(this.angle)),
      y: this.hinge.y + 1.05, z: this.hinge.z + (hingeContact ? 0 : offset * Math.sin(this.angle)) },
    "metal", intensity, this.hinge.y, actorId);
  }
  impulse(point, direction, strength = 1, actorId, bash = false) {
    const offset = this.local(point);
    const normalSpeed = Math.sin(this.angle) * direction.x + Math.cos(this.angle) * direction.z;
    const torque = clamp(-offset.x, .12, this.layout.w) * normalSpeed;
    this.shudderVelocity += Math.sign(torque || 1) * .78 * strength;
    if (!this.latched) this.velocity = clamp(this.velocity + torque * strength * 1.35, -3, 3);
    this.actorId = actorId;
    this.contact("door-shudder", .62 * strength, actorId);
    if (bash) this.contact("door-slam", .85 * strength, actorId ?? "infected");
  }
  sync() {
    if (this.leaf) {
      this.leaf.rotation.y = this.angle + this.shudder;
      this.leaf.updateWorldMatrix(true, true);
    }
  }
  step(dt, actors, playerMovement) {
    this.shudderVelocity += (-this.shudder * 520 - this.shudderVelocity * 13) * dt;
    this.shudder = clamp(this.shudder + this.shudderVelocity * dt, -.055, .055);
    if (Math.abs(this.shudder) + Math.abs(this.shudderVelocity) * .02 < .00025) {
      this.shudder = this.shudderVelocity = 0;
    }
    const previous = this.angle;
    this.held = Math.max(0, this.held - dt);
    this.creakAt -= dt;
    if (!this.latched) {
      const torque = this.detent ? (this.target - this.angle) * 125 :
        this.held ? 0 : 10 + Math.abs(this.angle) * 8;
      const drag = (this.detent ? 5.6 : this.velocity > 0 ? 4.4 : 2.1);
      this.velocity = clamp(this.velocity + (torque / this.inertia - drag * this.velocity) * dt, -2.8, 2.1);
      const next = clamp(this.angle + this.velocity * dt, FIRE_DOOR_ANGLES.open, 0);
      const player = playerMovement?.foot;
      const blocks = actor => this.overlaps(actor, next) && (!this.overlaps(actor, this.angle) || this.velocity > 0);
      const blocked = actors.some(actor => actor !== player && blocks(actor)) ||
        (player && blocks(player) &&
          !(this.detent && next < this.angle && this.makeRoomForPlayer(player, next, playerMovement)));
      if (blocked) {
        this.velocity *= -.15;
      } else {
        this.angle = next;
        if (next === 0 && this.velocity >= 0 && !this.detent) {
          this.latched = true;
          this.contact("door-slam", clamp(.34 + .37 * this.velocity, .34, 1.4), this.actorId ?? "player");
          this.shudderVelocity += .21 + .38 * this.velocity;
          this.velocity = 0;
        } else if (next === FIRE_DOOR_ANGLES.open && this.velocity < 0) {
          this.velocity *= -.18;
        }
        if (this.detent && Math.abs(this.velocity) < 1e-4 && Math.abs(this.angle - this.target) < 1e-4) {
          this.angle = this.target;
          this.velocity = 0;
        }
      }
      if (Math.abs(this.velocity) > .17 && this.creakAt <= 0) {
        this.contact("door-creak", clamp(Math.abs(this.velocity) * .58, .19, .83), this.actorId ?? "player");
        this.creakAt = .46;
      }
    }
    if (previous !== this.angle || this.shudder || this.leaf?.rotation.y !== this.angle) this.sync();
  }
}

export class CartPhysics {
  constructor(mesh, emit, layout = CORRIDOR_CART, obstacle) {
    this.mesh = mesh;
    this.emit = emit;
    this.layout = layout;
    this.obstacle = obstacle;
    this.home = vector(layout);
    this.position = this.home.clone();
    this.velocity = new Vector3();
    this.meshYawOffset = mesh ? mesh.rotation.y - layout.yaw : 0;
    this.reset();
  }
  reset() {
    this.position.copy(this.home);
    this.velocity.set(0, 0, 0);
    this.yaw = this.layout.yaw;
    this.caster = this.spin = this.travel = this.lastSqueak = 0;
    this.actorId = undefined;
    this.sync();
  }
  sync() {
    if (this.obstacle) {
      const c = Math.abs(Math.cos(this.yaw)), s = Math.abs(Math.sin(this.yaw));
      const { w, h, d } = this.layout;
      Object.assign(this.obstacle, { x: this.position.x, y: this.position.y + h / 2,
        z: this.position.z, w: w * c + d * s, d: d * c + w * s });
    }
    if (this.mesh) {
      this.mesh.position.copy(this.position);
      this.mesh.rotation.y = this.yaw + this.meshYawOffset;
      this.mesh.updateWorldMatrix(true, true);
    }
  }
  impulse(point, direction, strength = 1, actorId = "player") {
    const x = point.x - this.position.x, z = point.z - this.position.z;
    this.velocity.x += direction.x * strength;
    this.velocity.z += direction.z * strength;
    this.velocity.clampLength(0, 4.5);
    this.spin = clamp(this.spin + (z * direction.x - x * direction.z) * strength * 2.1, -4, 4);
    this.actorId = actorId;
  }
  distance(point) {
    if (point.y + 1.38 < this.position.y || point.y > this.position.y + this.layout.h) return Infinity;
    const x = point.x - this.position.x, z = point.z - this.position.z;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return Math.hypot(Math.max(0, Math.abs(c * x - s * z) - this.layout.w / 2),
      Math.max(0, Math.abs(s * x + c * z) - this.layout.d / 2));
  }
  contact(type, strength, wall) {
    this.emit(type, { x: this.position.x, y: this.position.y + (wall ? .44 : .12), z: this.position.z },
      "metal", strength, this.position.y, this.actorId);
  }
  step(dt, walls, ground) {
    const speed = this.velocity.length();
    if (speed < .018 && Math.abs(this.spin) < .025) {
      this.velocity.set(0, 0, 0);
      this.spin = 0;
      return;
    }
    if (speed > .04) {
      const wheelTarget = Math.atan2(this.velocity.x, this.velocity.z) - this.yaw;
      this.caster += wrap(wheelTarget - this.caster) * (1 - Math.exp(-8 * dt));
    }
    const crooked = this.yaw + this.caster + .13;
    this.velocity.x += Math.cos(crooked) * speed * .32 * dt;
    this.velocity.z -= Math.sin(crooked) * speed * .32 * dt;
    this.spin += speed * (.23 + .43 * Math.sin(this.caster)) * dt;
    const nextYaw = wrap(this.yaw + this.spin * dt);
    const c = Math.abs(Math.cos(nextYaw)), s = Math.abs(Math.sin(nextYaw));
    const { w, h, d } = this.layout;
    const half = { x: (w * c + d * s) / 2, y: h / 2, z: (d * c + w * s) / 2 };
    this.position.y += h / 2;
    // Keep the static jamb clearance when the footprint widens during a turn.
    if (walls.some(({ min, max }) => axes.every(axis =>
      this.position[axis] + half[axis] > min[axis] + .002 &&
      this.position[axis] - half[axis] < max[axis] - .002))) {
      this.spin *= -.32;
      const priorC = Math.abs(Math.cos(this.yaw)), priorS = Math.abs(Math.sin(this.yaw));
      half.x = (w * priorC + d * priorS) / 2;
      half.z = (d * priorC + w * priorS) / 2;
    } else this.yaw = nextYaw;
    let impact = 0;
    for (const axis of ["x", "z"]) {
      if (moveAgainstWalls(this.position, half, axis, this.velocity[axis] * dt, walls)) {
        impact += Math.abs(this.velocity[axis]);
        this.velocity[axis] *= -.24;
        this.spin *= -.46;
      }
    }
    this.position.y = ground(this.position.x, this.position.z, this.position.y - h / 2);
    const friction = surfaceAt(this.position).friction;
    this.velocity.multiplyScalar(Math.exp(-(.90 + friction * .88) * dt));
    this.spin *= Math.exp(-2.45 * dt);
    this.travel += speed * dt;
    this.lastSqueak -= dt;
    if (impact > .085) this.contact("cart-scrape", clamp(impact * .73, .18, 1.45), true);
    if (this.travel > .19 && speed > .19) {
      this.contact("cart-roll", clamp(speed * .46, .16, .86));
      this.travel = 0;
    }
    if (speed > .38 && this.lastSqueak <= 0) {
      this.contact("cart-squeak", clamp(speed * .32 + .12 * Math.abs(this.spin), .16, .73));
      this.lastSqueak = .66;
    }
    this.sync();
  }
}

const bounce = { metal: .34, glass: .25, wood: .17, cardboard: .09, debris: .20 };
export class ClutterPhysics {
  constructor(mesh, emit, { mass = 1.3, material = "debris", size, center, floorY } = {}) {
    this.mesh = mesh;
    this.emit = emit;
    this.mass = mass;
    this.material = material;
    const bounds = new Box3().setFromObject(mesh, true);
    this.home = vector(center ?? bounds.getCenter(new Vector3()));
    this.homePose = mesh.getWorldQuaternion(new Quaternion());
    this.inverseHomePose = this.homePose.clone().invert();
    this.localCenter = mesh.worldToLocal(this.home.clone());
    this.homeHalf = vector(size ?? bounds.getSize(new Vector3())).multiplyScalar(.5);
    this.initialFloor = floorY ?? this.home.y - this.homeHalf.y;
    this.position = this.home.clone();
    this.orientation = new Quaternion();
    this.velocity = new Vector3();
    this.spin = new Vector3();
    this.reset();
  }
  reset() {
    this.position.copy(this.home);
    this.orientation.copy(this.homePose);
    this.velocity.set(0, 0, 0);
    this.spin.set(0, 0, 0);
    this.restTime = 0;
    this.floorY = this.initialFloor;
    this.sleeping = true;
    this.currentHalf = null;
    this.actorId = undefined;
    this.sync();
  }
  sync() {
    const mesh = this.mesh;
    const parentPose = mesh.parent?.getWorldQuaternion(new Quaternion()).invert();
    mesh.quaternion.copy(this.orientation);
    if (parentPose) mesh.quaternion.premultiply(parentPose);
    const origin = mesh.parent ? mesh.parent.worldToLocal(this.position.clone()) : this.position.clone();
    mesh.position.copy(origin.sub(this.localCenter.clone().multiply(mesh.scale).applyQuaternion(mesh.quaternion)));
    mesh.updateWorldMatrix(true, true);
  }
  impulse(point, direction, strength = 1, actorId = "player") {
    this.sleeping = false;
    this.restTime = 0;
    this.actorId = actorId;
    const velocity = vector(direction).multiplyScalar(strength / this.mass);
    this.velocity.add(velocity).clampLength(0, 7);
    this.spin.add(vector(point).sub(this.position).cross(velocity)
      .multiplyScalar(2 / Math.max(.04, this.homeHalf.lengthSq()))).clampLength(0, 18);
  }
  contact(strength) {
    this.emit("clutter-bounce", this.position, this.material,
      clamp(strength * .28, .12, 1.25), this.floorY, this.actorId);
  }
  step(dt, walls, ground) {
    if (this.sleeping) return;
    const speed = this.spin.length();
    const rotation = this.orientation.clone();
    if (speed > .001) rotation.premultiply(new Quaternion().setFromAxisAngle(this.spin.clone().normalize(), speed * dt));
    const m = new Matrix4().makeRotationFromQuaternion(rotation.clone().multiply(this.inverseHomePose)).elements;
    const { x, y, z } = this.homeHalf;
    const half = {
      x: x * Math.abs(m[0]) + y * Math.abs(m[4]) + z * Math.abs(m[8]),
      y: x * Math.abs(m[1]) + y * Math.abs(m[5]) + z * Math.abs(m[9]),
      z: x * Math.abs(m[2]) + y * Math.abs(m[6]) + z * Math.abs(m[10]),
    };
    if (!walls.some(({ min, max }) => axes.every(axis => this.position[axis] + half[axis] > min[axis] &&
      this.position[axis] - half[axis] < max[axis]))) this.orientation.copy(rotation);
    else {
      half.x = this.currentHalf?.x ?? x;
      half.y = this.currentHalf?.y ?? y;
      half.z = this.currentHalf?.z ?? z;
      this.spin.multiplyScalar(.7);
    }
    this.currentHalf = half;
    this.velocity.y -= gravity * dt;
    let impact = 0;
    for (const axis of axes) {
      if (moveAgainstWalls(this.position, half, axis, this.velocity[axis] * dt, walls)) {
        impact += Math.abs(this.velocity[axis]);
        this.velocity[axis] *= -.31;
        this.spin.multiplyScalar(.63);
      }
    }
    this.floorY = ground(this.position.x, this.position.z, this.floorY);
    const grounded = this.position.y <= this.floorY + half.y;
    if (grounded) {
      this.position.y = this.floorY + half.y;
      const falling = -this.velocity.y;
      if (falling > .65) impact += falling;
      this.velocity.y = falling > .53 ? falling * (bounce[this.material] ?? .2) : 0;
      this.velocity.x *= Math.exp(-4.7 * dt);
      this.velocity.z *= Math.exp(-4.7 * dt);
      this.spin.multiplyScalar(Math.exp(-5.6 * dt));
    } else this.spin.multiplyScalar(Math.exp(-.85 * dt));
    if (impact > .29) this.contact(impact * Math.sqrt(this.mass));
    this.restTime = grounded && this.velocity.lengthSq() < .007 && this.spin.lengthSq() < .018 ? this.restTime + dt : 0;
    if (this.restTime > .33) {
      this.sleeping = true;
      this.velocity.set(0, 0, 0);
      this.spin.set(0, 0, 0);
    }
    this.sync();
  }
}

export class PendulumPhysics {
  constructor(mesh, emit, { light, floorY = 0, length = .55, damping = 1.7, onAimChanged } = {}) {
    this.mesh = mesh;
    this.emit = emit;
    this.light = light;
    this.length = length;
    this.damping = damping;
    this.floorY = floorY;
    this.onAimChanged = onAimChanged;
    this.shadowAge = 1;
    this.soundAge = 1;
    this.pivot = mesh.getWorldPosition(new Vector3());
    this.base = mesh.quaternion.clone();
    this.lightHome = light?.position.clone();
    this.targetHome = light?.target?.position.clone();
    this.angle = new Vector3();
    this.velocity = new Vector3();
  }
  impulse(direction, strength) {
    this.velocity.x -= direction.z * strength;
    this.velocity.z += direction.x * strength;
    this.velocity.clampLength(0, 1.25);
    if (strength > .06 && this.soundAge >= .28) {
      this.emit("lamp-sway", this.pivot, "metal", Math.min(.6, strength), this.floorY);
      this.soundAge = 0;
    }
  }
  reset() {
    this.angle.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this.soundAge = 1;
    this.sync();
  }
  sync() {
    const delta = new Quaternion();
    const swinging = this.angle.lengthSq() > 0;
    if (swinging) delta.setFromAxisAngle(this.angle.clone().normalize(), this.angle.length());
    this.mesh.quaternion.copy(delta).multiply(this.base);
    this.mesh.updateWorldMatrix(true, true);
    if (this.light) {
      this.light.position.copy(this.lightHome);
      if (swinging) this.light.position.sub(this.pivot).applyQuaternion(delta).add(this.pivot);
      if (this.targetHome) {
        this.light.target.position.copy(this.targetHome);
        if (swinging) this.light.target.position.sub(this.pivot).applyQuaternion(delta).add(this.pivot);
        this.light.target.updateWorldMatrix(true, false);
      }
      this.light.updateWorldMatrix(true, false);
      this.onAimChanged?.(this.light);
      if (this.light.shadow && this.light.castShadow && (!swinging || this.shadowAge >= 1 / 18)) {
        this.light.shadow.needsUpdate = true;
        this.shadowAge = 0;
      }
    }
  }
  step(dt) {
    this.shadowAge += dt;
    this.soundAge += dt;
    if (this.velocity.lengthSq() + this.angle.lengthSq() === 0) return;
    this.velocity.addScaledVector(this.angle, -gravity / this.length * dt).multiplyScalar(Math.exp(-this.damping * dt));
    this.angle.addScaledVector(this.velocity, dt);
    if (this.velocity.lengthSq() + this.angle.lengthSq() < .000004) this.reset();
    else this.sync();
  }
}

export function createWorldPhysics({ bus, leaf, walls = WALLS, floorAt = houseFloor, onDoorDust } = {}) {
  const clutter = [], pendulums = [], solids = wallBounds(walls);
  let accumulator = 0, cart, tick = 0;
  function disturb(point, strength, radius) {
    for (const body of pendulums) {
      const direction = body.pivot.clone().sub(point);
      const range = direction.length();
      if (range >= radius) continue;
      if (direction.x ** 2 + direction.z ** 2 < .0001) direction.x = .1;
      body.impulse(direction.normalize(), strength * (1 - range / radius) ** 2);
    }
  }
  function emit(type, position, surface, intensity, floorY, actorId) {
    const event = bus?.emitInteraction({ type, position, surface, intensity, floorY, actorId });
    if (type === "door-shudder" || (type === "door-slam" && (!actorId || actorId === "player")))
      onDoorDust?.({ x: position.x, y: DOOR.y + DOOR.h - .04, z: DOOR.z }, intensity, event?.id ?? tick);
    if (type === "door-slam") disturb(position, intensity * .8, 4.5);
  }
  const door = new DoorPhysics(leaf, emit);
  const shotMeshes = [];
  const shotBodies = new WeakMap();
  let wallAngle, contacts = solids;
  function wallsAtDoor() {
    if (door.angle === wallAngle) return contacts;
    wallAngle = door.angle;
    const c = Math.cos(wallAngle), s = Math.sin(wallAngle), span = DOOR.w / 4;
    const pieces = [0, 1, 2, 3].map(i => ({
      x: door.hinge.x - (i + .5) * span * c, y: DOOR.y + DOOR.h / 2,
      z: DOOR.z + (i + .5) * span * s, h: DOOR.h,
      w: span * Math.abs(c) + DOOR.d * Math.abs(s),
      d: span * Math.abs(s) + DOOR.d * Math.abs(c),
    }));
    contacts = solids.concat(wallBounds(pieces));
    return contacts;
  }
  function bind(mesh, body) {
    mesh?.traverse(child => {
      if (!child.isMesh) return;
      shotMeshes.push(child);
      shotBodies.set(child, body);
    });
    return body;
  }
  bind(leaf, door);
  return {
    door,
    get cart() { return cart; },
    bindCart(mesh, layout, obstacle) {
      cart = new CartPhysics(mesh, emit, layout, obstacle);
      return bind(mesh, cart);
    },
    bindClutter(mesh, options) {
      const body = bind(mesh, new ClutterPhysics(mesh, emit, options));
      clutter.push(body);
      return body;
    },
    bindFixture(mesh, options) {
      const body = new PendulumPhysics(mesh, emit, options);
      pendulums.push(body);
      return body;
    },
    get shotMeshes() { return shotMeshes; },
    isDoorMesh(mesh) { return shotBodies.get(mesh) === door; },
    // Feed the accepted combat raycast result. Wall/target ordering stays in combat.
    hit(mesh, point, direction, strength = 1) {
      const body = shotBodies.get(mesh);
      body?.impulse(point, direction, strength * (body === door ? .64 : body === cart ? .82 : 2.25), "player");
      return Boolean(body);
    },
    shot(point, strength = 1) { disturb(point, strength, 5.1); },
    bashDoor(point, direction, strength = 1, actorId = "infected") {
      door.impulse(point, direction, strength, actorId, true);
    },
    playerMove(foot, dx, dz, dt, { jump = 0, actorId = "player" } = {}) {
      const distance = Math.hypot(dx, dz);
      if (distance <= 1e-7 || !(dt > 0)) return { x: dx, z: dz };
      const position = { ...foot, y: foot.y + jump };
      const direction = { x: dx / distance, y: .25, z: dz / distance };
      const attempted = pointAt(position, dx, dz);
      door.shoulder(position, dx, dz, dt);
      for (const body of clutter) {
        const p = body.position, radius = Math.min(.43, Math.hypot(body.homeHalf.x, body.homeHalf.z)) + .16;
        if (p.y - body.homeHalf.y > position.y + .35 || p.y + body.homeHalf.y < position.y ||
            Math.hypot(p.x - attempted.x, p.z - attempted.z) > radius ||
            (p.x - foot.x) * dx + (p.z - foot.z) * dz <= 0) continue;
        const alreadyMoving = body.velocity.dot(vector(direction));
        const amount = Math.max(0, 1.35 + distance / dt * .48 - alreadyMoving) * dt * body.mass * 13;
        if (amount > 0) body.impulse(attempted, direction, amount, actorId);
      }
      for (const body of pendulums) {
        if (Math.abs(body.pivot.y - body.length - position.y - 1.48) > .32 ||
            Math.hypot(body.pivot.x - attempted.x, body.pivot.z - attempted.z) > .28) continue;
        body.impulse(direction, Math.min(1.6, distance / dt) * dt * 5);
      }
      if (!cart || cart.distance(attempted) >= .22 || cart.distance(attempted) >= cart.distance(position) + .0001) {
        return { x: dx, z: dz };
      }
      cart.impulse(position, direction, Math.min(3.2, distance / dt) * dt * 9, actorId);
      const x = cart.distance(pointAt(position, dx, 0)) >= .22 ? dx : 0;
      const z = cart.distance(pointAt(position, x, dz)) >= .22 ? dz : 0;
      return { x, z };
    },
    update(dt, actors = [], playerMovement) {
      if (!(dt > 0) || !Number.isFinite(dt)) return;
      accumulator += Math.min(dt, .25);
      while (accumulator + 1e-9 >= PHYSICS_STEP) {
        accumulator -= PHYSICS_STEP;
        tick++;
        door.step(PHYSICS_STEP, actors, playerMovement);
        // The stationary jamb is already in WALLS. Add the rotating steel leaf
        // as short boxes so mobile props cannot roll through the closed portal.
        const walls = wallsAtDoor();
        cart?.step(PHYSICS_STEP, walls, floorAt);
        for (const body of clutter) body.step(PHYSICS_STEP, walls, floorAt);
        for (const body of pendulums) body.step(PHYSICS_STEP);
      }
    },
    reset() {
      accumulator = tick = 0;
      door.reset();
      cart?.reset();
      for (const body of clutter) body.reset();
      for (const body of pendulums) body.reset();
    },
  };
}
