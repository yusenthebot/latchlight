import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";

// Run the same native commands against a supplied unpacked authority.
export async function probeRescueFixtures(root,before) {
  const load = file => import(pathToFileURL(resolve(root,file)));
  const {Campaign} = await load("tools/campaign.mjs");
  const {drivePartner} = await load("tools/crew-partner.mjs");
  const {newRoverGuide} = await load("src/rover-guide.js");
  const {responseEntries} = await load("src/response-entry.js");
  const {canStep,floorAt} = await load("src/route.js");
  const results = [];
  for (const scenario of ["cabinet","ROVER","shutter","stairs","cabinet companion","ROVER companion"]) {
    const game = new Campaign(), casualty = game.add(), medic = game.add();
    const gate = responseEntries[0];
    let a = {x:26.17,z:12.71}, b = {x:27.37,z:12.71};
    if (scenario.startsWith("ROVER")) {
      game.guide = {...newRoverGuide(),x:0,z:2};
      a = {x:-.71,z:2}; b = {x:.71,z:2};
    } else if (scenario === "shutter") {
      game.enterSafehouse([medic,casualty]);
      game.startRelay();
      a = gate.points[0]; b = gate.backs[0];
    } else if (scenario === "stairs") {
      a = {x:.8,z:-17.9}; b = {x:.8,z:-18.4};
      assert(floorAt(a.x,a.z)!==floorAt(b.x,b.z));
    }
    game.enemies = [];
    Object.assign(medic,a);
    Object.assign(casualty,b,{hp:0,downAt:game.now,respawnAt:Infinity});
    assert([a,b].every(p=>canStep(p,p.x,p.z)&&!game.blocksMovement(p.x,p.z)));
    const blockedSamples = Array.from({length:31},(_,i)=>game.blocksMovement(
      a.x+(b.x-a.x)*i/30, a.z+(b.z-a.z)*i/30)).filter(Boolean).length;
    assert(scenario==="stairs" ? blockedSamples===0 : blockedSamples>0);
    const companion = scenario.endsWith("companion"), states = [];
    let firstGrip = null, revived = null;
    for (let i=0;i<155;i++) {
      // Observe a full attempted rescue while closed, then lift the same shutter.
      if (i===75 && scenario==="shutter") game.cargo.response = {gate:0,phase:"entered",
        at:game.now-2,strikeAt:game.now-1,arrival:game.now-.2,closeAt:game.now+12};
      if (companion) drivePartner(game,medic,casualty,1/30);
      else game.command(medic,{kind:"input",life:medic.life,seq:medic.seq+1,
        dx:0,dz:0,yaw:0,pitch:0,use:true});
      game.tick(1/30);
      assert(!game.blocksMovement(medic.x,medic.z),"Medic entered a physical fixture");
      if (firstGrip===null && casualty.aid>0) firstGrip={tick:i+1,x:medic.x,z:medic.z};
      if (revived===null && casualty.hp>0) revived=i+1;
      if ([0,14,59,74,75,89,135,154].includes(i)) {
        const f=game.snapshot(), down=f.players.find(p=>p.id===casualty.id);
        states.push({tick:i+1,x:medic.x,z:medic.z,access:f.campaign.rescueAccess??null,
          aid:down.aid,hp:down.hp,shutter:f.campaign.cargo?.response?.phase??null});
      }
    }
    if (before || scenario==="stairs") {
      assert.equal(revived,60);
      assert.equal(firstGrip.tick,1);
    } else if (companion) {
      assert(firstGrip && Math.hypot(firstGrip.x-a.x,firstGrip.z-a.z)>.65);
      assert(revived>60 && revived<145 && states[0].access==="blocked");
    } else if (scenario==="shutter") {
      assert(states.slice(0,4).every(s=>s.access==="blocked" && s.hp===0 && s.aid===0));
      assert(states[4].access==="clear" && firstGrip.tick===76 && revived===135);
    } else {
      assert.equal(firstGrip,null);
      assert.equal(revived,null);
      assert(states.every(s=>s.access==="blocked" && s.hp===0 && s.aid===0));
    }
    results.push({scenario,medic:a,casualty:b,blockedSamples,separation:Math.hypot(a.x-b.x,a.z-b.z),
      firstGrip,revived,states});
  }
  return results;
}
