import * as T from "three/webgpu";
import { adaptBodycamGain, createExposureMeter } from "./bodycam-exposure.js";
import { createBodycamScatter } from "./bodycam-scatter.js";
import { motionScale, updateBodycamOsd } from "./camera-preferences.js";
import { bodycamBackend, createFrameMetrics } from "./webgpu-bodycam.js";

const distortion = { centerScale: .859, barrel: .126, chromatic: .005 };

export function bodycamVerticalFov(aim, aspect) {
  const horizontal = (aim ? 91 : 114) * Math.PI / 180;
  const vertical = 2 * Math.atan(Math.tan(horizontal / 2) / Math.max(1, aspect));
  return T.MathUtils.clamp(vertical * 180 / Math.PI, aim ? 46 : 60, aim ? 64 : 83);
}

export function bodycamWarp({ x, y }, aspect, channel = 0) {
  const a = Math.max(1, aspect);
  const radius = 4 * (x * x + (y / a) ** 2) / (1 + a ** -2);
  const scale = distortion.centerScale + radius * (distortion.barrel + channel * distortion.chromatic);
  return { x: .5 + x * scale, y: .5 + y * scale };
}

export function createLens(renderer, scene, camera, rig, quarters = false) {
  if (!quarters) return createRoomLens(renderer, scene, camera, rig);
  const { dot, exp, floor, fract, mix, pass, renderOutput, screenCoordinate, screenUV, smoothstep,
    uniform, vec2, vec3, vec4 } = T.TSL;
  const passNode = pass(scene, camera, { samples: 0 });
  const color = passNode.getTextureNode("output");
  const front = pass(rig.scene, rig.camera).getTextureNode("output");
  const query = new URLSearchParams(location.search);
  const lamp = scene.getObjectByName("Bodycam shoulder LED");
  const scatterSteps = lamp ? (bodycamBackend(renderer) === "webgpu" && query.get("gpuScatter") === "1" ? 12 : 6) : 0;
  const scatter = lamp ? createBodycamScatter(camera, lamp, scatterSteps) : null;
  const seed = uniform(0), exposure = uniform(1), shotExposure = uniform(1);
  const gain = uniform(1), rowShift = uniform(new T.Vector2());
  const aspect = uniform(1.6);
  const center = screenUV.sub(.5);
  const radialPoint = center.mul(vec2(2, aspect.reciprocal().mul(2)));
  const radius = dot(radialPoint, radialPoint).div(aspect.reciprocal().pow(2).add(1));
  const uv = center.mul(radius.mul(distortion.barrel).add(distortion.centerScale))
    .add(.5).add(rowShift.mul(center.y));
  const fringe = center.mul(radius).mul(distortion.chromatic);
  const background = vec3(
    color.sample(uv.add(fringe)).r,
    color.sample(uv).g,
    color.sample(uv.sub(fringe)).b,
  );
  // The transparent foreground target contains premultiplied surface light and additive flame.
  const composite = (world, at) => {
    const hands = front.sample(at);
    return world.mul(hands.a.oneMinus()).add(hands.rgb);
  };
  const luma = vec3(.2126, .7152, .0722);
  const sensorGain = gain.mul(shotExposure);
  const hot = offset => {
    const at = uv.add(offset);
    return composite(color.sample(at).rgb, at).mul(sensorGain).sub(1.15).clamp(0, 4);
  };
  const spread = vec2(.0038, .0058);
  const flare = hot(spread).add(hot(spread.negate())).mul(vec3(.048, .039, .030));
  const air = scatter ? scatter.render(uv, passNode.getTextureNode("depth").sample(uv).r) : vec3(0);
  const linear = composite(background.add(air), uv).mul(sensorGain).add(flare);
  const peak = linear.r.max(linear.g).max(linear.b);
  const clipped = mix(mix(vec3(dot(linear, luma)), linear, .88), vec3(4.6), smoothstep(2.2, 5.8, peak)).min(4.6);
  const vignette = exp(radius.mul(-.45)).mul(smoothstep(.42, 1, radius).mul(-.26).add(1));
  const display = renderOutput(vec4(clipped.mul(vignette), 1), renderer.toneMapping, renderer.outputColorSpace);
  const pixel = floor(screenCoordinate.xy);
  const noise = fract(fract(dot(pixel, vec2(.06711056, .00583715)).add(seed.mul(.123))).mul(52.9829189)).sub(.5);
  const rowNoise = fract(pixel.y.mul(.75487767).add(seed.mul(.56984))).sub(.5);
  const signal = dot(display.rgb, luma);
  const shadows = smoothstep(.012, .10, signal).mul(smoothstep(.14, .58, signal).oneMinus());
  const grain = noise.add(rowNoise.mul(.15)).mul(shadows).mul(gain.mul(.019).add(.008));
  const pipeline = new T.RenderPipeline(renderer, vec4(display.rgb.add(grain).saturate(), 1));
  pipeline.outputColorTransform = false;
  const meter = createExposureMeter(renderer, passNode.renderTarget.texture);
  const metrics = createFrameMetrics(renderer, query.get("renderStats") === "1",
    () => ({ gain: gain.value, scatterSteps, worldScale: passNode.getResolutionScale(), ...meter.stats() }));
  const render = pipeline.render.bind(pipeline), dispose = pipeline.dispose.bind(pipeline);
  let last, yaw = camera.rotation.y, pitch = camera.rotation.x;
  pipeline.render = () => {
    const now = performance.now();
    const active = document.body.dataset.mode === "play";
    const dt = last === undefined ? 0 : Math.min(.08, (now - last) / 1000);
    const turn = camera.rotation.y - yaw;
    const motion = active && dt > 0 ? motionScale() : 0;
    const shear = angle => T.MathUtils.clamp(angle / Math.max(.008, dt) * .0024, -.014, .014) * motion;
    rowShift.value.set(shear(Math.atan2(Math.sin(turn), Math.cos(turn))), shear(pitch - camera.rotation.x) * .58);
    yaw = camera.rotation.y;
    pitch = camera.rotation.x;
    last = now;
    aspect.value = Math.max(1, camera.aspect);
    gain.value = active ? adaptBodycamGain(gain.value, meter.desired(now, exposure.value), dt) : exposure.value;
    scatter?.update();
    render();
    if (active && shotExposure.value > .97) meter.sample(now);
    if (active && document.body.dataset.bodycamOsd !== "0") updateBodycamOsd?.(now, shotExposure.value);
    metrics.frame(now, performance.now(), active);
  };
  pipeline.dispose = () => {
    metrics.dispose();
    meter.dispose();
    passNode.dispose();
    front.passNode.dispose();
    dispose();
  };
  return { seed, exposure, shotExposure, pipeline,
    compileWorld: () => passNode.compileAsync(renderer),
    compileForeground: () => front.passNode.compileAsync(renderer),
    setWorldScale(scale) { passNode.setResolutionScale(scale); } };
}

function createRoomLens(renderer, scene, camera, rig) {
  const { pass, screenUV, vec3, vec4, uniform, fract, sin, dot } = T.TSL;
  const passNode = pass(scene, camera),
    color = passNode.getTextureNode("output"),
    center = screenUV.sub(0.5),
    radius = dot(center, center);
  const uv = center.mul(radius.mul(.09).add(.956)).add(.5);
  const shift = center.mul(radius).mul(.0045);
  const worldRGB = vec3(
    color.sample(uv.add(shift)).r,
    color.sample(uv).g,
    color.sample(uv.sub(shift)).b,
  );
  const front = pass(rig.scene, rig.camera).getTextureNode("output");
  const hands = front.sample(uv);
  const exposure=uniform(1), shotExposure=uniform(1);
  const rgb = T.TSL.mix(worldRGB, hands.rgb, hands.a).mul(exposure);
  const seed = uniform(0);
  const noise = fract(
    sin(dot(screenUV, T.TSL.vec2(41.23, 93.17)).mul(210).add(seed)).mul(
      23751.13,
    ),
  ).sub(0.5);
  const vignette = T.TSL.float(1).sub(
    T.TSL.smoothstep(0.1, 0.51, radius).mul(0.48),
  );
  const muted = T.TSL.mix(
    vec3(dot(rgb, vec3(0.2126, 0.7152, 0.0722))),
    rgb,
    0.82,
  );
  const pipeline = new T.RenderPipeline(
    renderer,
    vec4(muted.mul(vignette).mul(noise.mul(.043).add(1)), 1),
  );
  return { seed, exposure, shotExposure, pipeline,
    setWorldScale(scale){ passNode.setResolutionScale(scale); } };
}
