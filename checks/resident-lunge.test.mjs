import test from "node:test";
import assert from "node:assert/strict";
import { Quaternion, Vector3 } from "three/webgpu";
import { makeInfected } from "../src/infected.js";
import { advanceResidentLunge, handContact, interruptResidentLunge, lungePose, lungeReach,
  resolveResidentLunge, startResidentLunge, trimLungeAtPlayer } from "../src/resident-lunge.js";
import { houseActorGround as terrain } from "../src/solo-actor-ground.js";
import { houseFloor, moveHouse } from "../src/solo-layout.js";
import { fireDoorAmbush } from "../src/solo-alert.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

const dt=1/60;
const position=bone=>bone.getWorldPosition(new Vector3());

function performLunge(asset,id,dodge,door=false) {
  const actor=makeInfected(asset,id,null,false,null,false,terrain,true,door);
  const start=door ? {x:1.44,y:0,z:-2.59} : {x:-3.18,y:0,z:-.55};
  actor.root.position.copy(start);
  const player={x:start.x,y:0,z:start.z+1.95};
  const target={...player,y:1.58};
  const hands=["left","right"].map(side=>actor.volumes.findLast(v=>v.part==="arm"&&v.side===side).end);
  const head=actor.volumes[0].bone;
  const clear=door && actor.root.getObjectByName("PorterLeftEye");
  actor.update(dt,{speed:0,poseTime:0});
  const standing=position(head).y;
  const prior=hands.map(position);
  const lunge=startResidentLunge(0,null,door);
  const events=[];
  let crouched=false, twoArms=false, closest=Infinity, stopY=standing;
  let leading=0, handToLens=Infinity, contactPhase, gazeError=Infinity, afterContact=standing;
  for (let i=0;i<100 && lunge.phase<1;i++) {
    if(dodge && lunge.phase>.19)player.x+=dt*2.55;
    const travel=trimLungeAtPlayer(actor.root.position,player,0,advanceResidentLunge(lunge,dt));
    actor.root.position.z+=travel;
    const stance=lungePose(lunge.phase,lunge.resolve==="miss");
    const arrival=door && fireDoorAmbush(1+i*dt,.35+i*dt,actor.root.position,lunge);
    const eye={...player,y:1.58};
    if(arrival){arrival.target=eye;arrival.strikeTarget=target;}
    actor.update(dt,{
      speed:travel/dt,attacking:true,attackLength:lunge.duration,attackRemaining:(1-lunge.phase)*lunge.duration,
      residentLunge:{...stance,forward:1,arm:0},doorAmbush:arrival,poseTime:(i+1)*dt,
    });
    const current=hands.map(position);
    const chest={...player,y:1.3};
    const touched=current.some((p,index)=>handContact(prior[index],p,chest));
    for (const [index,point] of current.entries())prior[index].copy(point);
    const resolved=resolveResidentLunge(lunge,touched);
    if(resolved){
      events.push(resolved);
      contactPhase=lunge.phase;
      if (clear) {
        const {gazeYawAxis,gazePitchAxis}=clear.userData;
        const facing=new Vector3().crossVectors(new Vector3(...gazeYawAxis),new Vector3(...gazePitchAxis))
          .applyQuaternion(clear.getWorldQuaternion(new Quaternion()));
        gazeError=facing.angleTo(new Vector3().copy(eye).sub(position(clear)));
      }
    }
    if(lunge.elapsed>.94 && lunge.elapsed<1.04) afterContact=Math.min(afterContact,position(head).y);
    if(lunge.phase>.19 && lunge.phase<.34) leading=Math.max(leading,current[0].z-current[1].z);
    for(const hand of current)handToLens=Math.min(handToLens,hand.distanceTo(eye));
    if(lunge.phase>.21 && lunge.phase<.26)
      crouched=position(head).y<standing-.21 && Math.abs(actor.root.position.z-start.z)<.001;
    if(lunge.phase>.56 && lunge.phase<.66)
      twoArms ||= current.every(hand=>hand.z>actor.root.position.z+.54);
    if(lunge.phase>.71 && lunge.phase<.76)stopY=Math.min(stopY,position(head).y);
    closest=Math.min(closest,Math.hypot(actor.root.position.x-player.x,actor.root.position.z-player.z));
  }
  return {events,crouched,twoArms,closest,stopY,standing,leading,handToLens,contactPhase,
    gazeError,afterContact,end:actor.root.position.z-start.z};
}

for (const [id,asset] of infectionRigs.entries()) {
  test("an announced two-arm lunge crosses real space, hits once and can be sidestepped · "+id,()=>{
    const still=performLunge(asset,id,false), dodge=performLunge(asset,id,true);
    assert.deepEqual(still.events,["hit"]);
    assert.deepEqual(dodge.events,["miss"]);
    assert.ok(still.crouched && still.twoArms && still.end>.96 && still.closest>=.60);
    assert.ok(dodge.stopY<dodge.standing-.30);
  });
}

test("the fire-door porter leads with one hand, lands below the lens once and misses a sidestep",()=>{
  const same=performLunge(infectionRigs[0],4,false,true);
  const evade=performLunge(infectionRigs[0],4,true,true);
  assert.deepEqual(same.events,["hit"]);
  assert.deepEqual(evade.events,["miss"]);
  assert.ok(same.contactPhase>=.46 && same.contactPhase<=.66);
  assert.ok(same.leading>.17 && same.handToLens>.20);
  assert.ok(same.gazeError<.19 && same.afterContact<same.standing-.23);
});

test("closed door and stair rail keep the body on its original side",()=>{
  const project=({point,yaw,open})=>{
    const lunge=startResidentLunge(yaw);
    while(lunge.phase<1){
      const travel=advanceResidentLunge(lunge,dt);
      moveHouse(point,Math.sin(yaw)*travel,Math.cos(yaw)*travel,{doorOpen:open});
    }
    return point;
  };
  assert.ok(project({point:{x:1.47,y:0,z:-2.54},yaw:0,open:false}).z < -1.87);
  assert.ok(project({point:{x:1.47,y:0,z:-2.54},yaw:0,open:true}).z > -1.53);
  const x=3.58,z=-1.0;
  const y=houseFloor(x,z);
  const stair=project({point:{x,y,z},yaw:-Math.PI/2,open:true});
  assert.ok(stair.x>3.33 && Math.abs(stair.y-y)<.005);
});

test("contact window returns a single decision and does not reach different levels",()=>{
  const lunge=startResidentLunge(0);
  while(lunge.phase<.49)advanceResidentLunge(lunge,dt);
  assert.equal(resolveResidentLunge(lunge,true),"hit");
  assert.equal(resolveResidentLunge(lunge,true),null);
  const floor={x:0,y:1.2,z:.7};
  assert.equal(handContact({x:0,y:4.2,z:.8},{x:0,y:4.34,z:.6},floor),null);
  assert.equal(trimLungeAtPlayer({x:0,y:0,z:0},{x:0,y:0,z:1},0,1),.4);
  assert.equal(trimLungeAtPlayer({x:0,y:0,z:0},{x:0,y:3.1,z:1},0,1),1);
});

test("light impacts do not restart a committed lunge, hard support loss and death cancel it",()=>{
  const fresh=()=>({lunge:startResidentLunge(0),wind:.69,stun:.29,recovery:{type:"brace",until:.35,age:0}});
  const braced=fresh();
  interruptResidentLunge(braced,{part:"arm",dead:false,recovery:braced.recovery});
  interruptResidentLunge(braced,{part:"torso",dead:false,recovery:braced.recovery});
  assert.ok(braced.lunge && braced.lunge.bruised>.4 && braced.stun<.06 && !braced.recovery);
  const survivor={...fresh(),lunge:null,cool:0,pressureGrace:0};
  interruptResidentLunge(survivor,{part:"arm",dead:false,recovery:survivor.recovery});
  assert.ok(survivor.recovery.until<.24 && survivor.pressureGrace>1);
  survivor.cool=0;
  interruptResidentLunge(survivor,{part:"torso",dead:false,recovery:survivor.recovery});
  assert.ok(survivor.cool===0 && survivor.stun<.06 && !survivor.recovery);
  for(const [part,dead,type] of [["head",false,"brace"],["leg",false,"kneel"],["torso",true,"brace"]]){
    const actor=fresh();
    interruptResidentLunge(actor,{part,dead,recovery:{type}});
    assert.equal(actor.lunge,null);
    assert.equal(actor.wind,0);
  }
  assert.ok(lungeReach({limp:.6,arm:.7})<lungeReach());
});
