import test from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { makeInfected } from "../src/infected.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

const point = bone => bone.getWorldPosition(new Vector3());
const part = (actor, name) => actor.volumes.find(v => v.part === name);
const soles = actor => actor.volumes.filter(v => v.part === "leg" && v.end.name.endsWith("Foot")).map(v => v.end);
const hands = actor => actor.volumes.filter(v => v.part === "arm" && /Hand$|Palm$/.test(v.end.name)).map(v => v.end);

for (const [kind, rig] of infectionRigs.entries()) {
  const duration = clip => rig.clips.find(c => c.name === clip).duration;
  const make = id => makeInfected(rig, id);
  test("same body, distinct stride and shoulder carriage on rig " + kind, () => {
    // IDs three apart share exactly the same stature and mesh.
    const walkers = [kind, kind+3, kind+6, kind+9].map(make);
    const starts = walkers.map(actor => {
      actor.update(0, {speed:1.15,hydrate:true});
      return actor.clipTime / duration("walk");
    });
    for (let i=0;i<starts.length;i++)
      for (const other of starts.slice(i+1)) {
        const delta = Math.abs(starts[i]-other);
        assert.ok(Math.min(delta,1-delta) > .13);
      }
    const midstride = .24 * duration("walk");
    const shifts = walkers.map((actor, n) => {
      const base = make(kind+3*n);
      base.update(0, {speed:1.15,hydrate:true,clipTime:midstride,sleeping:true});
      actor.update(0, {speed:1.15,clipTime:midstride});
      const shifted = hands(actor).map((h,i) => point(h).sub(point(hands(base)[i])));
      assert.ok(point(part(actor,"head").bone).distanceTo(point(part(base,"head").bone)) > .012);
      for (let i=0;i<2;i++) assert.ok(point(soles(actor)[i]).distanceTo(point(soles(base)[i])) < 1e-8);
      return shifted;
    });
    // Opposing guarded shoulders must produce visibly different hand paths even at matching time.
    assert.ok(shifts.some((s,i) => shifts.slice(i+1).some(t => s[0].distanceTo(t[0]) > .065)));
  });

  test("matching host clip clocks agree on both feet, wrists and head through walk, run and swipe on rig "+kind, () => {
    const host=make(kind+3), remote=make(kind+3);
    for(let frame=0;frame<125;frame++) {
      const state={speed:frame<40?1.15:2.1,attacking:frame>=75,attackLength:.95,hydrate:frame===0};
      const dt=1/60;
      host.update(dt,state);
      remote.update(dt,{...state,clipTime:host.clipTime,poseAge:0});
      const markers = actor => [...soles(actor),...hands(actor),part(actor,"head").bone].map(point);
      markers(host).forEach((p,i)=>assert.ok(p.distanceTo(markers(remote)[i]) < 1e-5));
    }
  });

  test("windup displaces the head and wrist before releasing into the original swipe on rig "+kind, () => {
    const actor=make(kind+3), base=make(kind+3);
    const drift = phase => {
      const state={speed:0,attacking:true,attackLength:.91,hydrate:true,clipTime:phase*duration("attack")};
      actor.update(0,state);
      base.update(0,{...state,sleeping:true});
      return [point(part(actor,"head").bone).distanceTo(point(part(base,"head").bone)),
        ...hands(actor).map((h,i)=>point(h).distanceTo(point(hands(base)[i])))];
    };
    const windup=drift(.25);
    assert.ok(windup[0]>.02 && Math.max(...windup.slice(1))>.04);
    for (const phase of [.50,.62,.79]) assert.ok(Math.max(...drift(phase)) < 1e-8);
  });

  test("footstep is emitted at the correct shoe once per plant with an uneven load and no seek burst on rig "+kind, () => {
    const actor=make(kind);
    const clip=duration("walk"), heard=[];
    function at(phase, fields={}) {
      actor.update(0,{speed:1.13,clipTime:phase*clip,...fields},(p,take,weight)=>{
        const which=take%2;
        assert.ok(p.distanceTo(point(soles(actor)[which])) < 1e-7);
        assert.ok(p.y < .16);
        heard.push({which,weight,take});
      });
    }
    at(.46,{hydrate:true});
    for(const phase of [.47,.49,.501,.499,.505,.55,.74,.94,.999,.005,.1,.28,.49,.51]) at(phase);
    assert.deepEqual(heard.map(h=>h.which),[1,0,1]);
    assert.ok(Math.abs(heard[0].weight-heard[1].weight)>.10);
    assert.notEqual(heard[0].take,heard[2].take);
    at(.94,{hydrate:true});
    at(.01);
    at(.03,{sleeping:true});
    at(.55);
    assert.equal(heard.length,3);
    actor.reset();
    at(.05);
    assert.equal(heard.length,3);
  });
}

for (const [kind, rig] of infectionRigs.entries()) {
  test("a returning player sees the same wounded torso and head on rig " + kind, () => {
    for (const speed of [0, 1.2, 2.1]) {
      const live = makeInfected(rig, kind + 3);
      const returning = makeInfected(rig, kind + 3);
      const state = {speed, wounded:true, breathOrigin:0};
      for (let tick = 1; tick <= 76; tick++) {
        live.update(1/30, {...state, poseTime:tick/30, hydrate:tick === 1});
      }
      returning.update(0, {...state, poseTime:76/30, poseAge:0, clipTime:live.clipTime, hydrate:true});
      for (const name of ["head", "torso"]) {
        const a = part(live, name).bone.quaternion.clone().normalize();
        const b = part(returning, name).bone.quaternion.clone().normalize();
        assert.ok(a.angleTo(b) < .00001, name + " changed orientation after a late join");
      }
    }
  });
}

for (const [kind, rig] of infectionRigs.entries()) {
  test("restarting without a room clock matches a fresh actor on rig " + kind, () => {
    const reused = makeInfected(rig, kind);
    const fresh = makeInfected(rig, kind);
    for (let tick = 0; tick < 60; tick++) reused.update(1/30, {speed:1.2});
    reused.reset();
    for (const actor of [reused, fresh]) actor.update(1/30, {speed:0, wounded:true, hydrate:true});
    for (const name of ["head", "torso"]) {
      const pose = actor => part(actor, name).bone.quaternion.clone().normalize();
      assert.ok(pose(reused).angleTo(pose(fresh)) < .00001);
    }
  });
}
