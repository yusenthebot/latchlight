import test from "node:test";
import assert from "node:assert/strict";
import { Quaternion, Vector3 } from "three";
import { makeInfected } from "../src/infected.js";
import { shoulderPassWeight } from "../src/infected-gait.js";
import { infectedState, shoulderPassRelease } from "../src/infected-state.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

const point = bone => bone.getWorldPosition(new Vector3());
const rotation = bone => bone.getWorldQuaternion(new Quaternion()).normalize();
const phases = [.04,.18,.32,.48,.61,.77,.92];
const pose = {speed:1.2, clipTime:.32, poseTime:.36, hydrate:true, corner:null};

test("early separation fades from the amount of load already reached", () => {
  const cue = {at:10, side:-1, releaseAt:10.065};
  assert.equal(shoulderPassWeight(cue,9.9),0);
  const peak = shoulderPassWeight(cue,cue.releaseAt);
  assert(peak > 0 && peak < .25);
  assert(Math.abs(shoulderPassWeight(cue,cue.releaseAt + .00001)-peak) < 1e-6);
  assert(Math.abs(shoulderPassWeight(cue,cue.releaseAt + shoulderPassRelease/2)-peak/2) < 1e-9);
  assert.equal(shoulderPassWeight(cue,cue.releaseAt + shoulderPassRelease + .001),0);
  assert.equal(shoulderPassWeight({at:10,side:1},10.4),1);
});

function nearArm(actor,side) {
  return actor.volumes.filter(v => v.part === "arm" && v.side === (side === 1 ? "left" : "right"));
}
function matchRegions(a,b) {
  for (let i=0;i<a.volumes.length;i++) assert(a.volumes[i].pos.distanceTo(b.volumes[i].pos) < 1e-6);
}
for (const [index,asset] of infectionRigs.entries()) {
  test("near arm narrows the silhouette; the planted feet and pelvis retain the authored motion, rig "+index, () => {
    const actor=makeInfected(asset,index), raw=makeInfected(asset,index);
    const yaw=.81;
    for(const rig of [actor,raw]) {
      rig.root.rotation.y=yaw;
      rig.root.position.set(3,.5,-4);
    }
    const lateral = new Vector3(Math.cos(yaw),0,-Math.sin(yaw));
    for(const speed of [1.15,2.12]) for(const side of [-1,1]) {
      const clip=asset.clips.find(c=>c.name===(speed>1.55 ? "run" : "walk"));
      let meanElbow=0, meanWrist=0;
      for(const phase of phases) {
        const frame={...pose,speed,clipTime:clip.duration*phase};
        actor.update(0,{...frame,shoulderPass:{at:0,side}});
        raw.update(0,frame);
        const arm=nearArm(actor,side), ref=nearArm(raw,side);
        const delta=(a,b)=>point(b).sub(point(a)).dot(lateral)*side;
        meanElbow+=delta(arm[0].end,ref[0].end)/phases.length;
        meanWrist+=delta(arm[1].end,ref[1].end)/phases.length;
        assert(point(arm[0].end).sub(point(actor.volumes[1].bone)).dot(lateral)*side>.09,
          "the elbow cannot cross the trunk toward the opposite side");
        assert(rotation(actor.volumes[0].bone).angleTo(rotation(raw.volumes[0].bone))>.19);
        for(let i=0;i<actor.volumes.length;i++) {
          const v=actor.volumes[i];
          if(v.part==="leg" || /Hips$|Pelvis$/.test(v.bone.name)) {
            assert(point(v.bone).distanceTo(point(raw.volumes[i].bone))<1e-7);
            if(v.end) assert(point(v.end).distanceTo(point(raw.volumes[i].end))<1e-7);
          }
        }
      }
      assert(meanElbow>.06 && meanWrist>.055,"the near arm makes measurable room across the complete gait");
    }
  });

  test("a room-clock shoulder pass hydrates at full load or mid-release, rig "+index, () => {
    const host=makeInfected(asset,index), guest=makeInfected(asset,index);
    const cue={at:9,side:-1,releaseAt:9.45};
    const e={hp:3, speed:2, attack:0, shoulderPass:cue};
    for(const t of [9.08,9.28,9.54,9.63,9.70]) {
      const state={...pose,...infectedState(e,t),poseTime:t};
      host.update(0,state);
      guest.reset();guest.update(0,state);
      matchRegions(host,guest);
    }
    const clean=makeInfected(asset,index);
    clean.update(0,{...pose,speed:e.speed,poseTime:9.70});
    matchRegions(clean,host);
  });

  test("a normal stop releases the loaded shoulder over idle, rig "+index, () => {
    const actor=makeInfected(asset,index), raw=makeInfected(asset,index);
    const cue={at:0,side:1,releaseAt:.4};
    const wrist=(a)=>point(nearArm(a,1)[1].end);
    const tick=(t,speed)=>{
      const state={speed,poseTime:t,corner:null};
      actor.update(1/60,{...state,shoulderPass:cue});
      raw.update(1/60,state);
      return wrist(actor).distanceTo(wrist(raw));
    };
    let before;
    for(let n=0;n<24;n++) before=tick(n/60,1.2);
    const first=tick(.4,0);
    assert(first > before*.65 && first > .055);
    let middle;
    for(let n=25;n<=40;n++) {
      const gap=tick(n/60,0);
      if(n===31) middle=gap;
      if(n>=39) assert(gap<1e-6);
    }
    assert(middle>.025 && middle<first);
  });

  test("priority gestures retain their full pose and idle cannot start a brush, rig "+index, () => {
    const cases=[{speed:0},{sleeping:true},{calling:.32},{listener:"track",listenerAt:0},{dazzled:true},
      {mateAge:.26,mateTurn:.8},{entrySide:-1,entryAge:.25},{noiseSide:1,noiseAge:.26},
      {yardLurker:true,stirAge:.13},{balance:{at:.12,side:1,part:"torso"}},
      {attacking:true,attackLength:.64,attackRemaining:.32},{down:true,fallAge:.3},
      {brace:{at:.2,dx:1,dz:0,x:0,z:0},braceAge:.16},
      {corner:{at:.30,side:"left",x:.16,y:.1,z:0,bend:.7,rotation:[0,0,0,1]}}];
    const actor=makeInfected(asset,index), raw=makeInfected(asset,index);
    for(const action of cases) {
      for(const rig of [actor,raw]) rig.reset();
      actor.update(0,{...pose,...action,shoulderPass:{at:0,side:1}});
      raw.update(0,{...pose,...action});
      matchRegions(actor,raw);
    }
  });
}
