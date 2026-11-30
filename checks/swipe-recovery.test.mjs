import test from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { Campaign } from "../tools/campaign.mjs";
import { infectionRigs } from "../tools/infected-rigs.mjs";
import { makeInfected } from "../src/infected.js";
import { infectedState } from "../src/infected-state.js";

test("only an actual whiff is retained in snapshots for the rest of that attack", () => {
  const room = new Campaign(), survivor = room.add(), partner = room.add();
  const worker = room.enemies[0];
  room.enemies = [worker];
  Object.assign(worker,{x:0,z:0,yaw:0,attack:.38,stun:0,cool:1.65,victimId:survivor.id});
  Object.assign(survivor,{x:0,z:-.9});
  Object.assign(partner,{x:-.85,z:4});
  const events=[];
  const frames=[];
  function tick() {
    room.tick(1/30);
    const packet = room.snapshot();
    events.push(...packet.events.filter(e=>e.kind.startsWith("swipe-")));
    const e = packet.campaign.enemies[0];
    frames.push(e);
    assert.equal(infectedState(e,room.now).swipeMissed, !!e.swipeMissed);
    return e;
  }
  while (worker.attack>0) {
    const e=tick();
    assert.equal(!!e.swipeMissed, e.attack>0 && events.some(v=>v.kind==="swipe-miss"));
  }
  assert.equal(survivor.hp,100);
  assert(frames.filter(e=>e.swipeMissed).length>=6);
  Object.assign(survivor,{x:0,z:.86});
  for (let i=0;i<120&&!events.some(v=>v.kind==="swipe-hit");i++) assert.equal(tick().swipeMissed,undefined);
  assert.deepEqual(events.map(e=>e.kind),["swipe-miss","swipe-hit"]);
  assert(survivor.hp<100);
  assert.equal(infectedState({...worker,hp:0,swipeMissed:true},room.now).swipeMissed,false);
});

const position = bone => bone.getWorldPosition(new Vector3());

for (const [kind,asset] of infectionRigs.entries()) {
  test("rig "+kind+" carries the missed shoulder beyond contact and catches it with the free hand", () => {
    const hit = makeInfected(asset,kind), miss = makeInfected(asset,kind);
    const lead = kind===0?"left":"right", other = lead==="left"?"right":"left";
    const markers = actor => {
      const end = (part,side) => actor.volumes.findLast(v=>v.part===part && v.side===side).end;
      return [actor.volumes[0].bone,end("arm",lead),end("arm",other),end("leg",lead),end("leg",other)].map(position);
    };
    function difference(phase, extra={}) {
      const state={speed:0,attacking:true,attackLength:.64,clipTime:.64*phase,
        attackRemaining:.64*(1-phase),poseTime:phase*.64,hydrate:true,...extra};
      hit.update(0,state);
      miss.update(0,{...state,swipeMissed:true});
      const original=markers(hit);
      return markers(miss).map((p,i)=>p.sub(original[i]));
    }
    for (const phase of [.25,.55,.565,1]) assert(difference(phase).every(p=>p.length()<1e-7));
    const early = difference(.64), peak = difference(.74), late=difference(.90);
    assert(early[1].length()>early[2].length()*2);
    assert(peak[0].z>.05 && peak[0].y<-.025);
    assert(late[2].length()>.16 && late[2].length()>late[1].length()*4);
    assert.equal(Math.sign(late[2].x),kind===0?-1:1);
    for (let i=58;i<100;i++) assert(difference(i/100).slice(3).every(v=>v.length()<1e-7));
    assert(difference(.77,{attacking:false}).every(p=>p.length()<1e-7));
    assert(difference(.77,{down:true,attacking:false,fallAge:.1}).every(p=>p.length()<1e-7));
  });
}

for (const [kind,asset] of infectionRigs.entries()) {
  test("a new client reconstructs the late swing and its skinned free hand on rig "+kind, () => {
    const host=makeInfected(asset,kind), guest=makeInfected(asset,kind);
    const original=makeInfected(asset,kind);
    const free=kind===0?"right":"left";
    const wrist = a=>a.volumes.findLast(v=>v.part==="arm" && v.side===free).end;
    const hand = wrist(guest);
    let skin,vertex;
    guest.root.traverse(mesh=>{
      if (!mesh.isSkinnedMesh || skin) return;
      const index=mesh.skeleton.bones.indexOf(hand);
      if (index<0) return;
      const {skinIndex,skinWeight}=mesh.geometry.attributes;
      for(let i=0;i<skinIndex.count;i++) for(let j=0;j<4;j++) {
        if (skinIndex.getComponent(i,j)===index && skinWeight.getComponent(i,j)>.8) {
          skin=mesh; vertex=i; return;
        }
      }
    });
    assert.ok(skin);
    const marker = a=>{
      const mesh=a.root.getObjectByName(skin.name);
      return mesh.localToWorld(mesh.getVertexPosition(vertex,new Vector3()));
    };
    const state={id:kind,hp:5,speed:0,kind,spawnedAt:0};
    const dt=1/60;
    for(let i=0;i<=31;i++) {
      const t=i*dt;
      Object.assign(state,{attack:.64-t,swipeMissed:t>=.36});
      const pose=infectedState(state,t);
      host.update(dt,pose);
      if(i===31){
        guest.update(0,{...pose,hydrate:true,clipTime:host.clipTime});
        original.update(0,{...pose,hydrate:true,clipTime:host.clipTime,swipeMissed:false});
      }
    }
    assert(marker(guest).distanceTo(marker(original))>.13);
    assert(marker(guest).distanceTo(marker(host))<.0001);
  });
}
