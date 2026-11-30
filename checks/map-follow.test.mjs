import test from "node:test";
import assert from "node:assert/strict";
import { mapDirection } from "../src/rally-guide.js";
import { mapGuide, taskMarker } from "../src/wayfinding.js";
import { mapTrail } from "../src/walk-grid.js";
import { movePlayer, reachable } from "../src/route.js";
import { atGenerator } from "../src/chapter.js";

function follow(player, goal, focus) {
  const trail = mapTrail();
  const rooms = new Set();
  const buddy = { ...goal, hp: 100 };
  for (let step = 0; step < 2200; step++) {
    const plan = mapGuide(player, buddy, goal, focus);
    if (plan.next) rooms.add(plan.next.room);
    plan.trail = trail(player, plan.next ?? goal.access ?? goal);
    const yaw = Math.sin(step / 39) * Math.PI;
    const cue = mapDirection(player, yaw, plan, goal);
    if (cue.text.includes("已到")) return {player, rooms};
    assert.ok(Number.isFinite(cue.bearing), JSON.stringify({player,goal,cue}));
    const direction = cue.bearing - yaw;
    movePlayer(player, 0.06 * Math.sin(direction), -0.06 * Math.cos(direction));
  }
  assert.fail("No arrival " + JSON.stringify({player,goal,rooms:[...rooms]}));
}

test("收图后沿地图拐点走到发电机可操作面并通过折返楼梯", () => {
  const p = {x:0.65,z:4,id:0};
  const {rooms} = follow(p, taskMarker({stage:"search"},p), "mission");
  assert.ok(atGenerator(p));
  assert.ok(rooms.has("电缆检修间") && rooms.has("维修车间"));
  follow(p, taskMarker({stage:"extract"},p), "mission");
  assert.ok(Math.hypot(p.x-1,p.z+15.28)<0.24);
});

test("两种交箱岗位、撤离门和走散的搭档均可经通道到达", () => {
  for (const id of [0,1]) {
    const p={x:33.1,z:-14.8,id};
    const task=taskMarker({stage:"deliver",cargo:{carrier:0}},p);
    follow(p,task,"mission");
    assert.ok(reachable(p,task));
    follow(p,taskMarker({stage:"egress"},p),"mission");
    const buddy={x:3.6,z:-4.1};
    follow(p,buddy,"buddy");
    assert.ok(reachable(p,buddy)&&Math.hypot(p.x-buddy.x,p.z-buddy.z)<1.35);
  }
});
