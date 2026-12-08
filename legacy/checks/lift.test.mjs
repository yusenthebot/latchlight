import assert from "node:assert/strict";
import test from "node:test";
import { Campaign } from "../tools/campaign.mjs";
import { LIFT, aboardLift } from "../src/annex.js";
import { DOCK, SWITCH } from "../src/chapter.js";
import { canStep, reachable } from "../src/route.js";
import { taskMarker, mapArea } from "../src/wayfinding.js";
import { mapTrail } from "../src/walk-grid.js";

const dt = 1 / 30;
function afterDock() {
  const game = new Campaign(),
    lead = game.add(),
    partner = game.add();
  Object.assign(lead, { x: 1, z: -15.28 });
  Object.assign(partner, { x: 1.52, z: -15.28 });
  game.enterSafehouse([lead, partner]);
  game.startRelay();
  for (const e of game.enemies) e.hp = 0;
  Object.assign(lead, DOCK);
  Object.assign(partner, SWITCH);
  game.stage = "deliver";
  game.cargo.carrier = lead.id;
  game.cargo.ambushed = true;
  for (let i = 0; i < 55 && game.stage === "deliver"; i++)
    game.relayTick([lead, partner], new Set([0, 1]), dt);
  return { game, lead, partner };
}
test("交箱后两端任务线指向可步行进入的真实梯厢，侧壁阻挡走动", () => {
  const { game, lead, partner } = afterDock();
  assert.equal(game.stage, "egress");
  for (const p of [lead, partner]) {
    const dest = taskMarker(game.snapshot().campaign, p);
    assert.equal(dest.label, "撤离货梯");
    const route = mapTrail()(p, dest);
    assert(route.length > 2);
    assert(Math.hypot(route.at(-1).x - LIFT.x, route.at(-1).z - LIFT.z) < 0.5);
    assert(route.slice(1).every((q, i) => reachable(route[i], q)));
    assert.equal(mapArea(dest), "撤离货梯");
  }
  assert(canStep(LIFT, LIFT.x, LIFT.front));
  assert(!canStep(LIFT, LIFT.left, LIFT.z));
  assert(!canStep(LIFT, LIFT.x, LIFT.rear));
});
test("先到、退回门槛和倒地搭档均不能发梯；救起两人才出发", () => {
  const { game, lead, partner } = afterDock();
  Object.assign(lead, { x: LIFT.x - 0.55, z: LIFT.z });
  game.tick(dt);
  assert.equal(game.cargo.boarded, 1);
  lead.z = LIFT.front + 0.32;
  game.tick(dt);
  assert(!aboardLift(lead));
  assert.equal(game.cargo.boarded, 0);
  lead.z = LIFT.z;
  Object.assign(partner, {
    x: LIFT.x + 0.55,
    z: LIFT.z,
    hp: 0,
    respawnAt: Infinity,
  });
  for (let i = 0; i < 80; i++) game.tick(dt);
  assert.equal(game.stage, "egress");
  assert.equal(game.cargo.boarded, 1);
  for (let i = 0; i < 65; i++) {
    game.command(lead, {
      kind: "input",
      life: lead.life,
      seq: lead.seq + 1,
      use: true,
      dx: 0,
      dz: 0,
      yaw: 0,
      pitch: 0,
    });
    game.tick(dt);
  }
  assert(partner.hp > 0);
  assert.equal(game.stage, "lift");
  game.command(lead,{kind:"input",life:lead.life,seq:lead.seq+1,dx:1,dz:1,trigger:true,yaw:1.4,pitch:-0.17});
  assert(Math.abs(lead.yaw-1.4)<1e-6);
  assert.equal(lead.input.dx,0);
  assert.equal(lead.input.trigger,false);
  const ammo = [...lead.ammo];
  game.command(lead, { kind: "shot", life: lead.life, seq: lead.seq + 1 });
  assert.deepEqual(lead.ammo, ammo);
  assert.equal(game.cargo.carrier, null);
  for (let i = 0; i < 85; i++) game.tick(dt);
  assert.equal(game.stage, "won");
  assert.deepEqual(
    game.report.crew.map((q) => q.role),
    ["courier", "operator"],
  );
});
test("撤离途中全队倒地从第二章安全屋重新取箱", () => {
  const { game, lead, partner } = afterDock();
  lead.hp = partner.hp = 0;
  lead.respawnAt = partner.respawnAt = Infinity;
  game.tick(dt);
  assert.equal(game.stage, "lost");
  assert.equal(game.report.lastStage, "egress");
  for (const p of [lead, partner])
    game.command(p, { kind: "retry", seq: p.seq + 1, life: p.life });
  assert.equal(game.stage, "recover");
  assert.equal(game.cargo.boarded, 0);
  assert.equal(game.cargo.finalCourier, null);
});

test("后窗格条拦住视线，格间可看进井道并在金属背板终止", async () => {
  const { sceneOccludes } = await import("../tools/arena.mjs");
  const { Vector3 } = await import("three");
  const dir = new Vector3(0,0,1);
  const origin = new Vector3(LIFT.x,2.49,LIFT.rear-1);
  assert(sceneOccludes(origin,dir,1.05), "centre grille");
  origin.x += 0.155;
  assert(!sceneOccludes(origin,dir,1.56), "open slot beyond the cabin wall");
  assert(sceneOccludes(origin,dir,1.86), "closed back of the shaft");
  origin.x = LIFT.x + 0.74;
  assert(sceneOccludes(origin,dir,1.68), "steel guide behind the guard bars");
});
