import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { squadDriver } from "./squad-driver.mjs";
for (const route of ["direct", "detour", "depleted", "quiet", "rush"])
  test("two clients finish by " + route, (t) => {
    const detour = route !== "direct";
    const game = new Campaign(),
      squad = [game.add(), game.add()],
      controls = squadDriver(
        detour,
        ["quiet", "rush"].includes(route) ? route : "default",
      ),
      stages = new Set(),
      began = {};
    if (route === "depleted") {
      const p = squad[0];
      const issue = (kind, extra = {}) =>
        game.command(p, { kind, life: p.life, seq: p.seq + 1, ...extra });
      for (const slot of [0, 1]) {
        issue("slot", { slot });
        for (let n = 0; n < 400 && (p.ammo[slot] || p.reserve[slot]); n++) {
          issue("input", { dx: 0, dz: 0, yaw: Math.PI, pitch: -1.2 });
          if (p.ammo[slot]) issue("shot");
          else if (!p.reloadAt) issue("reload");
          game.tick(1 / 30);
        }
      }
      assert.deepEqual(p.ammo, [0, 0]);
      assert.deepEqual(p.reserve, [0, 0]);
    }
    for (
      let tick = 0;
      tick < 6000 && game.stage !== "safehouse" && game.stage !== "lost";
      tick++
    ) {
      stages.add(game.stage);
      began[game.stage] ??= +game.now.toFixed(1);
      for (const [i, player] of squad.entries()) {
        game.command(player, {
          kind: "input",
          life: player.life,
          seq: player.seq + 1,
          ...controls(game, squad, i),
        });
        if (!player.ammo[player.slot])
          game.command(player, {
            kind: "reload",
            seq: player.seq + 1,
            life: player.life,
          });
      }
      game.tick(1 / 30);
      game.snapshot();
    }
    assert.equal(
      game.stage,
      "safehouse",
      JSON.stringify({
        squad: squad.map((p) => [p.x, p.z, p.hp]),
        remaining: game.enemies.filter((e) => e.hp).map((e) => [e.x, e.z]),
      }),
    );
    assert.deepEqual(
      squad.map((p) => p.collected),
      [detour, detour],
    );
    assert.deepEqual([...stages], ["search", "hold", "extract"]);
    const bonus = game.enemies.length - 11;
    assert(bonus >= 0 && bonus <= 6);
    const expected = (detour && route !== "quiet" ? 11 : 10) + bonus;
    assert.equal(squad[0].kills + squad[1].kills, expected);
    assert.equal(game.enemies.filter(e => !e.hp).length, expected);
    if (route === "quiet") {
      const sleeper = game.enemies.find((e) => e.sleeping);
      assert.ok(sleeper?.hp);
    }
    t.diagnostic(
      JSON.stringify({
        route,
        stages: began,
        extractionSeconds: +game.now.toFixed(1),
        rifleRoundsRemaining: squad.map((p) => p.ammo[1] + p.reserve[1]),
        hp: squad.map((p) => p.hp),
      }),
    );
  });
