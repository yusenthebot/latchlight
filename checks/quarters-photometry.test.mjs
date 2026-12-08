import assert from "node:assert/strict";
import test from "node:test";
import { sensorIsoForGain } from "../src/bodycam-exposure.js";
import { bodycamGrade } from "../src/bodycam-grade.js";
import { reflectorLevel } from "../src/flashlight-cookie.js";
import { shoulderBeamLevel, shoulderOptics } from "../src/shoulder-beam.js";
import { bodycamContactMode } from "../src/webgpu-bodycam.js";

test("the shoulder LED has a tight hot spot, a corona ring and a soft zero-energy rim", () => {
  const opening = Math.tan(shoulderOptics.cutoff);
  const beam = radius => shoulderBeamLevel(1 / Math.hypot(1, radius * opening));
  assert.equal(beam(0), 1);
  assert(beam(.18) > .75);
  assert(beam(.45) > .18 && beam(.53) > beam(.45) * 1.08);
  assert(beam(.80) < .07 && beam(.95) < .004);
  assert.equal(beam(1.01), 0);
  assert.equal(reflectorLevel(1), 0);
  const slopes = [.01, .005].map(delta => reflectorLevel(1 - delta) / delta);
  assert(slopes[1] < slopes[0]);
});

test("the bodycam sensor rises from base ISO to ISO 6400 as exposure gain increases", () => {
  assert.equal(sensorIsoForGain(.43), 100);
  assert.equal(sensorIsoForGain(1.85), 6400);
  assert.equal(sensorIsoForGain(.30), 100);
  assert.equal(sensorIsoForGain(2.1), 6400);
  const iso = [.6, .9, 1.2, 1.5, 1.8].map(sensorIsoForGain);
  assert(iso.every((level, i) => i === 0 || level > iso[i - 1]));
});

test("bodycam grade attenuates mids and reserves multi-mip glare for superwhite energy", () => {
  assert(bodycamGrade.toe > 0 && bodycamGrade.toe < .01);
  assert(bodycamGrade.midtoneSaturation < bodycamGrade.peakSaturation);
  assert(bodycamGrade.bloomThreshold >= 1);
  assert(bodycamGrade.bloomStrength > 0 && bodycamGrade.bloomStrength < .2);
});

test("compatibility mode retains native shadows and omits the depth-gather pass", () => {
  assert.equal(bodycamContactMode("webgpu"), "gtao");
  assert.equal(bodycamContactMode("webgl2"), "shadow-maps");
});
