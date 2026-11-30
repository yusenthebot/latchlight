import test from "node:test";
import assert from "node:assert/strict";
import { movePlayer, START, nearTerminal, floorAt } from "../src/route.js";
function go(p, x, z) {
  movePlayer(p, x - p.x, z - p.z);
  assert.ok(
    Math.hypot(x - p.x, z - p.z) < 0.02,
    "unreachable waypoint " + [x, z] + " from " + [p.x, p.z],
  );
}
test("the side room and both stair flights connect from spawn to the ROVER terminal", () => {
  const p = { ...START };
  for (const [x, z] of [
    [0, -4.1],
    [4.8, -4.1],
    [0, -4.1],
    [-1, -14],
    [-1, -21.3],
    [1, -21.3],
    [1, -15.05],
  ])
    go(p, x, z);
  assert.equal(nearTerminal(p), true);
  assert.ok(floorAt(p.x, p.z) > 3.7);
});
test("solid side walls stop the player while approaching the doorway from either side", () => {
  const p = { x: 1.6, z: 0 };
  movePlayer(p, 6, 0);
  assert.ok(p.x < 1.98);
  const room = { x: 3, z: -6.9 };
  movePlayer(room, -5, 0);
  assert.ok(room.x > 2.28);
});
test("upper landing cannot be entered from below and its back wall stops movement", () => {
  const p = { x: 1, z: -13.5 };
  movePlayer(p, 0, -2);
  assert.ok(p.z > -14.2);
  assert.equal(nearTerminal(p), false);
  const top = { x: 1, z: -15.1 };
  movePlayer(top, 0, 1.2);
  assert.ok(top.z < -14.65);
  assert.equal(nearTerminal(top), true);
});
test("the stair divider blocks crossing until the intermediate landing", () => {
  const p = { x: -0.8, z: -18 };
  movePlayer(p, 2, 0);
  assert.ok(p.x < -0.09);
});
test("a player standing in the doorway cannot walk down the middle of the dividing wall", () => {
  const p = { x: 2.11, z: -4.05 };
  movePlayer(p, 0, -3);
  assert.ok(p.z > -4.71);
});
test("factory wings connect via the warehouse loop and link corridor", () => {
  const p = { ...START };
  for (const [x, z] of [
    [0, -4.1],
    [10, -4.1],
    [21, -4.1],
    [21, -14],
    [11, -14],
    [21, -14],
    [21, -16.6],
    [30.5, -16.6],
    [30.5, 0.55],
    [21, 0.55],
    [20, -3.5],
    [10, -3.5],
    [10.4, 8.55],
    [0, 8.55],
    [0, 3.75],
  ])
    go(p, x, z);
  assert.equal(floorAt(21, -19), 0);
});
test("annex room walls and equipment block movement", () => {
  const p = { x: 15, z: 0.2 };
  movePlayer(p, 3, 0);
  assert.ok(p.x < 16);
  const cart = { x: 32, z: 4.3 };
  movePlayer(cart, 2, 0);
  assert.ok(cart.x < 33);
});
