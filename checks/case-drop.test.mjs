import assert from "node:assert/strict";
import test from "node:test";
import { caseRebound, droppedCase, fallingCasePose, releaseCase } from "../src/case-drop.js";
import { TRANSFER_BENCH } from "../src/annex.js";
import { canStep, floorAt, reachable } from "../src/route.js";
import { callTarget, callType, callValid } from "../src/squad-radio.js";

test("the same release settles within reach from standing, a crouch and the receiving cradle", () => {
  for (const [crouch, docked] of [[false,false],[true,false],[false,true]]) {
    const holder={x:19.15,z:-18.8,yaw:0.71,crouch};
    const cargo=releaseCase(holder, 5, docked);
    const origin=fallingCasePose(cargo,0), landed=fallingCasePose(cargo,cargo.release.impact);
    const rest=fallingCasePose(cargo,cargo.release.impact+caseRebound+0.001);
    assert.equal(origin.y,docked ? TRANSFER_BENCH.height+0.088 : crouch ? 0.44 : 0.69);
    assert(origin.y>landed.y && Math.abs(landed.roll)>0.1);
    assert(fallingCasePose(cargo,cargo.release.impact+caseRebound/2).y>0.035);
    assert(Math.abs(rest.y-(floorAt(cargo.x,cargo.z)+0.01))<1e-8);
    assert.equal(rest.roll,0);
    assert(reachable(holder,rest) && Math.hypot(holder.x-rest.x,holder.z-rest.z)<1.15);
    assert.deepEqual(rest,fallingCasePose(cargo,25));
  }
});

test("a right hand facing a partition drops back into accessible floor space", () => {
  const holder={x:15.57,z:-12,yaw:0,crouch:false};
  assert(canStep(holder,holder.x,holder.z));
  assert(!canStep(holder,holder.x+0.34,holder.z-0.12));
  const rest=releaseCase(holder,0,false);
  assert(rest.x <= holder.x && reachable(holder,rest));
  assert.equal(rest.release.x,holder.x);
  const corner = {x:26.34,z:5.52,yaw:Math.PI,crouch:false};
  const safe = releaseCase(corner,0,false);
  assert(reachable(corner,safe));
  for (const dx of [-0.065,0.065]) for (const dz of [-0.065,0.065])
    assert(canStep(safe,safe.x+dx,safe.z+dz));
});

test("a found-case call points to this drop and clears on pickup, redrop, docking and wipe", () => {
  const p={x:22,z:-15,hp:100,id:0,life:2,yaw:0}, peer={...p,id:1};
  const game={epoch:3,now:8,stage:"deliver",cargo:{...releaseCase(p,7,false),carrier:null,dropped:true}};
  const call={epoch:3, life:2, type:"case", until:22,x:game.cargo.x,z:game.cargo.z,dropAt:7};
  assert.equal(callType(game,p,peer),"case");
  assert.deepEqual(callTarget(call),{x:game.cargo.x,z:game.cargo.z,label:"掉落的记录箱"});
  assert(callValid(game,call,p,peer));
  assert.equal(callType(game,{...p,hp:0},peer),"rescue");
  game.cargo.carrier=1;
  assert(!callValid(game,call,p,peer));
  game.cargo.carrier=null;
  game.cargo.release.at=9;
  assert(!callValid(game,call,p,peer));
  for(const stage of ["egress","lift","won","lost"]) assert(!droppedCase({...game,stage}));
});
