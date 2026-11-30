import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FieldAudio, strideLength } from "../src/audio.js";

// Local maxima of 10 ms RMS windows identify distinct attacks in the stereo PCM sources.
function attacks(name) {
  const b = readFileSync(new URL("../assets/audio/" + name, import.meta.url));
  let pcm, channels, rate;
  for (let at = 12; at + 8 <= b.length; ) {
    const tag = b.toString("ascii", at, at + 4),
      size = b.readUInt32LE(at + 4),
      start = at + 8;
    if (tag === "fmt ") {
      assert.equal(b.readUInt16LE(start), 1);
      assert.equal(b.readUInt16LE(start + 14), 16);
      channels = b.readUInt16LE(start + 2);
      rate = b.readUInt32LE(start + 4);
    }
    if (tag === "data") pcm = b.subarray(start, start + size);
    at = start + size + (size % 2);
  }
  const window = Math.round(rate * 0.01) * channels * 2,
    levels = [];
  for (let start = 0; start + window <= pcm.length; start += window) {
    let power = 0;
    for (let i = start; i < start + window; i += 2)
      power += pcm.readInt16LE(i) ** 2;
    levels.push(Math.sqrt(power / (window / 2)));
  }
  const threshold = 0.25 * Math.max(...levels);
  return levels.filter(
    (v, i) =>
      v > threshold &&
      v === Math.max(...levels.slice(Math.max(0, i - 4), i + 5)),
  ).length;
}
test("one distinct attack and one playback start for each accepted local or remote rifle shot", () => {
  const audio = new FieldAudio(),
    calls = [];
  audio.sample = (...args) => calls.push(args);
  for (let i = 0; i < 8; i++) {
    if (i % 3) audio.report(1);
    else audio.enemy({ x: 0.4, z: -6 }, 1);
  }
  assert.equal(calls.length, 8);
  const takes = new Set(
    calls.map(([name, , , delay]) => {
      assert.equal(delay || 0, 0);
      return name;
    }),
  );
  assert.equal(takes.size, 2);
  for (const name of takes) assert.equal(attacks(name), 1, name);
});
test("running alternates recorded left and right footfalls at a distance-based cadence", () => {
  const audio = new FieldAudio(),
    calls = [];
  audio.sample = (name) => calls.push(name);
  for (let i = 0; i < 6; i++) audio.step(1.22);
  const steps = calls.filter((n) => n.startsWith("Stone")).map((n) => n[5]);
  assert.deepEqual(steps, ["L", "R", "L", "R", "L", "R"]);
  assert.ok(strideLength(3.55, false) > strideLength(2.28, false));
  assert.ok(strideLength(1.02, true) < strideLength(2.28, false));
});

test("caller inhale attenuates behind masonry and an interrupted voice is stopped", () => {
  const audio = new FieldAudio(),
    played = [];
  let stopped = 0;
  audio.sample = (...args) => {
    played.push(args);
    return () => {
      stopped++;
    };
  };
  const source = { x: 22.7, z: -16.8 };
  audio.listener(18.4, -20.1, 0);
  assert.equal(audio.caller(source, "inhale"), true);
  audio.listener(27, -13.5, 0);
  assert.equal(audio.caller(source, "inhale"), true);
  assert.ok(played[1][1] < played[0][1] && played[1][5] < played[0][5]);
  audio.caller(source, "break");
  assert.equal(stopped, 2);
  const count = played.length;
  audio.listener(-10, 4, 0);
  assert.equal(audio.caller(source, "cry"), false);
  assert.equal(played.length, count);
});

test("one spatial pressure hiss per spray, cut short by the bypass or by leaving audible range", () => {
  const audio = new FieldAudio(), sounds = [];
  const jet = {x:26.75, z:12.72};
  audio.ctx = {};
  audio.samples.set("pump-vent", {});
  audio.playing = true;
  audio.listener(26, 12.1, 0);
  let cuts = 0;
  audio.sample = (name, volume, rate, delay, pan, cutoff, channel, follow) => {
    sounds.push({name, volume, pan, follow});
    return () => { cuts++; };
  };
  audio.pumpPressure(jet, true);
  audio.pumpPressure(jet, true);
  assert.equal(sounds.length, 1);
  assert.equal(sounds[0].name, "pump-vent");
  audio.listener(22, 8, 0);
  assert.ok(sounds[0].follow().volume < sounds[0].volume);
  audio.pumpPressure(jet, false);
  assert.equal(cuts, 1);
  audio.pumpPressure(jet, true);
  audio.listener(0, -9, 0);
  audio.pumpPressure(jet, true);
  assert.equal(cuts, 2);
  assert.equal(sounds.length, 2);
});

test("responding voice and plate strike follow the gate as the listener rounds a partition", () => {
  const audio = new FieldAudio();
  const takes = [];
  audio.sample = (...args) => takes.push(args);
  const gate = { x: 21.35, z: -8, cue: "answer" };
  audio.listener(25, -14, 0);
  audio.gateResponse(gate);
  assert.equal(takes.length, 1);
  const [name, gain, pitch, delay, pan, cutoff, , follow] = takes[0];
  assert.equal(name, "infected-hurt.wav");
  assert(pitch < 1 && delay === 0 && pan < -0.3);
  audio.listener(25, -14, Math.PI);
  assert(follow().pan > 0.3);
  audio.listener(30, -10, 0);
  const behindPartition = follow();
  assert(behindPartition.volume < gain && behindPartition.cutoff < cutoff);
  audio.listener(1, 1, 0);
  assert.equal(follow().volume, 0);

  audio.listener(gate.x, gate.z, 0);
  audio.gateResponse({ ...gate, cue: "strike" });
  assert.deepEqual(takes.slice(1).map(t => t[0]), ["impact_metal_medium_002.ogg", "impact_metal_light_000.ogg"]);
  assert(takes[1][3] === 0 && takes[2][3] > 0 && takes[2][3] < 0.08);
  audio.report(1);
  assert(takes[1][1] + takes[2][1] < takes[3][1]);
});

test("the witness's short voice and its directional caption share the audible take", () => {
  const audio = new FieldAudio(), takes = [], captions = [];
  const point = { x: 19.8, z: 1.2 };
  const name = "infected-startle.wav";
  audio.samples.set(name, { duration: 0.94 });
  audio.sample = (...args) => { takes.push(args); };
  audio.listener(21.6, 1.2, 0);
  audio.startle(point, (duration, delay) => captions.push([duration, delay]));
  assert.equal(takes.length, 1);
  assert.equal(takes[0][0], name);
  assert.ok(takes[0][1] > 0);
  assert.deepEqual(captions, [[0.94 / takes[0][2], 0]]);
  audio.listener(33.2, -14.8, 0);
  assert.equal(takes[0][7]().volume, 0);
});

test("感染者连中两发只呼痛一次，另一名感染者可以同时出声", () => {
  const audio = new FieldAudio();
  audio.ctx = { currentTime: 10 };
  for (const name of ["breath", "hurt", "hurt-alt", "call"]) {
    audio.samples.set("infected-" + name + ".wav", { duration: .75 });
  }
  const takes = [];
  audio.voiceTake = (kind, point, name, gain, pitch, {onEnded}) => {
    const take = { point, name, pitch, cut: false, onEnded };
    takes.push(take);
    return () => { take.cut = true; };
  };
  const first = { x: 2, z: 1 }, second = { x: 2.1, z: 1 };
  const cutBreath = audio.infected(first, "breath", 1);
  audio.infectedHurt(first, 1);
  cutBreath();
  audio.ctx.currentTime += .12;
  audio.infectedHurt(first, 1);
  audio.infected(first, "breath", 1);
  audio.infectedHurt(second, 2);
  assert.equal(takes.length, 3);
  assert.ok(takes[0].cut && !takes[1].cut);
  assert.equal(takes[1].name, "infected-hurt-alt.wav");
  assert.equal(takes[2].name, "infected-hurt.wav");
  assert.notEqual(takes[1].pitch, takes[2].pitch);
  takes[0].onEnded();
  assert.ok(audio.infectedVoices.has(first));
  takes[1].onEnded();
  assert.equal(audio.infectedVoices.has(first), false);
  audio.ctx.currentTime += 1;
  audio.infectedHurt(first, 1);
  assert.equal(takes.length, 4);
  assert.equal(takes[3].pitch, takes[1].pitch);
  audio.clearVoices();
  audio.infectedHurt(first, 1);
  assert.equal(takes.length, 5);
});
