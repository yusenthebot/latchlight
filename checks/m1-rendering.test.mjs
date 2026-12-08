import assert from "node:assert/strict";
import test from "node:test";
import { Box3, Color, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, PerspectiveCamera,
  PlaneGeometry, Scene, SpotLight, SRGBColorSpace, Texture, Vector3, TSL } from "three/webgpu";
import { advancePowerBlend, applyMacroBreakup, createLevelGI, sampleRoomIrradiance } from "../src/level-gi.js";
import { bodycamShoulderLamp, shoulderShadow } from "../src/lighting.js";
import { eveningYard, prepareQuartersYard } from "../src/quarters-yard-light.js";
import { createRainExterior, rainDepthRange } from "../src/rain-exterior.js";
import { createWetFloorReflections, isWetFloor, wetFloorMode } from "../src/wet-floor-reflections.js";

test("dual-state GI is frame-rate independent and only replaces UV1-enabled lit materials", async () => {
  const off = new Texture(), on = new Texture();
  const gi = createLevelGI({
    loadTexture: url => url.includes("poweroff") ? off : on,
    loadMeta: () => ({ lightMapIntensity: 1.4, flipY: true }),
  });
  const original = new MeshStandardMaterial({ roughness: .48, emissive: 0x321d10 });
  const without = new Mesh(new PlaneGeometry(), original);
  const withSecondUV = without.clone();
  withSecondUV.geometry = withSecondUV.geometry.clone();
  withSecondUV.geometry.setAttribute("uv1", withSecondUV.geometry.attributes.uv.clone());
  const other = withSecondUV.clone();
  const unlit = new Mesh(withSecondUV.geometry, new MeshBasicMaterial());
  const scene = new Scene().add(without, withSecondUV, other, unlit);
  assert.equal((await gi.ready).dualState, true);
  assert.deepEqual([off.colorSpace, off.channel, off.flipY], [SRGBColorSpace, 1, true]);
  assert.equal(await gi.apply(scene), 2);
  assert.equal(await gi.apply(scene), 0);
  assert.equal(without.material, original);
  assert.equal(unlit.material.isMeshBasicMaterial, true);
  assert.equal(withSecondUV.material, other.material);
  assert(withSecondUV.material.contextNode.getFlowContextData().getGI().isNode);
  assert.equal(withSecondUV.material.roughness, .48);
  assert(withSecondUV.material.emissive.equals(original.emissive));
  assert.equal(gi.setPowerState(2), 1);
  assert.equal(gi.setPowerState(-1), 0);
  assert(Math.abs(gi.setPowerState(1, Math.log(2) / 5.4) - .5) < 1e-12);
  const target = advancePowerBlend(0, 1, .4);
  for (const hz of [30, 60, 144]) {
    const steps = Math.round(.4 * hz);
    let next = 0;
    for (let frame = 0; frame < steps; frame++) next = advancePowerBlend(next, 1, .4 / steps);
    assert(Math.abs(next - target) < 1e-12);
  }
  gi.dispose();
  assert.equal(withSecondUV.material, original);
  assert.equal(other.material, original);
});

test("missing lightmaps leave the shell usable and a surviving state serves both breaker positions", async () => {
  const absent = () => { throw new Error("fixture missing"); };
  const scene = new Scene();
  const none = createLevelGI({ loadTexture: absent, loadMeta: absent });
  assert.deepEqual(await none.ready, { available: false, dualState: false, metadata: null });
  assert.equal(await none.apply(scene), 0);
  assert(none.sampleRoomIrradiance({ x: -3, y: 1, z: 0 }).intensity > 0);
  const map = new Texture();
  const one = createLevelGI({ loadTexture: url => url.includes("poweroff") ? absent() : map, loadMeta: absent });
  assert.deepEqual(await one.ready, { available: true, dualState: false, metadata: null });
  none.dispose();
  one.dispose();
});

test("room fill blends in linear light and leaves a nonzero floor in both breaker states", () => {
  const sideRoom = { x: -3, y: 1.68, z: 0 };
  const off = sampleRoomIrradiance(sideRoom, 0), mid = sampleRoomIrradiance(sideRoom, .5);
  const on = sampleRoomIrradiance(sideRoom, 1);
  const stair = sampleRoomIrradiance({ x: 4, y: 2, z: -1 }, 0);
  assert.equal(off.zone, "duty_records_room");
  assert.equal(stair.zone, "stairwell");
  assert.equal(sampleRoomIrradiance({ x: -3, y: 4.4, z: 0 }).zone, "upper_duty_gallery");
  assert(mid.color.equals(off.color.clone().lerp(on.color, .5)));
  assert(Math.abs(mid.intensity - (off.intensity + on.intensity) / 2) < 1e-12);
  assert(off.intensity > .08 && on.intensity > off.intensity);
  assert(on.color.r > on.color.b && stair.color.b > stair.color.r);
  assert(off.groundColor.r > 0 && !off.groundColor.equals(new Color(0)));
});

test("published Cycles zone measurements calibrate dynamic fills with a floor for dark rooms", async () => {
  const measurements = rgb => ({ zoneAverageIrradiance: { duty_records_room: rgb } });
  const level = createLevelGI({ loadTexture: () => null, loadMeta: () => ({
    irradianceScale: 2,
    states: { powerOff: measurements([.005, .01, .03]), powerOn: measurements([.5, .3, .2]) },
  }) });
  await level.ready;
  const position = { x: -3, y: 1.7, z: 0 };
  const off = level.sampleRoomIrradiance(position);
  level.setPowerState(1);
  const on = level.sampleRoomIrradiance(position);
  assert.equal(off.intensity, .085);
  assert(off.color.b > off.color.r);
  assert.equal(on.color.r, 1);
  assert.equal(on.intensity, .34);
  level.dispose();
});

test("macro breakup preserves map identity and adds only procedural color and roughness variation", () => {
  const map = new Texture(), roughnessMap = new Texture();
  const source = new MeshStandardMaterial({ map, roughnessMap, roughness: .9 });
  const varied = applyMacroBreakup(source);
  assert.equal(varied.map, map);
  assert.equal(varied.roughnessMap, roughnessMap);
  assert(varied.colorNode.isNode && varied.roughnessNode.isNode);
  assert.equal(source.colorNode, undefined);
});

test("WebGPU shares one ground-plane reflector between puddles and WebGL retains its materials", () => {
  const scene = new Scene();
  const camera = new PerspectiveCamera();
  const wet = new Mesh(new PlaneGeometry(), new MeshStandardMaterial({ roughness: .16 }));
  wet.name = "WetPuddle_Hallway";
  const second = wet.clone();
  second.name = "WetPuddle_SideRoom";
  const dry = new Mesh(new PlaneGeometry(), new MeshStandardMaterial({ roughness: .65 }));
  dry.name = "DryFloor";
  const shinyProp = new Mesh(new PlaneGeometry(), new MeshStandardMaterial({ roughness: .12 }));
  shinyProp.name = "DoorHandle";
  scene.add(wet, second, dry, shinyProp);
  const original = wet.material;
  const pass = TSL.pass(scene, camera);
  assert.equal(wetFloorMode("webgl2"), "environment");
  assert.equal(createWetFloorReflections({ backend: "webgl2", scene }), null);
  assert.equal(wet.material, original);
  assert.equal(pass.getMRT(), null);
  assert.equal(isWetFloor(wet), true);
  assert.equal(isWetFloor(dry), false);
  assert.equal(isWetFloor(shinyProp), false);
  const effect = createWetFloorReflections({ backend: "webgpu", scene });
  assert.equal(effect.reflection.constructor.type, "ReflectorNode");
  assert.equal(effect.reflection.reflector.resolutionScale, .75);
  assert.equal(effect.reflection.reflector.samples, 4);
  assert.equal(effect.reflection.target.position.y, .004);
  assert.equal(effect.reflection.target.rotation.x, -Math.PI / 2);
  assert.equal(pass.getMRT(), null);
  assert.equal(wet.material, second.material);
  assert.ok(wet.material.emissiveNode.isNode);
  assert.equal(dry.material.emissiveNode, undefined);
  assert.equal(shinyProp.material.emissiveNode, undefined);
  effect.dispose();
  assert.equal(wet.material, original);
  assert.equal(second.material, original);
  assert.equal(effect.reflection.target.parent, null);
});

test("3D rain yards span 4–28 metres and near geometry exhibits greater 0.5 m motion parallax", () => {
  const scene = new Scene();
  const exterior = createRainExterior(scene, [
    { x: -5.2, z: .25 }, { x: -5.2, z: -.35 }, { x: 5.5, z: -.85 },
  ]);
  assert.equal(exterior.group.children.length, 2);
  const west = exterior.group.children[0], east = exterior.group.children[1];
  const box = new Box3();
  for (const [yard, direction] of [[west, -1], [east, 1]]) {
    box.makeEmpty();
    for (const mesh of yard.children) {
      if (!mesh.isMesh || mesh.geometry.isInstancedBufferGeometry) continue;
      mesh.geometry.computeBoundingBox();
      box.union(mesh.geometry.boundingBox);
    }
    assert(Math.abs(box.min.z - rainDepthRange.near) < .10);
    assert(Math.abs(box.max.z - rainDepthRange.far) < .10);
    const camera = new PerspectiveCamera(64, 1920 / 1080, .01, 60);
    const project = (z, depth) => {
      camera.position.set(yard.position.x - direction, 2, yard.position.z + z);
      camera.lookAt(yard.position.x + direction, 2, yard.position.z + z);
      camera.updateMatrixWorld();
      return new Vector3(yard.position.x + direction * depth, 2, yard.position.z).project(camera).x;
    };
    assert(Math.abs(project(.5, 4) - project(0, 4)) > 5 * Math.abs(project(.5, 28) - project(0, 28)));
  }
  assert(exterior.paneMaterial.colorNode.isNode && exterior.paneMaterial.opacityNode.isNode);
  assert.equal(exterior.paneMaterial.depthWrite, false);
  exterior.dispose();
  assert.equal(scene.children.length, 0);
});

test("explicit apertures hide legacy backdrops and leave the glass fracture swap intact", () => {
  const scene = new Scene();
  const mark = new Mesh(new PlaneGeometry(4.15, 2.46), eveningYard());
  mark.rotation.y = Math.PI / 2;
  mark.position.set(-5.74, 1.6, .25);
  const clear = new MeshBasicMaterial();
  const pane = new Mesh(new PlaneGeometry(.94, .60), clear);
  pane.position.set(-5.2, 1.35, .25);
  pane.userData.surface = "glass";
  const named = new Mesh(new PlaneGeometry(.94, .60), clear);
  named.name = "WindowGlass_01";
  const observationMaterial = new MeshPhysicalMaterial({ transmission: .85, opacity: .25 });
  const observation = new Mesh(new PlaneGeometry(.94, .60), observationMaterial);
  observation.name = "WindowGlass_SideRoomObs";
  const lamp = new SpotLight();
  lamp.name = "Bodycam shoulder LED";
  scene.add(mark, pane, named, observation, lamp);
  const yard = prepareQuartersYard(scene, [{ x: -5.2, z: .25 }]);
  assert.equal(mark.visible, false);
  assert.equal(pane.material, clear);
  assert.equal(named.material, yard.paneMaterial);
  assert.equal(observation.material.transmission, 0);
  assert.equal(observation.material.opacity, .25);
  assert.notEqual(observation.material, yard.paneMaterial);
  assert.equal(pane.children[0].visible, true);
  pane.material = new MeshBasicMaterial();
  yard.update();
  assert.equal(pane.children[0].visible, false);
  pane.material = clear;
  yard.update();
  assert.equal(pane.children[0].visible, true);
  yard.dispose();
  assert.equal(mark.visible, true);
  assert.equal(named.material, clear);
  assert.equal(observation.material, observationMaterial);
  assert.equal(pane.children.length, 0);
});

test("the live shoulder LED uses a filtered 2048 map with small signed bias", () => {
  const scene = new Scene();
  bodycamShoulderLamp(scene);
  const light = scene.getObjectByName("Bodycam shoulder LED");
  assert(light.castShadow);
  assert.deepEqual(light.shadow.mapSize.toArray(), [2048, 2048]);
  assert(light.shadow.bias < 0 && light.shadow.bias > -.00025);
  assert(light.shadow.normalBias < .005 && light.shadow.normalBias > 0);
  assert(light.shadow.radius > 2 && light.shadow.radius === shoulderShadow.radius);
  assert.equal(light.shadow.autoUpdate, false);
});
