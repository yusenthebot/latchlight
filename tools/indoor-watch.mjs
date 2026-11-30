import { listenerFootfall } from "../src/listener.js";
import { audibleOpening } from "../src/room-acoustics.js";
import { lookAlong, withinSightArc } from "../src/infected-swing.js";
import { seesSurvivor } from "./yard-watch.mjs";

const distance = (a,b) => Math.hypot(a.x-b.x, a.z-b.z);

export function rememberContact(e, source, now) {
  if (!e.indoor) return;
  e.indoor.point = {x:source.x, z:source.z};
  e.indoor.until = now + 5.5;
  e.indoor.lamp = null;
  e.indoor.lampOwner = null;
  e.noiseTurn = null;
}

export function hearIndoor(enemies, source, now, radius, loud) {
  for (const e of enemies) {
    const watch = e.indoor;
    if (!watch || (e.alert && !watch.point) || !e.hp || e.attack > 0 || watch.seenUntil > now ||
        (!loud && watch.loudUntil > now)) continue;
    const point = audibleOpening(e,source,radius);
    if (!point) continue;
    if (watch.until <= now || !watch.point || (loud && !(watch.loudUntil > now))) {
      const side = Math.sign(lookAlong(e.yaw,point.x-e.x,point.z-e.z)) || (e.id%2 ? -1 : 1);
      e.noiseTurn = {at:now,side};
    }
    if (loud) watch.loudUntil = now + .85;
    watch.lamp=null;
    watch.lampOwner=null;
    watch.point = {x:point.x,z:point.z};
    watch.until = now + (loud ? 6 : 3.6);
    e.alert = true;
  }
}

const visibleBeam=.07;
function noticeLamp(e,players,now,surfaces,light) {
  const watch=e.indoor;
  // A beam can introduce a resting worker to a distant source. Once the
  // worker is pursuing a known sight or sound, a second lamp cannot steal it.
  const owner=watch.lampOwner;
  if (e.attack>0 || e.stun>0 || (e.alert && !owner)) {
    watch.lamp=null;
    return null;
  }
  let source=null, strongest=visibleBeam;
  for (const p of players) {
    if (owner && (owner.id!==p.id || owner.life!==p.life)) continue;
    if (!p.lamp || !withinSightArc(e.yaw,p.x-e.x,p.z-e.z,distance(e,p))) continue;
    const level=light.visible(p,e,surfaces);
    if (level<visibleBeam) continue;
    if (watch.lamp?.id===p.id) {source=p;break;}
    if (level>=strongest) {source=p;strongest=level;}
  }
  if (!source) {watch.lamp=null;return null;}
  if (source.id!==watch.lamp?.id) watch.lamp={id:source.id,since:now,glanced:false};
  const focus=watch.lamp, age=now-focus.since;
  if (age>=.15 && !focus.glanced) {
    const side=Math.sign(lookAlong(e.yaw,source.x-e.x,source.z-e.z)) || (e.id%2 ? -1 : 1);
    e.noiseTurn={at:now,side};
    focus.glanced=true;
  }
  // Brief flickers preserve recognition. After a gap, verify the beam again
  // before replacing the remembered position with a new sighting.
  const recognitionTime=owner ? (now-owner.lastSeen<=.24 ? 0 : .30) : .75;
  if (age<recognitionTime) return null;
  if (owner) owner.lastSeen=now;
  else watch.lampOwner={id:source.id,life:source.life,lastSeen:now};
  return source;
}

export function noticeIndoor(enemies, players, now, dt, surfaces, light) {
  for (const player of players) {
    const foot = listenerFootfall(player,dt);
    if (foot) hearIndoor(enemies,player,now,foot,false);
  }
  for (const e of enemies) {
    const watch = e.indoor;
    if (!watch || !e.hp || (e.alert && !watch.point)) continue;
    if (e.noiseTurn && now-e.noiseTurn.at >= .72) e.noiseTurn=null;
    // A downed survivor is no longer a live target. Keep the last sighting
    // until the next scan so the other workers still get their movement tick.
    if (watch.seenUntil > now && !players.some(p=>p.id === watch.seenId))
      watch.seenUntil = now;
    if (watch.lampOwner && (now>=watch.until ||
        !players.some(p=>p.id===watch.lampOwner.id && p.life===watch.lampOwner.life))) {
      watch.lampOwner=null;
      watch.lamp=null;
    }
    if (watch.lamp && (!light || !players.some(p=>p.id===watch.lamp.id && light.aim(p,e)>=visibleBeam)))
      watch.lamp=null;
    if (watch.scanAt > now) continue;
    watch.scanAt = now + .16;
    let nearest, range = 8.2;
    for (const p of players) {
      const gap = distance(e,p);
      if (gap < range && seesSurvivor(e,p,range,surfaces)) {
        nearest=p;
        range=gap;
      }
    }
    if (nearest) {
      watch.lamp=null;
      if (watch.lampOwner?.id===nearest.id) watch.lampOwner.lastSeen=now;
      else watch.lampOwner=null;
    }
    else if (light) nearest=noticeLamp(e,players,now,surfaces,light);
    if (nearest) {
      watch.point={x:nearest.x,z:nearest.z};
      watch.until=now+5.5;
      watch.seenUntil=watch.scanAt;
      watch.seenId=nearest.id;
      e.noiseTurn=null;
      e.alert=true;
    } else if (now>=watch.until) {
      watch.point=null;
      watch.field=null;
      e.alert=false;
    }
  }
}
