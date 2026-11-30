import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {readPCM} from "../src/pcm-audio.js";
import {HouseAudio, houseRoomMix} from "../src/solo-field.js";
import {RISE, STAIRS} from "../src/solo-layout.js";
import {houseShotSpace} from "../src/house-shot-space.js";

test("return follows the two open landings and stays behind the stair spine", () => {
  const floor = houseRoomMix(0, 0, 0, 0);
  const bedroom = houseRoomMix(0, RISE, 0, 0);
  const shaft = houseRoomMix(4.3, RISE / 2, 0, 0);
  const behindWall = houseRoomMix(STAIRS.minX - .32, 0, 0, 0);
  const landing = houseRoomMix(4.3, RISE, STAIRS.far - .7, 0);
  assert.equal(floor.plaster, 1);
  assert.equal(bedroom.timber, 1);
  assert.equal(shaft.stair, 1);
  assert.equal(behindWall.stair, 0);
  assert.ok(landing.timber > .3 && landing.stair > .4);
  assert.equal(landing.stair + landing.timber, 1);
  const besideOuterWall = houseRoomMix(4.98, 0, 0, 0);
  assert.ok(besideOuterWall.pan > .12);
  assert.ok(Math.abs(besideOuterWall.pan + houseRoomMix(4.98, 0, 0, Math.PI).pan) < 1e-8);
});

function makeBuffer(channels, length, sampleRate) {
  const data = Array.from({length:channels}, () => new Float32Array(length));
  return {sampleRate, length, getChannelData:c => data[c]};
}

function fakeNode() {
  return {gain:{}, frequency:{}, Q:{}, delayTime:{}, connect:node => node, disconnect() {}};
}

test("the three stereo returns keep the direct pulse clear on different sound devices", () => {
  for (const sampleRate of [44100, 48000, 96000]) {
    const ctx = {sampleRate, createBuffer:makeBuffer, createGain:fakeNode,
      createStereoPanner:fakeNode, createConvolver:fakeNode,
      createBiquadFilter:fakeNode, createWaveShaper:fakeNode, createDelay:fakeNode};
    const audio = new HouseAudio();
    audio.roomSend = fakeNode();
    audio.reportEQ = {...fakeNode(), frequency:{}};
    audio.bus = fakeNode();
    for (const room of ["plaster","timber","stair"]) {
      const name = "house-room-" + room;
      const bytes = readFileSync(new URL("../assets/audio/" + name + ".wav", import.meta.url));
      audio.samples.set(name, readPCM(ctx, Uint8Array.from(bytes).buffer));
    }
    const rooms = audio.createRooms(ctx);
    const tail = {};
    for (const [name, {convolver}] of Object.entries(rooms)) {
      const r = convolver.buffer, l = r.getChannelData(0), right = r.getChannelData(1);
      assert.equal(r.sampleRate, sampleRate);
      assert.equal(convolver.normalize, false);
      assert.ok(l.subarray(0, Math.floor(sampleRate * .005)).every(v => v === 0));
      assert.ok(l.every(Number.isFinite) && right.every(Number.isFinite));
      assert.ok(l.some((v,i) => Math.abs(v - right[i]) > .006));
      const energy = (samples) => samples.reduce((sum, v) => sum + v*v, 0);
      tail[name] = energy(l.subarray(Math.round(sampleRate * .22))) / energy(l);
    }
    assert.ok(tail.timber < tail.plaster && tail.plaster < tail.stair, JSON.stringify(tail));
  }
});

test("a local report starts one dry attack, contact arrives from the target, and a soft run keeps its gait", () => {
  const audio = new HouseAudio(), events = [];
  audio.sample = (...args) => events.push(args);
  for (let i = 1; i <= 4; i++) audio.samples.set("house-rifle-" + i, {});
  audio.listener(0, 0, 0, 1.5);
  audio.report(1);
  audio.report(1);
  assert.deepEqual(events.map(e => e[6]), ["shot", "shot"]);
  assert.notEqual(events[0][0], events[1][0]);
  events.length = 0;
  audio.houseImpact({x:-3, y:1.5, z:0}, "torso", false);
  assert.equal(events[0][0], "house-tissue");
  assert.equal(events[0][3], 3/343);
  assert.ok(events.every(e => e[4] < 0 && e[3] >= events[0][3]));
  events.length = 0;
  audio.houseImpact({x:1, y:1.5, z:0}, "head", false, true);
  assert.equal(events.length, 0);
  audio.step(1.22, "concrete");
  assert.equal(events.length, 3);
  assert.ok(events.every(e => e[6] === "foot" && e[1] < .60));
});

test("each rifle cycle uses four distinct close takes and a new cycle never repeats its first attack", () => {
  const audio = new HouseAudio();
  for (let i=1; i<=4; i++) audio.samples.set("house-rifle-"+i,{});
  const sequence = Array.from({length:40}, () => audio.reportSample(1));
  for (let i=0; i<sequence.length; i+=4) assert.equal(new Set(sequence.slice(i,i+4)).size,4);
  for (let i=1; i<sequence.length; i++) assert.notEqual(sequence[i],sequence[i-1]);
});

test("opening the fire door takes its hard early reflection out of the doorway", () => {
  const ear={x:1.52,y:1.54,z:-1.15};
  const closed=houseShotSpace(ear,0,0,false);
  const open=houseShotSpace(ear,0,0,true);
  assert.equal(closed.paths.length,6);
  const early=closed.paths.find(p=>p.surface==="door");
  assert.ok(early && early.distance<.45 && early.delay<.005);
  assert.ok(open.paths.every(p=>p.surface!=="door"));
  assert.ok(open.paths[3].distance>4 && open.paths[3].delay>.025);
  assert.ok(closed.shut>.8 && closed.open===0 && open.open===closed.shut);
  assert.ok(closed.tightness>open.tightness);
  const hidden=houseShotSpace({x:1.52,y:RISE+1.52,z:-1.1},RISE,0,true);
  assert.equal(hidden.open,0);
});

test("a nearby wall arrives early on the correct side, and the shaft opens overhead", () => {
  const ear={x:5.00,y:1.60,z:1.1};
  const right=houseShotSpace(ear,.92,0,true).paths[0];
  const left=houseShotSpace(ear,.92,Math.PI,true).paths[0];
  assert.ok(right.pan>.62 && left.pan<-.62);
  assert.ok(right.delay<.004 && right.gain>.42);
  const lobby=houseShotSpace({x:-1,y:1.60,z:1.1},0,0,true);
  const shaft=houseShotSpace(ear,.92,0,true);
  assert.ok(shaft.paths[5].delay>lobby.paths[5].delay+.012);
});
