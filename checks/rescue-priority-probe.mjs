import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { probeRescueFixtures } from "./rescue-fixture-probe.mjs";

const project = fileURLToPath(new URL("../", import.meta.url));
const locations = [
  { name: "shift log", medic: [4.89,-5.97], casualty: [5.42,-6.13], yaw: -Math.PI/2 },
  { name: "receiving bell", medic: [12.9,-7.0], casualty: [12.45,-7.33], yaw: 0 },
];

function asSeenBy(frame, seat) {
  const player = id => {
    const {hp,life,aid,x,z,vx,vz} = frame.players.find(p => p.id === id);
    return {hp,life,aid,x,z,vx,vz};
  };
  return {seat,self:player(seat),peer:player(1-seat)};
}

export async function probeRescuePriority(root = project, before = false) {
  const authority = resolve(root,"tools/campaign.mjs");
  const { Campaign } = await import(pathToFileURL(authority));
  const { withinRescueReach, canStep } = await import(pathToFileURL(resolve(root,"src/route.js")));
  const trials = [];
  for (const spot of locations) {
    for (const medicSeat of [0,1]) {
      const game = new Campaign(), seats = [game.add(),game.add()];
      const medic = seats[medicSeat], casualty = seats[1-medicSeat];
      game.enemies = game.enemies.filter(enemy => enemy.sleeping);
      const sleeper = game.enemies[0];
      assert(sleeper && game.stage === "search");
      Object.assign(medic, {x:spot.medic[0], z:spot.medic[1]});
      Object.assign(casualty, {x:spot.casualty[0], z:spot.casualty[1], hp:0, downAt:game.now, respawnAt:Infinity});
      assert(seats.every(p => canStep(p,p.x,p.z) && !game.blocksMovement(p.x,p.z)));
      const samples = [];
      for (let tick = 1; tick <= 67; tick++) {
        game.command(medic,{kind:"input",life:medic.life,seq:medic.seq+1,
          yaw:spot.yaw,pitch:0,dx:0,dz:tick===1 ? -1 : 0,use:true});
        game.tick(1/30);
        if (![1,2,16,31,60,61,67].includes(tick)) continue;
        const frame = JSON.parse(JSON.stringify(game.snapshot()));
        assert(withinRescueReach(medic,casualty));
        const speed = Math.hypot(medic.vx,medic.vz);
        assert(tick === 1 ? speed > 2 : speed === 0);
        const seats = [asSeenBy(frame,0),asSeenBy(frame,1)];
        assert.deepEqual(seats[0].self,seats[1].peer);
        assert.deepEqual(seats[1].self,seats[0].peer);
        samples.push({tick,now:frame.now,seats,logReader:frame.campaign.logReader,
          bellAt:frame.campaign.bellAt,sleeperInvestigation:sleeper.investigation ?? null,
          separation:Math.hypot(medic.x-casualty.x,medic.z-casualty.z),useLatch:medic.useLatch});
      }
      if (before) {
        assert(samples.every(s => s.useLatch && s.seats[medicSeat].peer.hp === 0 && s.seats[medicSeat].peer.aid === 0));
        if (spot.name === "shift log") assert.equal(game.logReader,medicSeat);
        else assert(game.bellAt > 0 && samples[0].sleeperInvestigation === "outbound");
      } else {
        assert(samples.every(s => s.bellAt === null && s.logReader === null && !s.sleeperInvestigation));
        assert.equal(samples[0].seats[medicSeat].peer.aid,0);
        assert.equal(samples[1].seats[medicSeat].peer.aid,1/30);
        assert(samples.find(s => s.tick === 60).seats[medicSeat].peer.aid > 1.9);
        assert.equal(samples.find(s => s.tick === 61).seats[medicSeat].peer.hp,45);
        assert.equal(medic.rescues,1);
        assert.equal(casualty.hp,45);
      }
      trials.push({location:spot.name,medicSeat,setup:spot,samples});
    }
  }
  return {authoritySha256:createHash("sha256").update(await readFile(authority)).digest("hex"),
    variant:before ? "before" : "after",source:"Offline Campaign.command/tick and serialized broadcast snapshot, projected for both seats.",
    controls:"30 Hz. First tick W+E, following 66 ticks stationary with E held throughout.",trials,
    fixtureTrials:await probeRescueFixtures(root,before)};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const {values} = parseArgs({options:{root:{type:"string"},output:{type:"string"},before:{type:"boolean"}}});
  const report = await probeRescuePriority(values.root,values.before);
  const json = JSON.stringify(report,null,2) + "\n";
  if (values.output) {
    const output = resolve(values.output);
    await mkdir(dirname(output),{recursive:true});
    await writeFile(output,json);
  } else process.stdout.write(json);
}
