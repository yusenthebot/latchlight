import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, SpotLight, Vector3 } from "three/webgpu";
import { createInteractionBus } from "../src/interaction-bus.js";
import { canUseFireDoor } from "../src/solo-field.js";
import { CORRIDOR_CART, DOOR, FIRE_DOOR_ANGLES, FURNITURE, RISE, WALLS, moveHouse } from "../src/solo-layout.js";
import { bindUtilityCart } from "../src/supply-cart.js";
import { createWorldPhysics, PHYSICS_STEP, stepContact } from "../src/world-physics.js";

function rig(options = {}) {
  const bus = createInteractionBus({ route: (ear, event) => ({
    range: Math.hypot(ear.x - event.position.x, ear.y - event.position.y, ear.z - event.position.z),
    gain: 1, cutoff: 16000,
  }) });
  const events = [], dust = [], leaf = new Group();
  leaf.position.set(DOOR.x + DOOR.w / 2, DOOR.y, DOOR.z);
  const steel = block(DOOR.w, DOOR.h, DOOR.d);
  steel.position.set(-DOOR.w / 2, DOOR.h / 2, 0);
  leaf.add(steel);
  bus.subscribe(event => events.push(event));
  const physics = createWorldPhysics({ bus, leaf, onDoorDust: (...values) => dust.push(values), ...options });
  return { physics, leaf, steel, bus, events, dust };
}

const block = (w, h, d) => new Mesh(new BoxGeometry(w, h, d), new MeshBasicMaterial());
const point = (x, y, z) => new Vector3(x, y, z);
const tick = (world, count, actors) => {
  for (let i = 0; i < count; i++) world.update(PHYSICS_STEP, actors);
};

test("the latched leaf takes impact flex, sound and lintel dust synchronously", () => {
  const { physics, events, leaf, steel, dust } = rig();
  const strike = point(DOOR.x - .35, 1, DOOR.z), direction = point(0, 0, 1);
  assert(physics.isDoorMesh(steel));
  assert(physics.hit(steel, strike, direction));
  assert.equal(events[0].type, "door-shudder");
  assert.equal(events[0].actorId, "player");
  assert.equal(dust.length, 1);
  physics.bashDoor(strike, direction, 1.1, "resident-2");
  assert.deepEqual(events.slice(1).map(event => event.type), ["door-shudder", "door-slam"]);
  assert(events.slice(1).every(event => event.actorId === "resident-2"));
  assert.equal(dust.length, 2);
  assert.equal(dust[1][0].y, DOOR.h - .04);
  tick(physics, 2);
  assert(Math.abs(leaf.rotation.y) > .005 && Math.abs(leaf.rotation.y) < .055);
  assert.equal(physics.door.angle, 0);
  assert.equal(physics.door.passable, false);
  tick(physics, 150);
  assert.equal(leaf.rotation.y, 0);
});

test("an ajar leaf gives under sustained shoulder load and creeps home without cutting through actors", () => {
  const { physics, events, leaf } = rig();
  const door = physics.door;
  door.setTarget(FIRE_DOOR_ANGLES.ajar, true);
  const offset = .8, c = Math.cos(door.angle), s = Math.sin(door.angle);
  const foot = point(door.hinge.x - offset * c + .23 * s, 0, door.hinge.z + offset * s + .23 * c);
  const initial = door.angle;
  for (let i = 0; i < 14; i++) {
    physics.playerMove(foot, -.055 * s, -.055 * c, PHYSICS_STEP);
    tick(physics, 1);
  }
  assert(door.angle < initial - .02);
  const creak = events.find(event => event.type === "door-creak");
  assert(creak);
  assert.equal(creak.position.z, DOOR.z);
  assert.equal(leaf.rotation.y, door.angle);
  const blocker = point(DOOR.x - .3, 0, DOOR.z + .11);
  tick(physics, 350, [blocker]);
  assert(!door.latched);
  tick(physics, 320);
  assert.equal(door.angle, 0);
  assert(door.latched);
  assert(events.some(event => event.type === "door-slam"));
});

test("shouldering the opening fire door preserves its full-open target", () => {
  const { physics } = rig();
  const door = physics.door;
  door.setTarget(FIRE_DOOR_ANGLES.ajar, true);
  door.setTarget(FIRE_DOOR_ANGLES.open);
  const c = Math.cos(door.angle), s = Math.sin(door.angle);
  const foot = point(door.hinge.x - .8 * c + .23 * s, 0, door.hinge.z + .8 * s + .23 * c);
  physics.playerMove(foot, -.055 * s, -.055 * c, PHYSICS_STEP);
  assert.equal(door.actorId, "player");
  tick(physics, 520);
  assert.ok(door.opening > .95);
});

test("both fire-door detents come to exact rest", () => {
  const { physics, leaf } = rig();
  const door = physics.door;
  for (const angle of [FIRE_DOOR_ANGLES.ajar, FIRE_DOOR_ANGLES.open]) {
    door.setTarget(angle);
    tick(physics, 600);
    assert.equal(door.angle, angle);
    assert.equal(door.velocity, 0);
    assert.equal(leaf.rotation.y, angle);
  }
});

test("both faces of the fire door accept close, distant and off-centre aim", () => {
  const canUse = (x, y, z, yaw, pitch = -.24) => canUseFireDoor(
    { x, y, z }, { x, y: y + 1.55, z },
    { x: -Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) },
  );
  for (const side of [-1, 1]) {
    const facing = side === 1 ? 0 : Math.PI;
    for (const distance of [.28, .4, 1.2, 2.2]) {
      for (const yaw of [-.53, 0, .61]) {
        assert(canUse(1.28, 0, DOOR.z + side * distance, facing + yaw),
          `door at ${distance} m, side ${side}, yaw ${yaw}`);
      }
    }
    assert(!canUse(1.28, 0, DOOR.z + side * 2.26, facing));
    assert(!canUse(1.28, 0, DOOR.z + side, facing + Math.PI));
    assert(!canUse(1.28, RISE, DOOR.z + side, facing));
  }
  assert(!canUse(-.50, 0, -1.10, Math.atan2(-1.87, .50)), "the Duty Records wall must occlude the door");
});

test("an opening detent gives a vestibule-side player room without clipping or moving other actors", () => {
  const { physics } = rig();
  const door = physics.door;
  for (const x of [1.10, 1.36]) {
    const start = { x, z: DOOR.z - .4, y: 0 };
    const foot = { ...start };
    const upstairs = { ...start, y: RISE };
    door.setTarget(FIRE_DOOR_ANGLES.open);
    for (let i = 0; i < 600; i++) {
      physics.update(PHYSICS_STEP, [foot, upstairs], { foot, jump: 0, units: [] });
      assert(!door.overlaps(foot, door.angle), "the moving leaf penetrated the player");
    }
    assert.equal(door.angle, FIRE_DOOR_ANGLES.open);
    assert.equal(door.velocity, 0);
    assert(foot.z < start.z);
    assert.deepEqual(upstairs, { ...start, y: RISE });
    physics.reset();
  }

  const blocker = { x: 1.32, z: DOOR.z + .1, y: 0 };
  door.setTarget(FIRE_DOOR_ANGLES.open, true);
  door.setTarget(0);
  for (let i = 0; i < 350; i++) {
    physics.update(PHYSICS_STEP, [blocker], { foot: blocker, jump: 0, units: [] });
  }
  assert(!door.latched, "the leaf should not latch through a closing obstruction");
  assert.deepEqual(blocker, { x: 1.32, z: DOOR.z + .1, y: 0 });
});

test("cart blocks a shoulder step, rolls, slews and scrapes along the real vestibule wall", () => {
  const { physics, bus, events } = rig();
  const mesh = block(.48, .88, .86);
  mesh.position.set(CORRIDOR_CART.x, 0, CORRIDOR_CART.z);
  const body = physics.bindCart(mesh);
  const foot = point(CORRIDOR_CART.x - .56, 0, CORRIDOR_CART.z + .19);
  const attempt = physics.playerMove(foot, .18, 0, .05);
  assert.equal(attempt.x, 0);
  const wall = WALLS.find(solid => solid.id === "stair-north-seal");
  assert(wall);
  physics.hit(mesh, point(body.position.x, .45, body.position.z - .28), point(1, 0, -.6), 2.9);
  const startY = body.yaw;
  tick(physics, 175);
  const scrape = events.find(event => event.type === "cart-scrape");
  assert(scrape);
  assert(bus.hear(point(CORRIDOR_CART.x, 1, CORRIDOR_CART.z), scrape));
  assert.equal(scrape.actorId, "player");
  assert(events.some(event => event.type === "cart-roll"));
  assert(events.some(event => event.type === "cart-squeak"));
  assert.notEqual(body.yaw, startY);
  assert(body.position.x <= wall.x - wall.w / 2);
  assert(mesh.position.equals(body.position));
  tick(physics, 500);
  assert.equal(body.velocity.length(), 0);
  physics.reset();
  assert.equal(body.position.z, CORRIDOR_CART.z);
});

test("clutter tumbles, makes material contact and sleeps deterministically", () => {
  function simulate(grouping) {
    const { physics, events } = rig({ walls: [] });
    const mesh = block(.18, .13, .12);
    mesh.position.set(.7, .092, .9);
    const body = physics.bindClutter(mesh, { mass: .45, material: "glass" });
    physics.hit(mesh, point(.67, .15, .87), point(.4, .6, -.4), 1.2);
    const initial = body.orientation.clone();
    for (let i = 0; i < 12 / grouping; i++) physics.update(PHYSICS_STEP * grouping);
    assert(body.position.y > .14);
    assert(body.orientation.angleTo(initial) > .06);
    for (let i = 0; i < 360 / grouping; i++) physics.update(PHYSICS_STEP * grouping);
    assert(body.sleeping);
    assert(body.position.y > .02);
    const collisions = events.filter(event => event.type === "clutter-bounce");
    assert(collisions.length > 0);
    assert(collisions.every(event => event.surface === "glass" && event.actorId === "player"));
    return [body.position.toArray(), body.orientation.toArray(), events];
  }
  assert.deepEqual(simulate(1), simulate(3));
});

test("the bound cart also moves the authored movement collision and its shelf dressing", () => {
  const { physics } = rig();
  const scene = new Group(), root = new Group(), cloth = new Group();
  root.position.set(CORRIDOR_CART.x, 0, CORRIDOR_CART.z);
  cloth.position.set(CORRIDOR_CART.x, .3, CORRIDOR_CART.z);
  scene.add(root, cloth);
  const authored = FURNITURE.find(body => body.id === CORRIDOR_CART.id);
  const original = { ...authored };
  try {
    const cart = bindUtilityCart(physics, root, cloth);
    const player = point(CORRIDOR_CART.x - .07, 0, CORRIDOR_CART.z + .77);
    moveHouse(player, 0, -.30);
    assert(player.z > CORRIDOR_CART.z + .61, "the cart blocks the initial crossing");
    cart.impulse(cart.position, point(0, 0, -1), 3.1);
    tick(physics, 125);
    assert(cart.position.z < CORRIDOR_CART.z - .68);
    assert.equal(authored.z, cart.position.z);
    assert.equal(cloth.parent, root);
    assert(closeTo(cloth.getWorldPosition(point(0, 0, 0)).z, cart.position.z));
    moveHouse(player, 0, -.3);
    assert(player.z < .71, "the original cart position clears");
  } finally {
    Object.assign(authored, original);
  }
});

const closeTo = (a, b) => Math.abs(a - b) < 1e-8;

test("a light and its shadow aim follow the damped fixture pivot and return to rest", () => {
  const { physics, events } = rig();
  const fixture = new Group(), light = new SpotLight();
  fixture.position.set(1.4, 2.7, -.8);
  light.position.set(1.4, 2.52, -.8);
  light.target.position.set(1.2, .1, -1.7);
  const target = light.target.position.clone();
  light.castShadow = true;
  const pendulum = physics.bindFixture(fixture, { light, floorY: 0 });
  physics.shot(point(1.56, 1.3, -.3), 1.5);
  assert(events.some(event => event.type === "lamp-sway"));
  tick(physics, 16);
  assert(pendulum.angle.length() > .022);
  assert(light.target.position.distanceTo(target) > .02);
  assert.equal(light.shadow.needsUpdate, true);
  tick(physics, 420);
  assert.equal(pendulum.angle.length(), 0);
  assert(light.target.position.equals(target));
  physics.shot(point(1.56, 1.3, -.3), 1.1);
  tick(physics, 10);
  physics.reset();
  assert(light.target.position.equals(target));
});

test("floor probes prefer actual debris and metal treads before first-floor puddles", () => {
  const wet = point(.85, .01, .85);
  assert.deepEqual(stepContact(wet, "tile"), { type: "puddle-step", surface: "wet" });
  assert.equal(stepContact(wet, "tile", true).type, "debris-crunch");
  assert.equal(stepContact(wet, "debris").type, "debris-crunch");
  assert.equal(stepContact(wet, "metal").type, "metal-step");
  assert.equal(stepContact(point(.85, 2.94, .85), "tile").type, "footstep");
  assert.equal(stepContact(point(1.5, 0, 4.9), "tile").type, "footstep");
});
