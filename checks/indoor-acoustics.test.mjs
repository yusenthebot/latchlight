import assert from "node:assert/strict";
import test from "node:test";
import { indoorContactTakes, recordedFiles, recordedRoomFiles } from "../src/acoustics-foley.js";
import { existsSync } from "node:fs";
import { createIndoorReturns, indoorImpulse } from "../src/acoustics-impulse.js";
import { orientListener, spatialPath } from "../src/acoustics-playback.js";
import { FieldAudio } from "../src/audio.js";
import { houseAcousticZone, houseSoundRoute } from "../src/room-acoustics.js";
import { interactionCaption } from "../src/sound-captions.js";

const ear = { x: 1.5, y: 1.55, z: -1.01, floorY: 0 };
const room = { x: 1.5, y: 1.4, z: -2.7, floorY: 0 };

test("the real fire-door aperture transmits a continuous shut, ajar and open progression", () => {
  const shut = houseSoundRoute(ear, room, false);
  const ajar = houseSoundRoute(ear, room, .38);
  const open = houseSoundRoute(ear, room, true);
  assert.equal(shut.occludedBy, "door-closed");
  assert.equal(ajar.occludedBy, "door-ajar");
  assert.equal(open.occludedBy, null);
  assert(shut.cutoff >= 450 && shut.cutoff <= 700);
  assert(ajar.cutoff >= 2200 && ajar.cutoff <= 3600);
  assert(open.cutoff >= 12000);
  assert(shut.gain < ajar.gain * .5 && ajar.gain < open.gain * .65);
  assert.equal(shut.modes[0].hz, 154);
  assert(ajar.early.delay > .015 && ajar.early.gain > .15);
  assert.equal(open.arrival, room);
  assert(open.reverb > ajar.reverb);
  for (let i = 1; i <= 100; i++) {
    const a = houseSoundRoute(ear, room, (i - 1) / 100);
    const b = houseSoundRoute(ear, room, i / 100);
    assert(b.gain > a.gain && b.cutoff > a.cutoff);
    assert(b.gain - a.gain < .012 && b.cutoff / a.cutoff < 1.06);
  }
});

test("physics and surface contacts select shipped recordings with per-clip fallback", () => {
  assert(recordedFiles.every(name => existsSync(new URL("../assets/audio/" + name, import.meta.url))));
  assert.deepEqual(Object.keys(recordedRoomFiles), ["corridor", "stairwell"]);
  const contacts = [
    ["puddle-step", "wet"], ["metal-step", "metal"], ["debris-crunch", "debris"],
    ["door-latch", "metal"], ["door-creak", "metal"], ["door-shudder", "metal"],
    ["door-slam", "metal"], ["cart-roll", "metal"], ["cart-scrape", "metal"],
    ["cart-squeak", "metal"], ["clutter-bounce", "cardboard"], ["lamp-sway", "metal"],
    ["ballast-arc", "metal"], ["ceiling-thud", "concrete"], ["ceiling-drag", "metal"],
  ];
  for (const [type, surface] of contacts) {
    const event = { id: 2, type, surface, intensity: 1 };
    const [recorded] = indoorContactTakes(event, {});
    assert(recordedFiles.includes(recorded.name), type);
    const fallback = indoorContactTakes(event, {}, name => !name.startsWith("cc0-foley/"));
    assert(fallback.length && fallback.every(take => !take.name.startsWith("cc0-foley/")), type);
  }
});

test("an upper slab radiates above and its 76 Hz thump is distinct from the steel door", () => {
  const upper = { x: 1.5, y: 4.14, z: -2.7, floorY: 3.1 };
  const sole = { ...upper, y: 3.165 };
  const footstep = { id: 2, surface: "concrete", type: "footstep", intensity: 1, local: false };
  const door = houseSoundRoute(ear, room);
  for (const source of [upper, sole]) {
    const slab = houseSoundRoute(ear, source, true);
    const down = houseSoundRoute(source, ear, true);
    assert.equal(slab.vertical, "above");
    assert.equal(down.vertical, "below");
    assert.equal(slab.occludedBy, "slab");
    assert(slab.arrival.y > ear.y && slab.arrival.y < source.y);
    assert(slab.cutoff < door.cutoff && slab.modes[0].hz < door.modes[0].hz);
    const takes = indoorContactTakes(footstep, slab);
    assert(takes.some(take => take.cutoff > 235 && take.cutoff < 265));
    assert(takes.some(take => take.radiated && take.cutoff > 1400));
    assert.match(interactionCaption(footstep, { ...slab, volume: .15, duration: 1, pan: 0 }, "en"), /^Upstairs/);
  }
  assert(!indoorContactTakes(footstep, door).some(take => take.cutoff < 300));
  assert.match(interactionCaption(footstep, { ...door, volume: .15, duration: 1, pan: -.6 }), /^门后 · 左侧/);
  const landing = { x: 4.2, z: -.1, y: 4.5, floorY: 3.1 };
  const stairs = { x: 4.2, z: .5, y: 1.8, floorY: 1.29 };
  assert.notEqual(houseSoundRoute(stairs, landing, true).occludedBy, "slab");
});

function audioNode() {
  const param = () => ({ value: 0, setTargetAtTime(value) { this.value = value; } });
  return {
    gain: param(), frequency: param(), Q: param(), delayTime: param(),
    positionX: param(), positionY: param(), positionZ: param(),
    connections: [], connect(node) { this.connections.push(node); return node; },
    disconnect() { this.connections = []; },
  };
}

const ctx = {
  sampleRate: 44100, createPanner: audioNode, createBiquadFilter: audioNode,
  createDelay: audioNode, createGain: audioNode, createConvolver: audioNode,
  createBuffer(channels, length) {
    const pcm = Array.from({ length: channels }, () => new Float32Array(length));
    return { length, getChannelData: (channel) => pcm[channel] };
  },
};

test("the render path reaches a native HRTF node through two filters and tracks portal changes", () => {
  const source = audioNode(), dry = audioNode(), send = audioNode();
  const mix = route => ({ ...route, position: route.arrival });
  const path = spatialPath(ctx, source, mix(houseSoundRoute(ear, room, 0)), send);
  path.connect(dry);
  const lowPass = source.connections[0], steep = lowPass.connections[0], panner = steep.connections[0];
  assert.equal(panner.panningModel, "HRTF");
  assert.equal(panner.rolloffFactor, 0);
  assert.equal(lowPass.frequency.value, 570);
  assert(steep.frequency.value < 700 && panner.positionZ.value > room.z);
  assert.equal(panner.connections[0], dry);
  path.update(mix(houseSoundRoute(ear, room, 1)), .2);
  assert.equal(lowPass.frequency.value, 16000);
  assert.equal(panner.positionZ.value, room.z);
});

test("listener yaw, pitch and roll maintain an orthogonal forward and up basis", () => {
  const pose = {};
  const listener = {
    setPosition: (...xyz) => { pose.position = xyz; },
    setOrientation: (...orientation) => { pose.orientation = orientation; },
  };
  orientListener(listener, ear, Math.PI / 2, .32, -.17);
  const [x, y, z, u, v, w] = pose.orientation;
  assert.deepEqual(pose.position, [ear.x, ear.y, ear.z]);
  assert(x < -.9 && y > .3 && Math.abs(z) < 1e-12);
  assert(Math.abs(x * u + y * v + z * w) < 1e-12);
});

test("three distinct native-rate responses retain tails when listener sends crossfade", () => {
  const zones = ["corridor", "stairwell", "side-room"];
  const [hall, stair, side] = zones.map(zone => indoorImpulse(ctx, zone));
  assert(stair.length > hall.length && hall.length > side.length);
  assert.notDeepEqual(hall.getChannelData(0), hall.getChannelData(1));
  assert.deepEqual(hall.getChannelData(0), indoorImpulse(ctx, "corridor").getChannelData(0));
  assert.equal(houseAcousticZone(ear), "corridor");
  assert.equal(houseAcousticZone(room), "side-room");
  assert.equal(houseAcousticZone({ x: 4.1, z: 1, floorY: 1 }), "stairwell");
  const audio = new FieldAudio();
  audio.useIndoorAcoustics();
  audio.ctx = ctx;
  audio.indoorRooms = createIndoorReturns(ctx, audioNode(), audioNode());
  audio.listener(ear.x, ear.z, 0, ear.y, ear);
  assert(audio.indoorRooms.corridor.control.gain.value > 0);
  audio.nextVoiceUpdate = 0;
  audio.listener(room.x, room.z, 0, room.y, room);
  assert.equal(audio.indoorRooms.corridor.control.gain.value, 0);
  assert(audio.indoorRooms["side-room"].control.gain.value > 0);
});

test("listen mode briefly quiets the bodycam, raises presence and requires a new press", () => {
  const audio = new FieldAudio();
  const takes = [];
  audio.ctx = { currentTime: 0 };
  audio.air = audioNode();
  audio.bodycamClose = audioNode();
  audio.listenPresence = audioNode();
  audio.sample = (...args) => takes.push(args);
  audio.strain = .7;
  audio.setListenMode(true);
  audio.updateIndoorBreath(.5, false);
  assert(audio.listening && audio.bodycamClose.gain.value < .05);
  assert(audio.listenPresence.gain.value > 2);
  assert.equal(takes.length, 0);
  audio.updateIndoorBreath(4, false);
  audio.setListenMode(true);
  assert(!audio.listening);
  assert.equal(audio.bodycamClose.gain.value, 1);
  assert.equal(takes.length, 1);
  audio.setListenMode(false);
  audio.setListenMode(true);
  audio.updateIndoorBreath(.03, true);
  assert(!audio.listening);
});
