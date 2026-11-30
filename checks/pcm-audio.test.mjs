import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { readPCM } from "../src/pcm-audio.js";

const samples = new URL("../assets/audio/", import.meta.url);
const factory = {
  createBuffer(channels, frames, rate) {
    const data = Array.from({length:channels}, () => new Float32Array(frames));
    return {data, rate, getChannelData: n => data[n]};
  }
};
test("every shipped cue has non-silent native-rate PCM for each channel", () => {
  for (const name of readdirSync(samples).filter(n => /\.(wav|ogg)$/.test(n))) {
    const wav = name.endsWith(".ogg") ? "pcm/" + name.replace(/\.ogg$/, ".wav") : name;
    const bytes = Uint8Array.from(readFileSync(new URL(wav, samples))).buffer;
    const {data, rate} = readPCM(factory, bytes);
    assert.ok(rate >= 22050 && rate <= 96000, name);
    for (const channel of data) assert.ok(channel.some(n => Math.abs(n) > 0.001), name);
    assert.throws(() => readPCM(factory, bytes.slice(0, -3)), /不完整/);
  }
});
test("PCM preserves stereo separation, sign and scale", () => {
  const wav = Buffer.from("524946462c00000057415645666d7420100000000100020080bb000000ee020004001000646174610800000000800040ff7f00c0","hex");
  const {data,rate} = readPCM(factory, Uint8Array.from(wav).buffer);
  assert.deepEqual([...data[0]], [-1,32767/32768]);
  assert.deepEqual([...data[1]], [0.5,-0.5]);
  assert.equal(rate,48000);
});
