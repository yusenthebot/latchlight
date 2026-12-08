import test from "node:test";
import assert from "node:assert/strict";
import {
  START,
  RADIO,
  RISE,
  CLEAR_HEIGHT,
  DOOR,
  FIRE_DOOR_ANGLES,
  HURDLE,
  SPAWNS,
  CORRIDOR_CART,
  SIDE_ROOM_DOOR,
  BREAKER_PANEL,
  ROOM_ZONES,
  DOORWAY_PORTALS,
  UPSTAIRS_THREAT_ZONE,
  SURFACE_MATERIALS,
  moveHouse,
  houseNext,
  nearHouse,
  onHurdle,
  roomZoneAt,
  surfaceAt,
  frictionAt,
  portalState,
  isUnderUpstairsThreat,
} from "../src/solo-layout.js";

function walk(from, to, doorOpen) {
  const pos = { ...from };
  for (let i = 0; i < 800; i++) {
    if (Math.hypot(pos.x - to.x, pos.y - to.y, pos.z - to.z) < 0.05) return pos;
    const next = houseNext(pos, to, doorOpen);
    if (!next) return null;
    const dx = next.x - pos.x,
      dz = next.z - pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.001) return null;
    const t = Math.min(0.15 / d, 1);
    moveHouse(pos, dx * t, dz * t, { doorOpen });
  }
  return null;
}

test("through the tight corridor, the fire door, then the east stair to the radio", () => {
  const approach = { ...DOOR, z: DOOR.z + 0.4 };
  assert.ok(walk(START, approach, false));
  assert.ok(nearHouse(approach, DOOR));
  const radioApproach = { ...RADIO, x: RADIO.x + 0.55 };
  assert.equal(houseNext(START, radioApproach, false), null);
  assert.ok(nearHouse(walk(START, radioApproach, true), RADIO));
  assert.equal(nearHouse({ ...RADIO, y: 0 }, RADIO), false);
});

test("fire door keeps the threshold blocked during a crack and follows the swung leaf on the north side", () => {
  const from = { ...DOOR, z: DOOR.z + .58 };
  const ajar = { doorOpen: false, doorAngle: FIRE_DOOR_ANGLES.ajar };
  const blocked = moveHouse({ ...from }, 0, -1.4, ajar);
  assert.ok(blocked.z > DOOR.z);
  const open = moveHouse({ ...from }, 0, -1.4, { doorOpen: true });
  assert.ok(open.z < DOOR.z - .5);
  // Walk from the vestibule into the swung leaf, where the closed threshold box would miss.
  const hingeX = DOOR.x + DOOR.w / 2;
  const north = { x: hingeX - .83, y: 0, z: DOOR.z - .72 };
  moveHouse(north, 1.5, 0, { doorOpen: true });
  assert.ok(north.x < hingeX - .13);
});

test("player can walk through the ajar side-room door to the breaker panel and flank around the desk", () => {
  const breakerFront = { x: BREAKER_PANEL.x, y: 0, z: BREAKER_PANEL.z + 0.65 };
  const medkitFront = { x: -4.05, y: 0, z: -0.45 };
  assert.ok(walk(START, breakerFront, false), "side room breaker panel must be reachable before fire door opens");
  assert.ok(walk(breakerFront, medkitFront, false), "player can loop around side-room desk to medkit");
  assert.equal(portalState("side-room-door", false), "ajar");
  assert.ok(SIDE_ROOM_DOOR.peekGapMeters >= 0.18 && SIDE_ROOM_DOOR.peekGapMeters <= 0.28);
});

test("infected can pursue around solid furnishings and change floors on stairs", () => {
  assert.deepEqual(SPAWNS.map(({ id, y }) => [id, y]), [["downstairs_custodian", 0], ["upstairs_staff", RISE]]);
  for (const spawn of SPAWNS) assert.ok(walk(spawn, START, true), JSON.stringify(spawn));
});

test("players can jump the entry obstruction or use the ground-level bypass", () => {
  const pos = { x: HURDLE.x, z: HURDLE.z + 0.7, y: 0 };
  moveHouse(pos, 0, -1.4);
  assert.ok(pos.z > HURDLE.z);
  moveHouse(pos, 0, -0.45, { jump: 0.55 });
  assert.ok(onHurdle(pos));
  moveHouse(pos, 0, -0.65, { jump: 0.55 });
  assert.ok(pos.z < HURDLE.z - 0.38);
  assert.equal(onHurdle(pos), false);
});

test("corridor utility cart blocks clipping while leaving clear flanking clearance beside it", () => {
  const actor = { x: CORRIDOR_CART.x, y: 0, z: CORRIDOR_CART.z + 0.9 };
  moveHouse(actor, 0, -0.8);
  assert.ok(actor.z > CORRIDOR_CART.z + CORRIDOR_CART.d / 2, "must collide cleanly with utility cart");
  const flanker = { x: 0.75, y: 0, z: CORRIDOR_CART.z + 0.9 };
  moveHouse(flanker, 0, -1.8);
  assert.ok(flanker.z < CORRIDOR_CART.z - 0.6, "west lane past cart must stay unobstructed");
});

test("walls and slabs separate two actors with identical horizontal positions", () => {
  const ground = { x: 2.55, z: 0, y: 0 },
    up = { x: -3.2, z: 0, y: RISE };
  assert.equal(houseNext(START, { ...START, y: RISE }, false), null);
  moveHouse(ground, -0.9, 0);
  assert.ok(ground.x > 1.99);
  moveHouse(up, -0.5, 0);
  assert.ok(up.x < -3.4);
  assert.equal(up.y, RISE);
});

test("vertical slice exposes room zones, portals, surface materials, friction, and upstairs acoustic zone", () => {
  assert.ok(CLEAR_HEIGHT >= 2.65 && CLEAR_HEIGHT <= 2.85);
  assert.ok(ROOM_ZONES.length >= 6);
  assert.ok(DOORWAY_PORTALS.some((p) => p.id === "fire-door") && DOORWAY_PORTALS.some((p) => p.id === "side-room-door"));
  assert.equal(portalState("fire-door", false), "closed");
  assert.equal(portalState("fire-door", true), "open");
  assert.equal(portalState("locked-upper-door", true), "closed");

  const corridorZone = roomZoneAt({ x: 0.95, y: 0, z: 0.8 });
  assert.equal(corridorZone.id, "corridor_main");
  assert.equal(surfaceAt({ x: 0.95, y: 0, z: 0.8 }).surface, "linoleum");
  assert.equal(surfaceAt({ x: 4.2, y: RISE * 0.5, z: 0 }).surface, "metal");
  assert.equal(surfaceAt({ x: -3.4, y: RISE, z: 0 }).surface, "wood");
  assert.equal(surfaceAt({ x: -2.1, y: 0, z: -1.32 }).surface, "debris");
  for (const key of ["concrete", "linoleum", "tile", "metal", "wood", "debris"]) {
    assert.ok(SURFACE_MATERIALS[key].friction > 0 && SURFACE_MATERIALS[key].friction <= 1);
  }
  assert.ok(frictionAt({ x: 4.2, y: RISE * 0.5, z: 0 }) < frictionAt({ x: -3.4, y: RISE, z: 0 }));

  assert.equal(UPSTAIRS_THREAT_ZONE.id, "upstairsThreatZone");
  assert.equal(UPSTAIRS_THREAT_ZONE.floorY, RISE);
  assert.ok(UPSTAIRS_THREAT_ZONE.hotspots.length >= 3);
  assert.equal(isUnderUpstairsThreat({ x: 0.95, y: 0, z: 0.8 }), true);
  assert.equal(isUnderUpstairsThreat({ x: 0.95, y: RISE, z: 0.8 }), false);
});
