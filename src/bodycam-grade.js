import { TSL } from "three/webgpu";

export const bodycamGrade = Object.freeze({
  toe: .0022,
  highlightKnee: .80,
  highlightCompression: .61,
  midtoneSaturation: .79,
  peakSaturation: .97,
  bloomThreshold: 1.05,
  bloomKnee: .62,
  bloomStrength: .12,
  bloomRadius: .03,
});

export const cameraLuma = TSL.vec3(.2126, .7152, .0722);

// Scene-linear camera response. Saturated indicators and warm practicals
// retain hue as they approach clipping. The slate bias lives in mids only.
export const gradeBodycam = TSL.Fn(([linear]) => {
  const { dot, mix, smoothstep, vec3 } = TSL;
  const peak = linear.r.max(linear.g).max(linear.b).toVar();
  const luma = dot(linear, cameraLuma).toVar();
  const chroma = peak.sub(linear.r.min(linear.g).min(linear.b)).div(peak.max(.08));
  const colorContrast = smoothstep(.26, .79, chroma).mul(smoothstep(.045, .52, peak));
  const saturation = mix(bodycamGrade.midtoneSaturation, bodycamGrade.peakSaturation, colorContrast);
  const mids = smoothstep(.025, .25, luma).mul(smoothstep(.48, 1.55, luma).oneMinus());
  const balance = vec3(1).add(vec3(-.105, .032, .049).mul(mids));
  const toe = mix(.76, 1.025, smoothstep(.015, .23, luma));
  const graded = mix(vec3(luma), linear.max(0), saturation).mul(balance).mul(toe);
  const headroom = peak.sub(bodycamGrade.highlightKnee).max(0);
  const compression = headroom.div(headroom.mul(bodycamGrade.highlightCompression).add(1));
  const shoulder = peak.min(bodycamGrade.highlightKnee).add(compression).div(peak.max(.0001));
  return graded.mul(shoulder).add(vec3(bodycamGrade.toe));
});

// Extract energy above the sensor knee. The peak channel also participates
// so a hot red LED can scatter without opening the gate for red paint.
export const extractHalation = TSL.Fn(({ input, threshold, smoothWidth }) => {
  const rgb = input.rgb.max(0).toVar();
  const brightness = TSL.dot(rgb, cameraLuma).max(rgb.r.max(rgb.g).max(rgb.b).mul(.59));
  const excess = rgb.mul(brightness.smoothstep(threshold, threshold.add(smoothWidth)));
  return TSL.vec4(excess.min(3.2), 1);
});

export const lensGlass = TSL.Fn(([bloom, point, radius]) => {
  const { dot, exp, smoothstep, vec2, vec3 } = TSL;
  const smear = dot(point, vec2(.34, .94)).add(.05).toVar();
  const streak = exp(smear.mul(smear).mul(-91)).mul(.11);
  const ripple = dot(point, vec2(129, 45)).sin().mul(dot(point, vec2(-48, 89)).sin()).mul(.031);
  const grazing = smoothstep(.21, .94, radius).mul(.14);
  return bloom.mul(vec3(1.05, .97, .92)).mul(streak.add(ripple).add(grazing).add(.91));
});

export const addBodycamNoise = TSL.Fn(([rgb, pixel, seed, iso]) => {
  const { dot, fract, mix, smoothstep, vec2, vec3 } = TSL;
  const hash = (at, phase) => fract(fract(dot(at, vec2(.06711056, .00583715)).add(seed.mul(phase))).mul(52.9829189)).sub(.5);
  const luma = dot(rgb, cameraLuma);
  const visible = smoothstep(.019, .092, luma).mul(smoothstep(.12, .53, luma).oneMinus());
  const highIso = iso.sub(100).div(6300).saturate().sqrt();
  const row = fract(pixel.y.mul(.75487767).add(seed.mul(.56984))).sub(.5);
  const mono = hash(pixel, .123).add(row.mul(.11)).mul(mix(.005, .044, highIso)).mul(visible);
  const cluster = pixel.mul(.5).floor();
  const warm = hash(cluster.add(vec2(17, 3)), .217);
  const cool = hash(cluster.add(vec2(5, 21)), .347);
  const chroma = vec3(1, -.297, 0).mul(warm).add(vec3(0, -.101, 1).mul(cool));
  // Preserve a one-code camera black pedestal when read noise drives a dark channel below zero.
  return rgb.add(mono).add(chroma.mul(mix(.0015, .033, highIso)).mul(visible)).clamp(1 / 255, 1);
});
