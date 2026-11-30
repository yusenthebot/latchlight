import assert from "node:assert/strict";
import test from "node:test";
import { DOOR, RISE, houseNext, jumpClearance, moveHouse } from "../src/solo-layout.js";
import { HouseAudio, canReachFixture } from "../src/solo-field.js";

test("the pantry wall blocks first aid but the counter front permits it", () => {
  const tin = {x:-4.78,y:0,z:-.45};
  assert.equal(canReachFixture({x:-4.78,y:0,z:-1.892},tin),false);
  assert.equal(canReachFixture({x:-4.03,y:0,z:-.45},tin),true);
});
test("an off-centre approach clears the landing jamb and reaches the radio",()=>{
  const actor={x:3.2085,y:RISE,z:-3.58573}, target={x:-4.1,y:RISE,z:4.9};
  for(let i=0;i<450 && Math.hypot(actor.x-target.x,actor.z-target.z)>.09;i++){
    const next=houseNext(actor,target,true), dx=next.x-actor.x, dz=next.z-actor.z, distance=Math.hypot(dx,dz);
    assert.ok(distance>.035,"waypoint must remain reachable by a walking step");
    moveHouse(actor,.038*dx/distance,.038*dz/distance,{doorOpen:true});
  }
  assert.ok(Math.hypot(actor.x-target.x,actor.z-target.z)<.09);
});
test("a jumper clears a bench but does not enter a mattress or a lintel", () => {
  const guest = {x:-3.9,y:RISE,z:-2};
  moveHouse(guest,-.9,0,{doorOpen:true,jump:.72});
  assert.ok(guest.x> -4.12);
  assert.ok(jumpClearance(DOOR,1.6) < .5);
});
test("unbolting a door brightens the sound across it; an upper slab still muffles it", () => {
  const sound=new HouseAudio();
  Object.assign(sound,{x:1.5,earY:1.5,z:-1.23});
  const voice={x:1.5,y:0,z:-2.45};
  const closed=sound.roomPlacement(voice);
  sound.doorOpen=true;
  const open=sound.roomPlacement(voice);
  assert.ok(closed.cutoff < open.cutoff);
  assert.ok(sound.roomPlacement({...voice,y:RISE}).gain < open.gain);
});
