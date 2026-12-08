import * as T from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { seededRandom } from "./seeded-random.js";

export const rainDepthRange = Object.freeze({ near: 4, far: 28 });
const { attribute, cameraPosition, mix, mx_noise_float, normalWorldGeometry, positionLocal, positionWorld,
  reference, smoothstep, time, uv, vec2, vec3 } = T.TSL;

export function createRainWindowMaterial(lamp, gltfUV = false) {
  const material = new T.MeshBasicNodeMaterial({ transparent: true, depthWrite: false,
    side: T.DoubleSide, fog: false });
  const pane = gltfUV ? vec2(uv().x, uv().y.oneMinus()) : uv();
  const lane = pane.x.mul(39);
  const jitter = lane.floor().mul(73.912).sin().mul(4375.8).fract();
  const drift = pane.y.mul(11.7).add(jitter.mul(17.3)).sin().mul(.07);
  const ribbon = lane.fract().sub(jitter.mul(.52).add(.24)).add(drift).abs();
  const head = pane.y.mul(mix(.9, 3, jitter)).add(time.mul(mix(.31, .91, jitter))).add(jitter.mul(9)).fract();
  const highlight = ribbon.smoothstep(.008, .049).oneMinus();
  const stream = ribbon.smoothstep(.028, .135).oneMinus().mul(head.smoothstep(.11, .69)).mul(jitter.smoothstep(.21, .68));
  const drops = highlight.mul(head.smoothstep(.69, .84)).mul(head.smoothstep(.92, .99).oneMinus());
  const dust = mx_noise_float(vec3(pane.mul(vec2(4, 13)), 1.3)).smoothstep(-.40, .50);
  const border = pane.min(pane.oneMinus());
  const edge = border.x.min(border.y).smoothstep(0, .19).oneMinus();
  const view = cameraPosition.sub(positionWorld).normalize();
  const angle = normalWorldGeometry.dot(view).abs().saturate();
  const grazing = angle.oneMinus().pow(3.1);
  const warm = view.y.add(view.z.mul(.49)).smoothstep(-.31, .52);
  const tint = mix(vec3(.17, .27, .41), vec3(.57, .31, .12), warm);
  let sheen = tint.mul(stream.mul(.51).add(drops.mul(1.18)).add(grazing.mul(.28)).add(.115));
  if (lamp) {
    const lampPosition = reference("position", "vec3", lamp);
    const lampIntensity = reference("intensity", "float", lamp);
    const toLamp = lampPosition.sub(positionWorld).toVar();
    const half = toLamp.normalize().add(view).normalize();
    const specular = normalWorldGeometry.dot(half).abs().pow(30);
    const falloff = lampIntensity.div(toLamp.dot(toLamp).add(2.5)).mul(.025).saturate();
    sheen = sheen.add(vec3(.69, .80, .86).mul(specular.mul(falloff).mul(drops.add(stream.mul(.25)))));
  }
  material.colorNode = sheen;
  material.opacityNode = stream.mul(.23).add(drops.mul(.46)).add(edge.mul(.043))
    .add(dust.mul(.047)).add(grazing.mul(.17)).add(.012).min(.51);
  return material;
}

function exteriorFinishes() {
  const concrete = new T.MeshBasicNodeMaterial({ color: 0x4a5360, fog: false });
  const point = positionWorld;
  const grain = mx_noise_float(point.mul(5.1)).mul(.21).add(mx_noise_float(point.mul(.64)).mul(.79));
  const runs = mx_noise_float(point.mul(vec3(.83, .16, .83)).add(5)).smoothstep(-.28, .42);
  const bands = point.y.mul(.81).fract().smoothstep(.08, .14);
  concrete.colorNode = T.TSL.materialColor.mul(grain.mul(.40).add(.53)).mul(runs.mul(.44).add(.48))
    .mul(bands.mul(.22).add(.78));
  return {
    concrete,
    trim: new T.MeshBasicMaterial({ color: 0x252c36, fog: false }),
    iron: new T.MeshBasicMaterial({ color: 0x343c48, fog: false }),
    far: new T.MeshBasicMaterial({ color: 0x292f3d, fog: false }),
    shade: new T.MeshBasicMaterial({ color: 0x161d2b, fog: false }),
    window: new T.MeshBasicMaterial({ color: 0xb68145, fog: false }),
    lamp: new T.MeshBasicMaterial({ color: new T.Color(3.6, 1.38, .28), fog: false }),
  };
}

function courtyard(sign, index, aperture, materials) {
  const group = new T.Group();
  group.name = `RainYard_${sign < 0 ? "west" : "east"}_${index + 1}`;
  group.position.set(aperture.x, 0, aperture.z);
  group.rotation.y = sign * Math.PI / 2;
  const batches = new Map();
  const piece = (geometry, material, x, y, z, rz = 0) => {
    geometry.rotateZ(rz).translate(x, y, z);
    if (!batches.has(material)) batches.set(material, []);
    batches.get(material).push(geometry);
  };
  const box = (x, y, z, w, h, d, material, rz) => piece(new T.BoxGeometry(w, h, d), material, x, y, z, rz);
  const rod = (x, y, z, r, h, material) => piece(new T.CylinderGeometry(r, r, h, 7), material, x, y, z);
  const { concrete, far, iron, lamp, shade, trim, window } = materials;

  box(0, -.19, 16, 36, .25, 24, far);
  box(-8.4, 4.6, 8.0, 4.6, 10.2, 7.7, concrete);
  box(-6.48, 9.46, 8.8, .69, .25, 8.4, trim);
  box(11, 3.5, 12.1, 6, 8.3, 12, concrete);
  box(1.8, 3.8, 18.6, 25, 8.9, 2.1, concrete);
  box(2, 8.33, 18.5, 26, .34, 2.65, trim);
  box(2, 2.9, 24.1, 35, 11.9, 2.0, far);
  box(-4.3, 9, 27.45, 17, 6.6, 1.10, shade);
  box(7.6, 9.1, 27.45, 6.8, 5.2, 1.10, shade);
  box(8.9, 11.9, 27.35, .83, 2.9, 1.13, shade);

  for (const level of [1.3, 4.5, 6.85]) {
    box(-4.75, level, 5.04, 3.25, .12, .95, trim);
    box(-4.77, level + .94, 4.62, 3.18, .058, .043, iron);
    box(-4.77, level + .52, 4.62, 3.18, .036, .036, iron);
    for (const x of [-6.29, -5.44, -4.56, -3.22]) box(x, level + .49, 4.61, .052, 1, .056, iron);
    box(-3.85, level - .8, 4.87, 2.37, .083, .055, iron, .67);
  }
  for (const [x, depth] of [[-2.05, 4.12], [-5.6, 5.58], [5.5, 7.65]]) {
    rod(x, 4.3, depth, .07, 8.65, iron);
    for (const height of [.56, 2.35, 4.15, 5.95, 7.75]) rod(x, height, depth, .10, .11, trim);
  }
  for (let row = 0; row < 3; row++) {
    for (let bay = 0; bay < 7; bay++) {
      const x = -8.5 + 3.08 * bay;
      const y = 1.1 + 2.44 * row;
      box(x, y, 17.49, 1.25, 1.21, .15, trim);
      box(x, y, 17.39, .99, .96, .08, (bay + 4 * row + index) % 6 < 2 ? window : shade);
      box(x, y, 17.32, .045, .99, .06, iron);
      box(x, y + .09, 17.32, 1, .033, .06, iron);
    }
  }

  const lampAt = new T.Vector3(1.32, 4.45, 11.1);
  rod(lampAt.x + .66, 2.19, lampAt.z + .01, .058, 4.38, iron);
  box(lampAt.x + .29, 4.42, lampAt.z, .77, .062, .087, iron);
  box(lampAt.x, 4.46, lampAt.z, .55, .12, .29, trim);
  box(lampAt.x, 4.379, lampAt.z, .46, .060, .23, lamp);

  for (const [material, geometries] of batches) {
    group.add(new T.Mesh(mergeGeometries(geometries), material));
    for (const geometry of geometries) geometry.dispose();
  }
  group.add(lampHalo(lampAt), makeRain(index, lampAt));
  return group;
}

function lampHalo(at) {
  const material = new T.SpriteNodeMaterial({ depthWrite: false, transparent: true, blending: T.AdditiveBlending, fog: false });
  const p = uv().sub(.5).mul(vec2(2, 2.34));
  const r2 = p.dot(p);
  material.colorNode = vec3(.48, .23, .062);
  material.opacityNode = r2.mul(-4.4).exp().mul(r2.smoothstep(.42, 1).oneMinus()).mul(.25);
  const halo = new T.Sprite(material);
  halo.name = "Sodium light · mist scattering";
  halo.position.copy(at).add(new T.Vector3(0, -.15, -.13));
  halo.scale.set(4.8, 4.2, 1);
  return halo;
}

function makeRain(index, lamp) {
  const random = seededRandom(7231 + index * 127);
  const geometry = new T.InstancedBufferGeometry();
  const plane = new T.PlaneGeometry(1, 1);
  geometry.copy(plane);
  plane.dispose();
  const amount = 885;
  const particles = new Float32Array(amount * 4);
  for (let i = 0; i < amount; i++) {
    particles.set([(random() - .5) * 22, random() * 11,
      rainDepthRange.near + random() ** 1.5 * (rainDepthRange.far - rainDepthRange.near), random()], i * 4);
  }
  geometry.setAttribute("drop", new T.InstancedBufferAttribute(particles, 4));
  geometry.instanceCount = amount;
  const material = new T.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false,
    side: T.DoubleSide, blending: T.AdditiveBlending });
  const drop = attribute("drop", "vec4");
  const fall = drop.y.sub(time.mul(mix(6.7, 10.1, drop.w))).div(11).fract().mul(11).sub(.38);
  const x = drop.x.add(fall.mul(.105));
  const length = mix(.13, .37, drop.w);
  const center = vec3(x, fall, drop.z);
  material.positionNode = center.add(vec3(positionLocal.x.mul(.019).add(positionLocal.y.mul(length).mul(.105)),
    positionLocal.y.mul(length), 0));
  const distance = center.sub(vec3(lamp.x, lamp.y, lamp.z));
  const sodium = distance.dot(distance).mul(-.057).exp();
  material.colorNode = mix(vec3(.10, .17, .26), vec3(.84, .46, .14), sodium);
  const p = uv();
  material.opacityNode = p.x.sub(.5).abs().mul(2).oneMinus().mul(p.y.smoothstep(0, .31))
    .mul(p.y.smoothstep(.58, 1).oneMinus()).mul(sodium.mul(.26).add(.14));
  const rain = new T.Mesh(geometry, material);
  rain.name = "Courtyard rain · wind and backlight";
  rain.frustumCulled = false;
  return rain;
}

export function createRainExterior(scene, windowApertures) {
  const group = new T.Group();
  group.name = "Night Quarters · 3D rain exterior";
  const materials = exteriorFinishes();
  const wings = new Set();
  for (const aperture of windowApertures) {
    const sign = aperture.outward ?? Math.sign(aperture.x);
    // Both west windows look into the same courtyard, including the 2F gallery.
    const key = aperture.yardId ?? sign;
    if (wings.has(key)) continue;
    group.add(courtyard(sign, wings.size, aperture, materials));
    wings.add(key);
  }
  scene.add(group);

  const paneMaterial = createRainWindowMaterial(scene.getObjectByName("Bodycam shoulder LED"),
    windowApertures.some(aperture => /^WindowGlass_/.test(aperture.name)));
  const panes = new Map();
  const interiorMaterials = new Map();
  scene.traverse(object => {
    if (!object.isMesh || !/^WindowGlass(?:_|$)/i.test(object.userData.glassName ?? object.name)) return;
    const source = object.material;
    const interior = /(?:Obs|Observation)$/i.test(object.userData.glassName ?? object.name) ||
      object.userData.rainExterior === false;
    let replacement = paneMaterial;
    if (interior) {
      if (!(source.transmission > 0)) return;
      if (!interiorMaterials.has(source)) {
        // r187 transmission's framebuffer copy conflicts with the HDR MRT.
        const clear = source.clone();
        clear.transmission = 0;
        clear.transparent = true;
        clear.depthWrite = false;
        interiorMaterials.set(source, clear);
      }
      replacement = interiorMaterials.get(source);
    }
    panes.set(object, { source, replacement });
    object.material = replacement;
  });
  return {
    group, paneMaterial,
    dispose() {
      for (const [pane, { source, replacement }] of panes) {
        if (pane.material === replacement) pane.material = source;
      }
      const disposables = new Set([...Object.values(materials), ...interiorMaterials.values(), paneMaterial]);
      group.traverse(({ geometry, material }) => {
        if (geometry) disposables.add(geometry);
        if (material) disposables.add(material);
      });
      for (const resource of disposables) resource.dispose();
      group.removeFromParent();
    },
  };
}
