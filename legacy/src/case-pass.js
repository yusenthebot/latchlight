import { reachable } from "./route.js";
import { atHandoff, atPack } from "./chapter.js";
import { atRollerEnd } from "./case-roller.js";

export const casePassSeconds = .5;
const facing = (actor,dx,dz,gap) => -Math.sin(actor.yaw)*dx - Math.cos(actor.yaw)*dz > .55*gap;
const steady = actor => Math.hypot(actor.vx,actor.vz)<.10;
const withinPassingDistance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z)<1.35;

// A transfer station owns its usual E action even when the pair stand together.
export function casePassLane(carrier,receiver) {
  return carrier?.hp>0 && receiver?.hp>0 && !atHandoff(carrier,true) &&
    !atHandoff(receiver,false) && !atRollerEnd(carrier,true) &&
    (carrier.collected || !atPack(carrier)) && (receiver.collected || !atPack(receiver));
}

export function casePassRequest(self,peer,blocksFixture) {
  if (!self?.hp || !peer?.hp || !steady(self)) return false;
  const dx=peer.x-self.x, dz=peer.z-self.z, gap=Math.hypot(dx,dz);
  return gap>.01 && gap<2.5 && facing(self,dx,dz,gap) && reachable(self,peer,blocksFixture);
}

export function casePassStance(carrier,receiver,blocksFixture) {
  return casePassLane(carrier,receiver) && withinPassingDistance(carrier,receiver) &&
    casePassRequest(carrier,receiver,blocksFixture) && casePassRequest(receiver,carrier,blocksFixture);
}

export function clearCasePass(box) {
  if (!box) return;
  box.pass=null;
  box.passInvite=0;
}

export function releaseCaseGrip(box,player) {
  const pass=box?.pass;
  if (!pass) return;
  const grip=player.id===pass.from ? "offering" : "accepting";
  if (pass[grip] || pass.progress) box.pass={...pass,progress:0,[grip]:false};
}

// The owner changes only after both seats hold through the same uninterrupted
// interval. Keep these controls independent of the loading dock's progress.
export function advanceCasePass(box,carrier,receiver,eligible,blocksFixture,dt) {
  const old=box.pass;
  clearCasePass(box);
  if (!casePassLane(carrier,receiver)) return false;
  const carrierReady=casePassRequest(carrier,receiver,blocksFixture);
  const receiverReady=casePassRequest(receiver,carrier,blocksFixture);
  if (carrierReady && !carrier.useLatch) box.passInvite |= 1<<carrier.id;
  if (receiverReady && !receiver.useLatch) box.passInvite |= 1<<receiver.id;
  if (!carrierReady || !receiverReady || !withinPassingDistance(carrier,receiver)) return false;
  if (carrier.useLatch && receiver.useLatch) return false;
  const offering=eligible.has(carrier.id) && !carrier.useLatch;
  const accepting=eligible.has(receiver.id) && !receiver.useLatch;
  const prior=old?.from===carrier.id && old.to===receiver.id ? old.progress : 0;
  const progress=offering && accepting ? Math.min(1,prior+dt/casePassSeconds) : 0;
  box.pass={from:carrier.id,to:receiver.id,offering,accepting,progress};
  if (progress<1-1e-9) return false;
  clearCasePass(box);
  return true;
}
