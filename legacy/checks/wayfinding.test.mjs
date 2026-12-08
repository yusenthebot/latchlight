import assert from "node:assert/strict";
import test from "node:test";
import {
  mapArea,
  mapGuide,
  nextPassage,
  taskMarker,
} from "../src/wayfinding.js";
import { mapTrail } from "../src/walk-grid.js";
import { canStep, reachable } from "../src/route.js";
import {
  DOCK,
  SWITCH,
  GENERATOR,
  RENDEZVOUS,
  RECORDER,
  DEPOT,
} from "../src/chapter.js";
const start = { x: -0.65, z: 4 };
function follow(source, target) {
  let p = source;
  const areas = [mapArea(p)];
  for (let i = 0; i < 16; i++) {
    const next = nextPassage(p, target);
    if (!next) {
      assert.equal(mapArea(p), mapArea(target));
      return areas;
    }
    assert.ok(canStep(next, next.x, next.z), JSON.stringify(next));
    assert.equal(mapArea(next), next.room);
    assert.ok(!areas.includes(next.room), areas.join(" / "));
    areas.push(next.room);
    p = next;
  }
  assert.fail("Passages did not converge");
}
test("travel in either direction links the briefing targets through walkable doorways", () => {
  for (const a of [
    start,
    GENERATOR,
    RENDEZVOUS,
    RECORDER,
    DOCK,
    SWITCH,
    DEPOT,
    { x: 32, z: 4 },
    { x: 7, z: 8 },
  ]) {
    for (const b of [
      start,
      GENERATOR,
      RENDEZVOUS,
      RECORDER,
      DOCK,
      SWITCH,
      DEPOT,
      { x: 32, z: 4 },
      { x: 7, z: 8 },
    ])
      follow(a, b);
  }
  assert.deepEqual(follow(start, GENERATOR), [
    "一层走廊",
    "电缆检修间",
    "装配间",
    "维修车间",
  ]);
});
test("walking onto each stair marker advances through both flights in both directions", () => {
  const stairs = [
    "一层走廊",
    "楼梯下段",
    "楼梯折返平台",
    "楼梯上段",
    "二层安全屋",
  ];
  assert.deepEqual(follow(start, RENDEZVOUS), stairs);
  assert.deepEqual(follow(RENDEZVOUS, start), stairs.toReversed());
});
test("the map tracks a dropped case, seat-specific handover, or a downed partner", () => {
  const p = { ...start, id: 0 },
    b = { ...RENDEZVOUS, id: 1, hp: 0 };
  const cargo = { ...RECORDER, carrier: 0 };
  assert.deepEqual(taskMarker({ cargo }, p), {
    ...DOCK,
    label: "记录箱交接位",
  });
  assert.deepEqual(taskMarker({ cargo }, b), { ...SWITCH, label: "接收台" });
  const dropped = { x: 7, z: 3, carrier: null, dropped: true };
  assert.deepEqual(taskMarker({ cargo: dropped }, b), {
    x: 7,
    z: 3,
    label: "掉落的记录箱",
  });
  const task = taskMarker({ stage: "search" }, p);
  assert.equal(mapGuide(p, b, task, "auto").target.label, "倒地搭档");
  assert.equal(mapGuide(p, b, task, "mission").target.label, "备用发电机");
  assert.equal(
    mapGuide(p, { ...b, hp: 100 }, task, "buddy").buddyArea,
    "二层安全屋",
  );
});

test("each map leg follows collision to the next entrance or a usable objective", () => {
  const trail = mapTrail();
  const station = taskMarker({ stage: "search" }, { id: 0 });
  assert.ok(!canStep(station, station.x, station.z));
  assert.ok(
    Math.hypot(station.access.x - station.x, station.access.z - station.z) <
      1.65,
  );
  let turns = 0;
  const sites = [
    start,
    RENDEZVOUS,
    station.access,
    RECORDER,
    DOCK,
    SWITCH,
    DEPOT,
  ];
  for (const from of sites)
    for (const to of sites) {
      let player = from;
      for (let doors = 0; doors < 16; doors++) {
        const next = nextPassage(player, to);
        const end = next ?? to;
        const leg = trail(player, end);
        assert.ok(leg.length >= 2, JSON.stringify({ player, end }));
        assert.deepEqual([leg[0].x, leg[0].z], [player.x, player.z]);
        assert.deepEqual([leg.at(-1).x, leg.at(-1).z], [end.x, end.z]);
        for (let n = 1; n < leg.length; n++)
          assert.ok(
            reachable(leg[n - 1], leg[n]),
            JSON.stringify({ player, end, leg }),
          );
        if (!reachable(player, end)) {
          assert.ok(leg.length > 2);
          turns++;
        }
        if (!next) break;
        player = next;
      }
    }
  assert.ok(turns > 10);
  // An invalid target after a valid request must never reuse the old line.
  assert.deepEqual(trail(start, { x: 50, z: 8 }), []);
});

test("the handover route clears the clipped corners of rotated props", () => {
  const trail = mapTrail();
  for (const [a, b] of [
    [
      { x: 35.345923049841076, z: -5.549372896552086 },
      { x: 30.5, z: -8.6 },
    ],
    [
      { x: 8.105286967474967, z: -20.51779432594776 },
      { x: 7.445110108237714, z: -17.896002233028412 },
    ],
  ])
    for (const [start, end] of [
      [a, b],
      [b, a],
    ]) {
      const line = trail(start, end);
      assert.ok(line.length > 1);
      assert.ok(line.every((p, i) => i === 0 || reachable(line[i - 1], p)));
    }
});

test("a player squeezed along the assembly room wall keeps a route in both directions", () => {
  const trail = mapTrail();
  const gap = { x: 6.354972158093005, z: -5.998288229107857 };
  const door = { x: 5.4, z: -4.1 };
  for (const [from, to] of [
    [gap, door],
    [door, gap],
  ]) {
    const line = trail(from, to);
    assert.ok(line.length > 1);
    assert.ok(line.every((p, i) => i === 0 || reachable(line[i - 1], p)));
  }
});

test("a map line joins the landing from beside the stair divider", () => {
  const trail = mapTrail(),
    a = { x: 0.10200853133574128, z: -18.024248763918877 },
    b = { x: 0.98, z: -20.95 };
  for (const [from, to] of [
    [a, b],
    [b, a],
  ]) {
    const line = trail(from, to);
    assert.ok(line.length > 1);
    assert.ok(line.every((p, i) => i === 0 || reachable(line[i - 1], p)));
  }
});
