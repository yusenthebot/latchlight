import * as T from "three/webgpu";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { addBodycamNoise, bodycamGrade, cameraLuma, extractHalation, gradeBodycam, lensGlass } from "./bodycam-grade.js";
import { createExposureMeter, sensorIsoForGain } from "./bodycam-exposure.js";
import { createBodycamScatter } from "./bodycam-scatter.js";
import { createBodycamOptics, createBreakerIris, filterBodycam } from "./postfx-bodycam.js";
import { motionScale, updateBodycamOsd } from "./camera-preferences.js";
import { bodycamBackend, bodycamContactMode, createFrameMetrics } from "./webgpu-bodycam.js";
import { applyMacroBreakup } from "./level-gi.js";
import { prepareQuartersYard } from "./quarters-yard-light.js";
import { createWetFloorReflections } from "./wet-floor-reflections.js";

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

export function createLens(renderer, scene, camera, rig, quarters = false, options = {}) {
  if (!quarters) return createRoomLens(renderer, scene, camera, rig);
  const { dot, exp, floor, pass, renderOutput, screenCoordinate, screenUV, smoothstep,
    uniform, vec2, vec3, vec4 } = T.TSL;
  const passNode = pass(scene, camera, { samples: 0 });
  const color = passNode.getTextureNode("output");
  const front = pass(rig.scene, rig.camera).getTextureNode("output");
  const depth = passNode.getTextureNode("depth");
  const backend = bodycamBackend(renderer);
  const query = new URLSearchParams(location.search);
  const exterior = options.rainExterior ?? prepareQuartersYard(scene, options.windowApertures);
  const macro = new Map();
  const macroMeshes = new Map();
  if (!options.architecture) {
    for (const mesh of scene.children) {
      const { material, userData } = mesh;
      if (!mesh.isMesh || mesh.name || !mesh.castShadow || !material?.isMeshStandardMaterial || !material.map ||
          !["concrete", "tile", "linoleum"].includes(userData.surface)) continue;
      if (!macro.has(material)) macro.set(material, applyMacroBreakup(material));
      mesh.material = macro.get(material);
      macroMeshes.set(mesh, material);
    }
  }
  const reflectedFloor = query.get("ssr") === "0" ? null : createWetFloorReflections({
    backend, scene,
  });
  const contactMode = bodycamContactMode(backend);
  const contact = contactMode === "gtao" ? ao(depth, null, camera) : null;
  if (contact) {
    contact.resolutionScale = .5;
    contact.samples.value = 9;
    contact.radius.value = .36;
    contact.thickness.value = .18;
    contact.scale.value = 1.25;
  }
  const lamp = scene.getObjectByName("Bodycam shoulder LED");
  const scatterSteps = lamp ? (backend === "webgpu" && query.get("gpuScatter") === "1" ? 12 : 6) : 0;
  const scatter = lamp ? createBodycamScatter(camera, lamp, scatterSteps) : null;
  const seed = uniform(0), exposure = uniform(1), shotExposure = uniform(1);
  const gain = uniform(1), iso = uniform(sensorIsoForGain(1)), rowShift = uniform(new T.Vector2());
  const optics = createBodycamOptics(rig, camera);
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
  const sensorGain = gain.mul(shotExposure);
  // Bloom extracts from the unwarped HDR render targets. Its five blur
  // textures live in a separate pass, with one result sampled by the lens.
  const halation = bloom(vec4(composite(color.sample(screenUV).rgb, screenUV), 1),
    bodycamGrade.bloomStrength, bodycamGrade.bloomRadius, bodycamGrade.bloomThreshold);
  halation.setResolutionScale(1 / 3);
  halation.smoothWidth.value = bodycamGrade.bloomKnee;
  halation.highPassFn = extractHalation;
  halation.bloomTintColors[3].set(.84, .77, .71);
  halation.bloomTintColors[4].set(.59, .55, .52);
  const glare = lensGlass(halation.getTextureNode().sample(uv).rgb, center, radius);
  const air = scatter ? scatter.render(uv, depth.sample(uv).r) : vec3(0);
  let worldTransmission = T.TSL.float(1);
  if (contact) {
    const occlusion = contact.getTextureNode().sample(uv).r.oneMinus().saturate();
    const reflected = dot(background, cameraLuma);
    const contactStrength = smoothstep(.22, 1.15, reflected).mul(-.35).add(.61);
    worldTransmission = occlusion.mul(contactStrength).oneMinus();
  }
  const bodycam = filterBodycam(camera, { color, front, depth, uv, center, radius, aspect, optics, background,
    hands: front.sample(uv), worldTransmission, air });
  const linear = bodycam.mul(sensorGain).add(glare.mul(shotExposure));
  const vignette = exp(radius.mul(-.45)).mul(smoothstep(.42, 1, radius).mul(-.26).add(1));
  // Keep the established toe and shoulder. A restrained neutral correction
  // reduces the mids' slate tint without lifting specular peaks or black level.
  const sensorLuma = dot(linear, cameraLuma);
  const midtones = smoothstep(.025, .22, sensorLuma).mul(smoothstep(.48, 1.45, sensorLuma).oneMinus());
  const calibrated = linear.mul(vec3(1).add(vec3(.025, -.006, -.013).mul(midtones)));
  const corrected = gradeBodycam(calibrated).mul(vignette);
  const display = renderOutput(vec4(corrected, 1), renderer.toneMapping, renderer.outputColorSpace);
  const sensor = addBodycamNoise(display.rgb, floor(screenCoordinate.xy), seed, iso);
  const pipeline = new T.RenderPipeline(renderer, vec4(sensor, 1));
  pipeline.outputColorTransform = false;
  const meter = createExposureMeter(renderer, passNode.renderTarget.texture);
  const iris = createBreakerIris();
  const metrics = createFrameMetrics(renderer, query.get("renderStats") === "1", () => ({
    gain: gain.value, iso: Math.round(iso.value), contactMode, scatterSteps,
    wetFloorMode: reflectedFloor?.mode ?? "environment",
    powerBlend: options.levelGI?.powerBlend ?? null,
    worldScale: passNode.getResolutionScale(), shotExposure: shotExposure.value,
    ...optics.stats(), ...meter.stats(),
  }));
  const render = pipeline.render.bind(pipeline), dispose = pipeline.dispose.bind(pipeline);
  let last, meterFrame = false, yaw = camera.rotation.y, pitch = camera.rotation.x;
  let powered = options.readPowerState?.();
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
    const flashFrame = optics.advance(dt, motion, active);
    if (options.readPowerState) {
      const power = options.readPowerState();
      if (power !== powered) {
        powered = power;
        meter.powerChanged(now);
        if (power && active) iris.start(gain.value);
        else iris.stop();
      }
      options.levelGI?.setPowerState(power, dt);
    }
    if (!active) iris.stop();
    gain.value = active ? iris.advance(gain.value, meter.desired(now, exposure.value), dt) : exposure.value;
    iso.value = sensorIsoForGain(gain.value);
    scatter?.update();
    exterior?.update?.();
    render();
    if (active && !flashFrame && shotExposure.value > .97 && (meterFrame || meter.isFast(now))) meter.sample(now);
    meterFrame = false;
    if (active && document.body.dataset.bodycamOsd !== "0") updateBodycamOsd?.(now, shotExposure.value);
    metrics.frame(now, performance.now(), active);
  };
  pipeline.dispose = () => {
    metrics.dispose();
    optics.dispose();
    meter.dispose();
    contact?.dispose();
    reflectedFloor?.dispose();
    exterior?.dispose();
    options.levelGI?.dispose();
    for (const [mesh, material] of macroMeshes) {
      if (mesh.material === macro.get(material)) mesh.material = material;
    }
    for (const material of macro.values()) material.dispose();
    halation.dispose();
    passNode.dispose();
    front.passNode.dispose();
    dispose();
  };
  return { seed, exposure, shotExposure, pipeline,
    scheduleExposureSample() { meterFrame = true; },
    setWetFloorReflections(active) { reflectedFloor?.setEnabled(active); },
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
