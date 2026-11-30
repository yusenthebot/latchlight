import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Vector3 } from "three";
import { infectedBreath, breathLevel } from "../src/infected-breath.js";
import { infectedState } from "../src/infected-state.js";
import { makeInfected } from "../src/infected.js";
import { infectionRigs } from "../tools/infected-rigs.mjs";

test("呼吸包络与原始单声道 PCM 每个采样窗的 RMS 一致", () => {
  const wav = readFileSync(new URL("../assets/audio/infected-breath.wav", import.meta.url));
  const data = wav.indexOf("data");
  const samples = wav.subarray(data + 8, data + 8 + wav.readUInt32LE(data + 4));
  const rate = wav.readUInt32LE(wav.indexOf("fmt ") + 12);
  const count = samples.length / 2;
  assert.equal(count / rate, 1.45);
  let peak = 0;
  const windows = [];
  for (let i = 0; i < count; i += .08 * rate) {
    const end = Math.min(count, i + .08 * rate);
    let energy = 0;
    for (let s = i; s < end; s++) energy += samples.readInt16LE(2 * s) ** 2;
    const rms = Math.sqrt(energy / (end - i));
    peak = Math.max(peak, rms);
    windows.push([(i + end) / (2 * rate), rms]);
  }
  for (const [time, rms] of windows)
    assert(Math.abs(breathLevel(time) - rms / peak) < .0001);
  assert.equal(breathLevel(1.45), 0);
});

test("进入半口气、暂停和回拨不重播；挥击、奔跑与死亡各自能打断同一段录音", () => {
  const state = { poseTime: 0, breathOrigin: 0, speed: 0, braceAge: null };
  for (const interruption of [{attacking:true}, {down:true}, {speed:2}, {calling:0}, {brace:{}, braceAge:.04}]) {
    const breath = infectedBreath(0);
    let takes = 0, cuts = 0;
    const play = (pitch, delay) => {
      takes++;
      assert.equal(pitch, .94);
      assert(Math.abs(delay - .05) < 1e-6);
      return () => cuts++;
    };
    const tick = (time, extra = {}, fn = play) => breath.sample({...state, poseTime:time, ...extra}, 0, fn);
    tick(.92);
    tick(1);
    assert.equal(takes, 1);
    assert(tick(1.7) > 0);
    assert.equal(tick(1.72, interruption), 0);
    assert.equal(cuts, 1);
    assert.equal(tick(1.78), 0);
    tick(1);
    tick(1.02);
    assert.equal(takes, 1);
    breath.reset();
    assert(tick(1.72, {hydrate:true}) > 0);
    tick(1.75);
    tick(1.76, {}, null);
    tick(1.77);
    assert.equal(takes, 1);
    tick(5.80);
    tick(5.85);
    assert.equal(takes, 2);
  }
});

test("两套生产骨架的脊柱、锁骨和颈骨随原声起伏，主机和重连画面在同一房间时刻同幅", () => {
  for (const [kind, source] of infectionRigs.entries()) {
    const id = 0, host = makeInfected(source, id), guest = makeInfected(source, id);
    const control = makeInfected(source, id);
    const names = kind ? ["Base_HumanSpine2","Base_HumanRArmCollarbone","Base_HumanNeck"]
      : ["Spine3","RightShoulder","Neck"];
    const pose = infectedState({id, spawnedAt:10, hp:3, speed:0});
    const time = 10 + 1.05 + .84 / .94;
    for (let t = 10; t < time; t += 1/60)
      host.update(1/60, {...pose, poseTime:t, clipTime:0});
    for (const avatar of [host,guest,control])
      avatar.update(0, {...pose, poseTime:time, clipTime:0, hydrate:avatar === guest,
        ...(avatar === control ? {breathOrigin:undefined} : {})});
    for (const name of names) {
      const joint = a => a.root.getObjectByName(name) ?? a.root.getObjectByName(name.replace('_',''));
      assert(joint(host),name);
      assert(joint(host).position.distanceTo(joint(guest).position) < 1e-6);
      assert(joint(host).position.distanceTo(joint(control).position) > 1e-6);
      const displacement = joint(guest).getWorldPosition(new Vector3()).distanceTo(joint(control).getWorldPosition(new Vector3()));
      assert(displacement > .012 && displacement < .06, name + " displacement " + displacement);
    }
    guest.update(0, {...pose, poseTime:time, down:true, fallAge:0});
    control.update(0, {...pose, poseTime:time, down:true, fallAge:0});
    for (const name of names) {
      const joint = a => a.root.getObjectByName(name) ?? a.root.getObjectByName(name.replace('_',''));
      assert(joint(guest).position.distanceTo(joint(control).position) < 1e-6);
    }
  }
});

test("服务器快照让新连接的客户端保留本口气的打断，下一次呼吸正常", async () => {
  const {Campaign} = await import("../tools/campaign.mjs");
  const {advanceInfectedPose} = await import("../tools/infected-contact.mjs");
  const room = new Campaign();
  room.add();
  room.add();
  const e = room.enemies[0];
  Object.assign(e, {spawnedAt:0, speed:0, attack:.48});
  advanceInfectedPose(e, .01, 1.25);
  e.attack = 0;
  advanceInfectedPose(e, .01, 1.70);
  const guest = room.snapshot().campaign.enemies.find(actor => actor.id === e.id);
  assert.equal(guest.breathCut, 0);
  const clock = infectedBreath(e.id);
  const state = infectedState(guest, 1.7);
  let plays = 0;
  function play() { plays++; return () => {}; }
  assert.equal(clock.sample({...state, poseTime:1.7, hydrate:true}, 0, play), 0);
  assert.equal(clock.sample({...state, poseTime:1.8}, 0, play), 0);
  clock.sample({...state, poseTime:5.8}, 0, play);
  clock.sample({...state, poseTime:5.85}, 0, play);
  assert.equal(plays,1);
  assert(clock.sample({...state, poseTime:6.60}, 0, play) > 0);
});

test("下唇蒙皮随下颌轴张开，两次吸气之间恢复且不会积累姿态", () => {
  const rig = makeInfected(infectionRigs[1], 0);
  const jaw = rig.root.getObjectByName("Base_HumanHeadJaw");
  const skin = [];
  rig.root.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const {skinIndex, skinWeight} = mesh.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i++)
      if ([0,1,2,3].some(k => mesh.skeleton.bones[skinIndex.getComponent(i,k)] === jaw && skinWeight.getComponent(i,k) > .8)) skin.push([mesh,i]);
  });
  assert(skin.length > 100);
  // Measure in skull space so chest and neck displacement cannot masquerade as jaw opening.
  function mouth() {
    const centre = new Vector3();
    for (const [mesh,index] of skin) {
      const vertex = mesh.getVertexPosition(index,new Vector3()).applyMatrix4(mesh.matrixWorld);
      centre.add(jaw.parent.worldToLocal(vertex));
    }
    return centre.multiplyScalar(1/skin.length);
  }
  const state = {speed:0, clipTime:0, breathOrigin:0};
  rig.update(0,{...state,poseTime:0});
  const closed = mouth(), rest = jaw.quaternion.clone();
  rig.update(0,{...state,poseTime:1.05+.84/.94});
  const open = mouth();
  assert(open.distanceTo(closed) > .0001);
  assert(jaw.quaternion.angleTo(rest) > .19);
  for(let i=0;i<10;i++) rig.update(0,{...state,poseTime:1.05+.84/.94});
  assert(mouth().distanceTo(open)<1e-7);
  rig.update(0,{...state,poseTime:3.6});
  assert(mouth().distanceTo(closed)<1e-6);
  assert(jaw.quaternion.angleTo(rest)<1e-6);
});
