import test from "node:test";
import assert from "node:assert/strict";
import {
  Box3,
  BoxGeometry,
  Mesh,
  PerspectiveCamera,
  Plane,
  Scene,
  Vector3,
} from "three/webgpu";
import {
  behindWall,
  cullCoveredProps,
  solidWall,
} from "../src/prop-occlusion.js";

const point = (x, y, z) => new Vector3(x, y, z);
const bounds = (min, max) => new Box3(point(...min), point(...max));
const partition = solidWall(0, 2.4, 0, 0.22, 4.8, 7);
const near = new Plane(point(-1, 0, 0), 2.9);
const eye = point(3, 1.65, 0);
const crate = bounds([-4, 0.15, -1], [-3, 2, 1]);
test("a solid partition hides the whole prop from either side", () => {
  assert.ok(behindWall(partition, crate, eye, near));
  assert.ok(
    behindWall(
      partition,
      bounds([3, 0.15, -1], [4, 2, 1]),
      point(-3, 1.65, 0),
      new Plane(point(1, 0, 0), 2.9),
    ),
  );
  assert.ok(
    behindWall(
      solidWall(0, 2.4, 0, 7, 4.8, 0.22),
      bounds([-1, 0.15, -4], [1, 2, -3]),
      point(0, 1.65, 3),
      new Plane(point(0, 0, -1), 2.9),
    ),
  );
});
test("grazing an opening, crossing a partition, or exposing any corner keeps the draw", () => {
  assert.equal(
    behindWall(partition, bounds([-4, 0.15, -1], [-3, 2, 8]), eye, near),
    false,
  );
  assert.equal(
    behindWall(partition, bounds([-4, 0.15, -1], [0.01, 2, 1]), eye, near),
    false,
  );
  assert.equal(
    behindWall(partition, crate, point(0.114, 1.65, 0), near),
    false,
  );
  assert.equal(
    behindWall(solidWall(0, 3.5, 0, 0.22, 1.4, 7), crate, eye, near),
    false,
  );
  assert.equal(solidWall(0, 1, 0, 0.12, 0.12, 7), null);
});
test("a reflected eye below the floor can see below the wall, and a clipped wall cannot occlude", () => {
  assert.equal(
    behindWall(
      partition,
      crate,
      point(3, -1.65, 0),
      new Plane(point(0, 1, 0), -0.003),
    ),
    false,
  );
  assert.equal(
    behindWall(partition, crate, eye, new Plane(point(-1, 0, 0), 0)),
    false,
  );
});

test("a cached wall reveals a prop at the doorway before the camera crosses a cell boundary", () => {
  const scene = new Scene();
  const object = new Mesh(new BoxGeometry(0.1, 0.5, 0.1));
  object.position.set(-2.2, 1.2, 0.75);
  scene.add(object);
  const camera = new PerspectiveCamera(70, 1, 0.055, 70);
  const draws = [];
  let callback;
  const renderer = {
    info: { render: { calls: 0 } },
    getRenderObjectFunction: () =>
      function (...args) {
        assert.equal(this, renderer);
        draws.push(args);
      },
    setRenderObjectFunction: (fn) => {
      callback = fn;
    },
  };
  cullCoveredProps(
    renderer,
    scene,
    [object],
    [solidWall(0, 2, 0, 0.22, 4, 1.45)],
  );
  function draw(z) {
    camera.position.set(2.2, 1.6, z);
    camera.lookAt(object.position);
    camera.updateMatrixWorld();
    renderer.info.render.calls++;
    const args = [
      object,
      scene,
      camera,
      object.geometry,
      object.material,
      null,
      {},
      null,
      "main",
    ];
    callback(...args);
    return args;
  }
  draw(0.1);
  assert.equal(draws.length, 0);
  const visible = draw(0.95);
  assert.equal(draws.length, 1);
  assert.deepEqual(draws[0], visible);
  draw(0.1);
  assert.equal(draws.length, 1);
  assert.ok(object.visible);
});

test("every culled box has eight blocked sightlines on the visible side of the near plane", () => {
  let seed = 213;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  let hidden = 0,
    drawn = 0;
  for (let i = 0; i < 2048; i++) {
    const wall =
      i % 2 ? solidWall(0, 2, 0, 4, 4, 0.22) : solidWall(0, 2, 0, 0.22, 4, 4);
    const min = point(14 * random() - 7, 2 * random(), 14 * random() - 7);
    const box = new Box3(
      min,
      min
        .clone()
        .add(point(0.2 + 2 * random(), 0.3 + 2 * random(), 0.2 + 2 * random())),
    );
    const eye = point(14 * random() - 7, 6 * random() - 2, 14 * random() - 7);
    const plane = new Plane(
      point(random() - 0.5, random(), random() - 0.5).normalize(),
      1,
    );
    if (!behindWall(wall, box, eye, plane)) {
      drawn++;
      continue;
    }
    hidden++;
    const along = wall.axis === "x" ? "z" : "x";
    const face = wall.at + Math.sign(eye[wall.axis] - wall.at) * wall.half;
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) {
          const target = point(x, y, z);
          const fraction =
            (face - eye[wall.axis]) / (target[wall.axis] - eye[wall.axis]);
          assert.ok(fraction > 0 && fraction < 1);
          const hit = eye.clone().lerp(target, fraction);
          assert.ok(hit[along] > wall.low && hit[along] < wall.high);
          assert.ok(hit.y > wall.bottom && hit.y < wall.top);
          assert.ok(plane.distanceToPoint(hit) > 0);
        }
  }
  assert.ok(hidden > 50 && drawn > 50);
});
