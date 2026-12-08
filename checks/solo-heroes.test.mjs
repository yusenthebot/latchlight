import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Group, Mesh, Ray, Vector3 } from "three/webgpu";
import { geometryGLTF } from "../tools/infected-rigs.mjs";
import { houseSoundRoute } from "../src/acoustics-indoor.js";
import { createInteractionBus } from "../src/interaction-bus.js";
import { houseActorGround } from "../src/solo-actor-ground.js";
import { createHeroActor, resolveHeroClips } from "../src/solo-hero-actor.js";
import { createSoloHeroDirector } from "../src/solo-hero-director.js";
import { newHeroTrauma, recordHeroTrauma, traceHeroCapsule } from "../src/solo-hero-physics.js";
import { createRagdollWorld, initializeRagdollPhysics } from "../src/ragdoll-rapier.js";
import { loadSoloHeroes } from "../src/solo-heroes.js";
import { DOOR, FIRE_DOOR_ANGLES, RISE, SPAWNS, STAIRS, houseFloor, surfaceAt } from "../src/solo-layout.js";

await initializeRagdollPhysics();
const fallback = await geometryGLTF("infected/custodian_hero.glb");
const vec = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const dt = 1 / 60;

function fixture(wallHit = () => true) {
  const units = SPAWNS.map(spec => createHeroActor(spec, fallback, true));
  const events = [], bashes = [], lands = [];
  const world = {
    surfaceAt, doorPassable: false, doorAngle: 0,
    physics: { door: { latched: true }, bashDoor: (...args) => bashes.push(args) },
  };
  const bus = createInteractionBus({ route: (a, b) => houseSoundRoute(a, b, world.doorPassable) });
  bus.subscribe(event => events.push(event));
  const director = createSoloHeroDirector(units, world, bus, wallHit, undefined, createRagdollWorld(world));
  const player = vec(1.37, 0, DOOR.z + .65), eye = vec();
  function advance(frames) {
    eye.copy(player).y += 1.58;
    const damage = [];
    for (let i = 0; i < frames; i++)
      damage.push(...director.tick(dt, eye, player, eye, (actor, point) => lands.push([actor.id, point.clone()])));
    return damage;
  }
  function shoot(actor, region, directness = 1) {
    const capsule = actor.volumes.find(v => v.region === region);
    return director.hit(actor, { capsule, directness, point: capsule.b.clone() }, vec(0, 0, -1), true);
  }
  return { units, advance, director, bus, player, world, events, shoot, bashes, lands };
}

test("role assets load independently with private skeletons", async () => {
  const scene = new Group();
  const parsed = [];
  const loader = {
    async parseAsync(bytes, path) { parsed.push([bytes.byteLength, path]); return fallback; },
  };
  const request = async path => new Response(new Uint8Array(path === SPAWNS[0].asset ? 1 : 2));
  const [lower, upper] = await loadSoloHeroes(scene, { request, loader });
  assert.deepEqual(parsed.sort((a,b)=>a[0]-b[0]), [[1, "assets/infected/"], [2, "assets/infected/"]]);
  assert.deepEqual([lower.fallback, upper.fallback], [false, false]);
  assert.deepEqual(scene.children.map(node => node.name), SPAWNS.map(spawn => spawn.id));
  assert.notEqual(lower.head, upper.head);
});

for (const status of [204, 404, 410, 500]) {
  test(`a role asset with HTTP ${status} fails startup without a legacy request`, async () => {
    const scene = new Group();
    const requested = [];
    const request = async path => {
      requested.push(path);
      return new Response(null, { status });
    };
    await assert.rejects(loadSoloHeroes(scene, { request }), new RegExp(`hero_downstairs\\.glb: HTTP ${status}`));
    assert.deepEqual(requested, SPAWNS.map(spec => spec.asset));
    assert.equal(scene.children.length, 0);
  });
}

test("all ten exact mocap roles take precedence over legacy aliases", () => {
  const aliases = resolveHeroClips(fallback.animations);
  const exact = { name: "Stalk_Limp" };
  assert.equal(resolveHeroClips([...fallback.animations, exact]).stalk_limp, exact);
  assert.equal(Object.keys(aliases).length, 10);
  assert.equal(aliases.lunge_reach.name, "attack");
  assert.equal(aliases.collapse_death.name, "death");
});

test("capsule entry honors walls, parallel rays, grazing, and segment boundaries", () => {
  const capsule = { a: vec(0, 0, 0), b: vec(0, 1, 0), radius: .1 };
  const ray = new Ray(vec(0, .5, -1), vec(0, 0, 1));
  assert.equal(traceHeroCapsule(ray, capsule, .8), null);
  const hit = traceHeroCapsule(ray, capsule, 2);
  assert.ok(Math.abs(hit.distance - .9) < 1e-6 && hit.directness > .99);
  ray.origin.set(.099, .5, -1);
  assert.ok(traceHeroCapsule(ray, capsule, 2).directness < .16);
  ray.set(vec(0, 2, 0), vec(0, -1, 0));
  assert.ok(Math.abs(traceHeroCapsule(ray, capsule, 2).distance - .9) < 1e-6);
  ray.origin.set(0, .5, 0);
  assert.equal(traceHeroCapsule(ray, capsule, .07).distance, 0);
});

const verticalCapsule = { a: vec(), b: vec(0, 1), radius: .1 };
const pointCapsule = { a: vec(), b: vec(), radius: .1 };
const longDiagonal = vec(0, 1, 1).normalize();
for (const [name, capsule, origin, direction, limit, expectedEntry, expectedExit] of [
  ["side to side", verticalCapsule, vec(0,.5,-1), vec(0,0,1), 2, vec(0,.5,-.1), vec(0,.5,.1)],
  ["top cap to bottom cap", verticalCapsule, vec(0,2), vec(0,-1), 2, vec(0,1.1), vec(0,-.1)],
  ["bottom cap to top cap", verticalCapsule, vec(0,-1), vec(0,1), 3, vec(0,-.1), vec(0,1.1)],
  ["bottom hemisphere to wall", verticalCapsule, vec(0,-.10,-.10), longDiagonal, 2,
    vec(0,-Math.SQRT1_2*.1,-Math.SQRT1_2*.1), vec(0,.1,.1)],
  ["wall to upper hemisphere", verticalCapsule, vec(0,.9,-.1), longDiagonal, 2,
    vec(0,.9,-.1), vec(0,1+Math.SQRT1_2*.1,Math.SQRT1_2*.1)],
  ["enter this frame and exit next", verticalCapsule, vec(0,.5,-1), vec(0,0,1), .93, vec(0,.5,-.1), vec(0,.5,.1)],
  ["inside cylindrical span", verticalCapsule, vec(0,.5), vec(0,0,1), .3, vec(0,.5), vec(0,.5,.1)],
  ["inside a cap", verticalCapsule, vec(0,1.04), vec(0,1), .3, vec(0,1.04), vec(0,1.1)],
  ["side tangent", verticalCapsule, vec(.1,.5,-1), vec(0,0,1), 2, vec(.1,.5,0), null],
  ["cap tangent", verticalCapsule, vec(0,1.1,-1), vec(0,0,1), 2, vec(0,1.1,0), null],
  ["degenerate sphere", pointCapsule, vec(0,0,-1), vec(0,0,1), 2, vec(0,0,-.1), vec(0,0,.1)],
  ["surface facing out", verticalCapsule, vec(0,.5,.1), vec(0,0,1), .3, vec(0,.5,.1), null],
]) {
  test(`capsule penetration validates entry and exit: ${name}`, () => {
    const hit = traceHeroCapsule(new Ray(origin, direction), capsule, limit);
    assert.ok(hit && hit.point.distanceTo(expectedEntry) < 1e-6);
    if (expectedExit) assert.ok(hit.exitPoint && hit.exitPoint.distanceTo(expectedExit) < 1e-6);
    else assert.equal(hit.exitPoint, null);
  });
}

test("one direct head hit, two grazes, or four rifle torso hits are lethal", () => {
  const hit = part => ({ capsule: { region: part, part }, directness: 1 });
  assert.equal(recordHeroTrauma(newHeroTrauma(), hit("head"), true).dead, true);
  const trauma = newHeroTrauma();
  const graze = { ...hit("head"), directness: .12 };
  assert.equal(recordHeroTrauma(trauma, graze, false).dead, false);
  assert.equal(recordHeroTrauma(trauma, graze, false).dead, true);
  const body = newHeroTrauma();
  assert.deepEqual(Array.from({ length: 4 }, () => recordHeroTrauma(body, hit("torso"), true).dead),
    [false, false, false, true]);
});

test("upstairs gait contacts use the current surface and the 355 Hz slab and cease while listening", () => {
  const { units, advance, director, events } = fixture();
  const upper = units[1];
  const listener = { x: 1.37, y: 1.55, z: 0, floorY: 0 };
  const steps = () => events.filter(event => event.type === "footstep" && event.actorId === upper.id);
  advance(540);
  assert.ok(steps().length >= 3);
  assert.ok(steps().every(event => event.floorY === RISE && event.position.y === RISE + .065));
  assert.ok(steps().every(event => event.surface === surfaceAt(event.position).surface));
  assert.ok(steps().some(event => houseSoundRoute(listener, { ...event.position, floorY: event.floorY }).cutoff === 355));
  director.hear(vec(1, 1.2, -1.5), 20);
  const before = steps().length;
  advance(36);
  assert.equal(upper.behavior, "listen");
  assert.equal(upper.speed, 0);
  assert.equal(steps().length, before);
});

test("a close resident alerted by glare can hold position during lunge cooldown", () => {
  const { units, advance, player } = fixture();
  const upper = units[1];
  player.copy(upper.root.position).x += .6;
  Object.assign(upper, { sense: .095, glare: true, visible: false, alert: 1, cool: .6 });

  assert.deepEqual(advance(1), []);
  assert.equal(upper.behavior, "stalk");
  assert.equal(upper.speed, 0);
  assert.ok(upper.alert > 0);
});

test("cracking the door reveals one actor and a latched lunge bashes once", () => {
  const { units, world, advance, director, player, events, bashes } = fixture();
  const lower = units[0];
  advance(85);
  assert.deepEqual(lower.root.position.toArray(), [.08, 0, -2.08]);
  assert.ok(events.some(e => e.actorId === lower.id && e.type === "infected-breath"));
  world.doorAngle = FIRE_DOOR_ANGLES.ajar;
  world.physics.door.latched = false;
  director.crackDoor();
  advance(130);
  assert.equal(lower.behavior, "peek");
  assert.ok(lower.root.position.x > .6 && lower.root.position.z < DOOR.z - .24);
  assert.equal(bashes.length, 0);
  director.closeDoor();
  world.physics.door.latched = true;
  world.doorAngle = 0;
  director.hear(player.clone().add(vec(0, 1.2, 0)));
  for (let frame = 0; frame < 240 && bashes.length === 0; frame++) advance(1);
  assert.equal(bashes.length, 1);
  advance(40);
  assert.equal(bashes.length, 1);
  assert.equal(bashes[0][3], lower.id);
});

test("head flinch updates the live skeleton immediately with its entire skin intact", () => {
  const { units, shoot, advance, director } = fixture();
  const actor = units[0];
  advance(30);
  const local = actor.head.quaternion.clone();
  const inventory = actor.meshes.map(mesh => [mesh.geometry, mesh.geometry.index?.count, mesh.visible]);
  assert.equal(shoot(actor, "Head", .1).dead, false);
  assert.equal(actor.clip, "hit_head");
  assert.ok(actor.head.quaternion.angleTo(local) > .15);
  assert.equal(shoot(actor, "Head").dead, true);
  assert.equal(actor.clip, "collapse_death");
  advance(120);
  assert.deepEqual(actor.meshes.map(mesh => [mesh.geometry, mesh.geometry.index?.count, mesh.visible]), inventory);
  director.reset();
  assert.equal(actor.clip, "idle_sway");
  assert.deepEqual(actor.trauma, newHeroTrauma());
  assert.equal(actor.hp, 1);
});

test("a committed reach damages once on hand contact and a sidestep leads to recovery", () => {
  function arrange() {
    const setup = fixture(() => null);
    setup.world.doorPassable = true;
    const [actor] = setup.units;
    actor.root.position.set(.8, 0, 1.15);
    actor.root.rotation.y = 0;
    actor.update(0, { state: "idle_sway" });
    setup.player.set(.8, 0, 2.18);
    setup.advance(30);
    assert.equal(actor.clip, "lunge_reach");
    return { actor, ...setup };
  }
  const contact = arrange();
  assert.equal(contact.advance(44).length, 1);
  const dodge = arrange();
  dodge.player.x -= .61;
  assert.equal(dodge.advance(55).length, 0);
  assert.equal(dodge.actor.clip, "stumble_reel");
  dodge.advance(53);
  assert.notEqual(dodge.actor.behavior, "recover");
});

test("a fatal stair shot settles once, stays present and never generates another footstep", () => {
  const { units, advance, shoot, events, lands, world } = fixture();
  const depth = (STAIRS.near - STAIRS.far) / STAIRS.steps;
  const treads = Array.from({ length: STAIRS.steps }, (_, i) => {
    const height = RISE * (i + 1) / STAIRS.steps;
    const mesh = new Mesh(new BoxGeometry(STAIRS.maxX - STAIRS.minX, height, depth + .004));
    mesh.position.set((STAIRS.minX + STAIRS.maxX) / 2, height / 2, STAIRS.near - (i + .5) * depth);
    mesh.updateMatrixWorld();
    return mesh;
  });
  world.solidSurfaces = () => treads;
  const upper = units[1];
  upper.root.position.set(4.15, houseFloor(4.15, -.9), -.9);
  upper.update(0, { state: "idle_sway" });
  assert.equal(shoot(upper, "Head").dead, true);
  advance(600);
  assert.ok(upper.landed && upper.root.visible);
  assert.equal(lands.length, 1);
  assert.equal(events.filter(e => e.actorId === upper.id && e.type === "infected-stumble").length, 1);
  assert.equal(events.filter(e => e.actorId === upper.id && e.type === "footstep").length, 0);
  const p = upper.root.position;
  const torso = upper.volumes.find(v => v.region === "Chest").a;
  const height = torso.y - houseActorGround.surfaceAt(torso.x, torso.z, p.y);
  assert.ok(height > -.03 && height < .55, String(height));
  const head = upper.volumes.find(v => v.region === "Head").b;
  const headClearance = head.y - houseActorGround.surfaceAt(head.x, head.z, p.y);
  assert.ok(headClearance > 0 && headClearance < .6, String(headClearance));
  const down = upper.head.getWorldPosition(vec());
  advance(160);
  assert.ok(down.distanceTo(upper.head.getWorldPosition(vec())) < 1e-9);
});
