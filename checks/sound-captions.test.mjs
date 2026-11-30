import test from "node:test";
import assert from "node:assert/strict";
import { bindSoundCaptions, soundCaption } from "../src/sound-captions.js";

test("captions follow audible stereo cues without inventing a forward direction", () => {
  const event = { kind: "sleeper", cue: "wake" };
  for (const [pan, side] of [[-.8, "左侧 · "], [.8, "右侧 · "], [0, ""]])
    assert.equal(soundCaption(event, { volume: .2, pan }), side + "一声突然的嘶吼");
  assert.equal(soundCaption(event, { volume: 0, pan: -.8 }), "");
  assert.equal(soundCaption({ kind: "shot" }, { volume: 1, pan: 1 }), "");
});

test("crew locator and creature lines expire independently and discard duplicate events", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const checkbox = new EventTarget();
  checkbox.checked = false;
  const creature = { textContent: "" }, locator = { textContent: "" };
  const captions = bindSoundCaptions({ querySelector: () => checkbox }, creature, locator);
  const inhale = { eid: 1, kind: "caller", cue: "inhale" };
  const audible = { volume: 1, pan: 0 };
  let mix = audible;
  const hear = () => mix;
  captions.follow(inhale, hear, 1, 0, 0);
  assert.equal(creature.textContent, "");
  checkbox.checked = true;
  checkbox.dispatchEvent(new Event("change"));
  mix = { volume: 0, pan: 0 };
  captions.follow(inhale, hear, 1, 0, 0);
  assert.equal(creature.textContent, "");
  mix = { volume: .4, pan: -.6 };
  captions.tick(300);
  assert.match(creature.textContent, /左侧.*吸气/);
  mix.pan = .8;
  captions.tick(700);
  assert.match(creature.textContent, /右侧.*吸气/);
  captions.follow(inhale, hear, 5, 0, 700);
  captions.showLocator({ eid: 2, kind: "radio", type: "rescue" }, audible);
  captions.tick(1100);
  assert(!creature.textContent.includes("右侧"));
  captions.tick(1800);
  assert.equal(creature.textContent, "");
  assert.match(locator.textContent, /救援/);
  t.mock.timers.tick(2100);
  assert.equal(locator.textContent, "");
  captions.clear();
  captions.follow(inhale, hear, 1, 0, 0);
  assert.match(creature.textContent, /吸气/);
  checkbox.checked = false;
  checkbox.dispatchEvent(new Event("change"));
  assert.equal(creature.textContent, "");
});

test("a muted sleeper take crosses the receiving-bay hearing boundary and follows a turn", async () => {
  const { FieldAudio } = await import("../src/audio.js");
  const audio = new FieldAudio();
  audio.enabled = false;
  audio.samples.set("infected-breath.wav", { duration: 1 });
  const toggle = new EventTarget();
  const line = { textContent: "" };
  const captions = bindSoundCaptions({ querySelector: () => toggle }, line, { textContent: "" });
  toggle.checked = true;
  const event = { eid: 10, kind: "sleeper", cue: "breath", x: 12, z: -14 };
  audio.listener(5.7, -9, 0);
  audio.sleeper(event, event.cue, event, (seconds, delay) => {
    captions.follow(event, () => audio.voicePlacement(event, "sleeper"), seconds, delay, 0);
  });
  assert.equal(line.textContent, "");
  audio.listener(6.5, -9, 0);
  captions.tick(300);
  assert.match(line.textContent, /右侧.*喘息/);
  audio.listener(6.5, -9, Math.PI);
  captions.tick(580);
  assert.match(line.textContent, /左侧.*喘息/);
  audio.listener(5.7, -9, Math.PI);
  captions.tick(930);
  assert.equal(line.textContent, "");
  captions.tick(1900);
  assert.equal(line.textContent, "");
});
