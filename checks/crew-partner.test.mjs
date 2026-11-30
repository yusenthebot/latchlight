import test from "node:test";
import assert from "node:assert/strict";
import { Campaign } from "../tools/campaign.mjs";
import { drivePartner } from "../tools/crew-partner.mjs";
import { DOCK, GENERATOR_ACCESS, RECORDER, RENDEZVOUS, SWITCH, packStations, atHandoff, atPack, atGenerator } from "../src/chapter.js";
import { LIFT } from "../src/annex.js";
import { floorAt, reachable } from "../src/route.js";
import { nextStep,pursuitField } from "../src/walk-grid.js";

const dt=1/30;
const dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
function room(){
  const game=new Campaign();
  const human=game.add(),bot=game.add();
  return {game,human,bot};
}
function command(g,p,kind,m={}){
  g.command(p,{kind,seq:p.seq+1,life:p.life,epoch:g.epoch,...m});
}
test("a waiting player can explore quietly and the companion revives a downed partner",()=>{
  const {game,human,bot}=room();
  for(let n=0;n<60;n++){drivePartner(game,bot,human,dt);game.tick(dt);}
  assert.equal(game.stage,"search");
  assert(dist(bot,human)<2 && !game.enemies.some(e=>e.sleeping===false && e.suspicion));
  Object.assign(human,{hp:0,respawnAt:Infinity,downAt:game.now});
  for(let n=0;n<180 && !human.hp;n++){drivePartner(game,bot,human,dt);game.tick(dt);}
  assert.equal(human.hp,45);
  assert.equal(bot.rescues,1);
});

for(const handoff of [false,true]) test("both chapters and a rematch with "+(handoff ? "the companion" : "the player")+" carrying the case",()=>{
  const seats=room(), game=seats.game;
  const [human,bot]=handoff ? [seats.human,seats.bot] : [seats.bot,seats.human];
  const stages=new Set();
  let field,handed=false,observedCarrier=false,armed=false;
  const goals=[];
  for(let tick=0;tick<6500;tick++){
    const stage=game.stage;
    if(!stages.has(stage))goals.push([stage,Math.round(game.now)]);
    stages.add(stage);
    if(stage==="won")break;
    if(stage==="lost")break;
    if(stage==="safehouse"){
      command(game,human,"continue");
    } else {
      let goal,use=false;
      if(stage==="search" && (!human.collected || !bot.collected)) {
        goal=packStations[human.id];
        use=!human.collected && atPack(human);
      } else if(stage==="search"){
        goal=GENERATOR_ACCESS;use=atGenerator(human);
      } else if(stage==="hold") {
        // Sweep the production floor if the last infected circle behind covers.
        const contacts=game.enemies.filter(e=>e.hp && !e.sleeping).sort((a,b)=>dist(a,human)-dist(b,human));
        goal=game.nextWave===3 && contacts.length ? contacts[0] : {x:19.5,z:Math.floor(game.now/4)%2 ? 3 : -4};
      }
      else if(stage==="extract")goal=RENDEZVOUS;
      else if(stage==="recover"){goal=RECORDER;use=dist(human,goal)<.95;}
      else if(stage==="deliver"){
        if (handoff && game.cargo.carrier===human.id && !handed) {
          if(armed){command(game,human,"drop");handed=true;}
          armed=true;
        }
        observedCarrier ||= game.cargo.carrier===bot.id;
        goal=handoff ? SWITCH : DOCK;use=atHandoff(human,!handoff);
      } else goal={x:LIFT.x-.5,z:LIFT.z};
      field=pursuitField(goal,field);
      const next=nextStep(human,goal,field);
      const movement=dist(human,goal)>.12 ? 1/Math.max(.001,dist(human,next)) : 0;
      const x=(next.x-human.x)*movement,z=(next.z-human.z)*movement;
      const e=game.enemies.filter(e=>e.hp && !e.sleeping && e.call!=="dormant" && dist(e,human)<13 && reachable(human,e)).sort((a,b)=>dist(a,human)-dist(b,human))[0];
      const aim=e??goal, yaw=Math.atan2(human.x-aim.x,human.z-aim.z);
      const pitch=e ? Math.atan2(floorAt(e.x,e.z)-floorAt(human.x,human.z)-.5,Math.max(.01,dist(human,e))) : 0;
      if(!human.ammo[human.slot] && !use && !human.reloadAt){
        if(human.reserve[human.slot])command(game,human,"reload");
        else if(human.ammo[1-human.slot] || human.reserve[1-human.slot]) command(game,human,"slot",{slot:1-human.slot});
      }
      command(game,human,"input",{dx:x*Math.cos(yaw)-z*Math.sin(yaw),dz:x*Math.sin(yaw)+z*Math.cos(yaw),pitch,yaw,use,sprint:true,trigger:!!e&&!use&&human.slot===1});
      if(e && !use && human.slot===0) command(game,human,"shot");
      if(e && !use && dist(human,e)<1.3 && game.now>=human.shoveAt)command(game,human,"shove");
    }
    drivePartner(game,bot,human,dt);
    game.tick(dt);
  }
  assert.equal(game.stage,"won",JSON.stringify({goals,box:game.cargo,p:[human,bot].map(p=>[p.x,p.z,p.hp,p.collected,p.input]),enemies:game.enemies.filter(e=>e.hp).map(e=>[e.x,e.z,e.hp,e.sleeping])}));
  assert.equal(observedCarrier,handoff);
  assert.equal(handed,handoff);
  assert.equal(game.cargo.finalCourier,handoff ? bot.id : human.id);
  assert(stages.has("safehouse") && stages.has("lift") && human.collected && bot.collected);
  drivePartner(game,bot,human,dt);
  assert.equal(game.stage,"won");
  command(game,human,"retry");
  drivePartner(game,bot,human,dt);
  assert.equal(game.stage,"search");
});

test("a recorder call assigns the ticket press and a moving conveyor lets the companion receive the case",async()=>{
  const {game,human,bot}=room();
  game.enterSafehouse([human,bot]);
  game.startRelay();
  // Isolate the optional machinery. The two full runs above keep all live enemies.
  game.enemies=[];
  Object.assign(human,RECORDER);
  Object.assign(bot,{x:8.1,z:-11.4});
  command(game,human,"radio");
  assert.equal(game.radio.get(human.id).type,"ticket");
  for(let n=0;n<220 && game.cargo.dispatch.posted===null;n++){
    drivePartner(game,bot,human,dt);
    game.tick(dt);
  }
  assert.equal(game.cargo.dispatch.posted,game.cargo.dispatch.manifest);
  assert.equal(game.radio.get(human.id).ack,true);
  assert.equal(bot.useLatch,true);
  function use(held){
    command(game,human,"input",{dx:0,dz:0,yaw:0,pitch:0,use:held});
    drivePartner(game,bot,human,dt);game.tick(dt);
  }
  use(true);
  assert.equal(game.cargo.carrier,human.id);
  const { ROLLER }=await import("../src/transfer-gallery.js");
  Object.assign(human,ROLLER.loadAccess);
  Object.assign(bot,{x:26,z:-22.8});
  use(false);use(true);use(false);
  assert(game.cargo.roller);
  for(let n=0;n<330 && game.cargo.carrier==null;n++){
    drivePartner(game,bot,human,dt);game.tick(dt);
  }
  assert.equal(game.cargo.carrier,bot.id);
  assert.equal(game.cargo.roller,null);
});

test("following uses the leader's footfall range and crouch, with a separate catch-up gait",()=>{
  for(const gait of ["walk","crouch","sprint","catch-up","rescue"]){
    const {game,human,bot}=room();
    const sleeper=game.enemies.find(e=>e.sleeping);
    game.enemies=[sleeper];
    const close=gait==="crouch";
    Object.assign(bot,{x:12.5,z:close ? -16.8 : -14});
    Object.assign(human,{x:12.5,z:bot.z+(gait==="catch-up" ? 6.9 : 3.4)});
    if(gait==="rescue")Object.assign(human,{hp:0,respawnAt:Infinity,downAt:game.now});
    let peak=0, suspicion=0;
    for(let i=0;i<6;i++){
      command(game,human,"input",{dx:0,dz:1,yaw:0,pitch:0,sprint:gait==="sprint",crouch:close});
      drivePartner(game,bot,human,dt);
      game.tick(dt);
      peak=Math.max(peak,Math.hypot(bot.vx,bot.vz));
      suspicion=Math.max(suspicion,sleeper.suspicion);
    }
    const expected=close ? 1.02 : gait==="walk" ? 2.28 : 3.55;
    assert(Math.abs(peak-expected)<.02,gait+" peak "+peak);
    if(close || gait==="walk") assert.equal(suspicion,0,gait);
    else assert(suspicion>0,gait+" must actually be audible at this distance");
  }
});
