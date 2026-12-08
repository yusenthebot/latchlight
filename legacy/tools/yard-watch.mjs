// A watcher can follow a survivor it sees, or search the last point reported by
// its mate. The paired flanker commits to a wagon opening when one runner is
// exposed. Hiding behind the wagon ends visual updates to both roles.
import { Vector3 } from "three";
import { eyeHeight } from "../src/stance.js";
import { floorAt } from "../src/route.js";
import { listenerFootfall } from "../src/listener.js";
import { lookAlong, withinSightArc } from "../src/infected-swing.js";
import { yardFooting, yardSoundRoute } from "../src/yard-acoustics.js";
import { YARD_MUSTER } from "../src/yard.js";
import { sceneOccludes } from "./arena.mjs";

const eye = new Vector3(), ray = new Vector3();
const gap = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
export const atMuster = p => p.hp > 0 && gap(p,YARD_MUSTER) < 1.30 && p.z < -16.15;

export const yardPatrols = [
  [{x:106.25,z:3.5},{x:106.25,z:7.4}],
  [{x:97.15,z:-3.9},{x:97.15,z:-1.0}],
  [{x:91.65,z:-6.5},{x:91.65,z:-2.6}],
];

// These workers are present from the opening frame. Each post is hidden by
// a real wagon or shed column from both lift exits.
export const yardReservePosts = [
  {x:99, z:-1.8, yaw:-1.5}, {x:104, z:-11.8, yaw:2.5}, {x:97.3, z:5, yaw:1.4},
];

export function wakeYardReserve(e, source, now) {
  e.yardStirAt ??= now;
  e.sleeping = e.listening = false;
  if (e.hp) remember(e, source, now, 16);
}

export function seesSurvivor(worker, player, limit = 14, surfaces) {
  const range = gap(worker,player);
  if (range > limit || !player.hp) return false;
  const dx=player.x-worker.x, dz=player.z-worker.z;
  if (!withinSightArc(worker.yaw,dx,dz,range))
    return false;
  eye.set(worker.x,floorAt(worker.x,worker.z)+1.56,worker.z);
  ray.set(dx,floorAt(player.x,player.z)+eyeHeight(player.crouch)-eye.y,dz);
  const length=ray.length();
  return length<.08 || !sceneOccludes(eye,ray.multiplyScalar(1/length),length-.08,surfaces);
}
function remember(e,point,now,seconds) {
  e.yardPoint={x:point.x,z:point.z};
  e.yardUntil=now+seconds;
  e.alert=true;
}
const footRange = {concrete:5.1, ballast:6.3, timber:8.4};
export const yardHearSeconds = .72;
function hear(enemies, source, now, range, gunshot) {
  for (const e of enemies) {
    if (!e.hp || e.sleeping || e.attack > 0 || e.stun > 0 || e.yardSightUntil > now ||
        (!gunshot && e.yardLoudUntil > now)) continue;
    const route = yardSoundRoute(e,source,range);
    if (!route.gain || route.range > range * Math.sqrt(route.gain)) continue;
    const point = route.shade ? route.edge : source;
    if (!point) continue;
    if (!(e.yardSoundUntil > now) || (gunshot && !(e.yardLoudUntil > now))) {
      const bearing = lookAlong(e.yaw, point.x-e.x, point.z-e.z);
      e.yardHear = {at:now, side:Math.sign(bearing) || (e.id%2 ? -1 : 1)};
    }
    if (gunshot) e.yardLoudUntil=now+1.25;
    e.yardSoundUntil=now+1.6;
    remember(e,point,now,gunshot ? 4.6 : 3.3);
  }
}
export function yardGunshot(enemies,player,now) {
  hear(enemies,player,now,30,true);
}
export function yardFootsteps(enemies,players,now,dt) {
  for (const p of players) {
    const step=listenerFootfall(p,dt);
    if (!step) continue;
    const radius=footRange[yardFooting(p.x,p.z)] * (step>3 ? 1.72 : 1);
    hear(enemies,p,now,radius,false);
  }
}
function see(e,point,now,seconds) {
  e.yardHear=null;
  e.yardSightUntil=now+.85;
  remember(e,point,now,seconds);
}
export function scanYard(enemies,alive,now) {
  const sightings = new Map();
  for(const e of enemies) {
    if(!e.hp || e.sleeping) continue;
    const seen=alive.filter(p=>seesSurvivor(e,p)).sort((a,b)=>gap(e,a)-gap(e,b));
    sightings.set(e,seen);
    if(seen.length) see(e,seen[0],now,5.4);
  }
  const lookout=enemies[0], flanker=enemies[1];
  if (!lookout?.hp || !flanker?.hp) return;
  const exposed=sightings.get(lookout);
  if(exposed?.length!==1 || sightings.get(flanker)?.some(p=>p!==exposed[0] || gap(flanker,p)<4)) return;
  const runner=exposed[0];
  // Wait on the runner's side of the next opening. Crossing the middle
  // of the car instead would direct the actor straight into its steel body.
  const side=runner.x>100 ? 103 : 97;
  const opening=runner.z>1.0 ? 0 : -14.55;
  see(flanker,{x:side,z:opening},now,4.3);
}

export function yardGoal(e,now) {
  if(e.yardPoint && now<e.yardUntil) return e.yardPoint;
  e.yardPoint=null;
  e.alert=false;
  if (e.yardPost) return e.yardPost;
  const patrol=yardPatrols[e.id];
  let index=e.patrolIndex??0;
  if(gap(e,patrol[index])<.25) {
    e.patrolIndex=index=1-index;
  }
  return patrol[index];
}
