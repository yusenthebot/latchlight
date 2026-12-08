import * as T from "three/webgpu";
import { heroClothMaterial, heroSkinMaterial, heroWoundSlotCount, heroWoundUniforms } from "./character-shaders.js";
import { sprayMistMap } from "./solo-blood-art.js";
import { createBloodMarks } from "./solo-blood-marks.js";

const mistCapacity = 48;
const down = new T.Vector3(0,-1,0);
const up = new T.Vector3(0,1,0);
const east = new T.Vector3(1,0,0);

export function woundScale(part, downed) {
  const mass = part === "head" ? 1.12 : part === "torso" || part === "chest" ? 1 : .68;
  return mass * (downed ? 1.12 : 1);
}

export function createHeroWoundSpots() {
  const states = new Map();
  const ray = new T.Raycaster(), intersections = [];
  const center = new T.Vector3(), normal = new T.Vector3(), scale = new T.Vector3();

  function stamp(actor, point, outward, part, exit = false) {
    const meshes = actor?.meshes;
    if (!meshes || !outward.lengthSq()) return null;
    ray.ray.origin.copy(point).addScaledVector(outward, .23);
    ray.ray.direction.copy(outward).negate();
    ray.near = .015;
    ray.far = .53;
    intersections.length = 0;
    const hit = ray.intersectObjects(meshes, false, intersections).find(({ object, face, barycoord }) => {
      if (!face || !barycoord || !heroWoundUniforms(object)) return false;
      const material = Array.isArray(object.material) ? object.material[face.materialIndex] : object.material;
      return heroSkinMaterial.test(material.name) || heroClothMaterial.test(material.name);
    });
    if (!hit) return null;
    const { object, face: { a, b, c }, barycoord } = hit;
    const { position, normal: restNormal } = object.geometry.attributes;
    T.Triangle.getInterpolatedAttribute(position, a, b, c, barycoord, center);
    T.Triangle.getInterpolatedAttribute(restNormal, a, b, c, barycoord, normal).normalize();
    const uniforms = heroWoundUniforms(object);
    const size = part === "head" ? .066 : part === "torso" || part === "chest" ? .115 : .079;
    const inverseRadius = object.getWorldScale(scale).length() / (Math.sqrt(3) * size * (exit ? 1.18 : 1));
    let state = states.get(actor);
    if (!state) {
      state = { next: 0, slots: Array(heroWoundSlotCount).fill(null) };
      states.set(actor, state);
    }
    const nearby = state.slots.findIndex((receiver, i) => receiver === uniforms &&
      center.distanceToSquared(uniforms.centers.array[i]) * inverseRadius ** 2 < .24 ** 2 &&
      normal.dot(uniforms.normals.array[i]) > .65);
    const slot = nearby >= 0 ? nearby : state.next++ % heroWoundSlotCount;
    const previous = state.slots[slot];
    if (previous && previous !== uniforms) {
      previous.centers.array[slot].set(0, 0, 0, 0);
      previous.normals.array[slot].set(0, 0, 0, 0);
      previous.enabled.value = Number(previous.normals.array.some(spot => spot.w > 0));
    }
    const weight = nearby < 0 ? (exit ? .82 : .94) : 1;
    uniforms.centers.array[slot].set(center.x, center.y, center.z, inverseRadius);
    uniforms.normals.array[slot].set(normal.x, normal.y, normal.z, weight);
    uniforms.enabled.value = 1;
    state.slots[slot] = uniforms;
    return hit.point;
  }

  function reset() {
    for (const { slots } of states.values()) {
      for (const spot of new Set(slots)) {
        if (!spot) continue;
        spot.enabled.value = 0;
        for (const center of spot.centers.array) center.set(0, 0, 0, 0);
        for (const normal of spot.normals.array) normal.set(0, 0, 0, 0);
      }
    }
    states.clear();
  }
  return { stamp, reset };
}

// The receiver owns its material and the choice of actor-local or bone-local
// basis. This event can be consumed by a pre-bound shader or a texture layer.
export function applyActorBloodSoak(actor, hitLocalPoint, hitNormal) {
  const receiver = actor?.applyBloodSoak ?? actor?.userData?.applyBloodSoak;
  if (typeof receiver !== "function" || !hitLocalPoint || !hitNormal) return false;
  receiver.call(actor,hitLocalPoint,hitNormal);
  return true;
}

function createMist(scene, random) {
  const {attribute,color,texture,uv,vec2} = T.TSL;
  const material = new T.MeshLambertNodeMaterial({transparent:true,depthWrite:false,depthTest:true});
  const phase = attribute("arterialMist","vec4");
  const centered = uv().sub(.5);
  const map = texture(sprayMistMap(),centered.mul(.90).add(vec2(phase.y,phase.z)).add(.5));
  material.colorNode = color(0x2c0709);
  material.opacityNode = map.a.mul(phase.x);
  const geometry = new T.PlaneGeometry(1,1);
  const opacity = new T.InstancedBufferAttribute(new Float32Array(mistCapacity*4),4).setUsage(T.DynamicDrawUsage);
  geometry.setAttribute("arterialMist",opacity);
  const mesh = new T.InstancedMesh(geometry,material,mistCapacity);
  mesh.name = "Infected impacts · arterial mist";
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(mesh);
  const slots = Array.from({length:mistCapacity},()=>({
    point:new T.Vector3(), velocity:new T.Vector3(), life:0, age:0, size:0, rotation:0,
  }));
  const pose = new T.Object3D(), side = new T.Vector3(), rise = new T.Vector3(), active = [];
  let next = 0;
  function emit(point, normal, scale, forward = false) {
    side.crossVectors(Math.abs(normal.y)>.90 ? east : up, normal).normalize();
    rise.crossVectors(normal,side);
    for (let i=0; i<5; i++) {
      const slot = slots[next++%mistCapacity], a = random()*Math.PI*2;
      const spread = forward ? .24+random()*1.05 : .17+random()*.58;
      slot.point.copy(point).addScaledVector(normal,.017+random()*.024)
        .addScaledVector(side,Math.cos(a)*.025).addScaledVector(rise,Math.sin(a)*.022);
      slot.velocity.copy(normal).multiplyScalar(forward ? 3.5+random()*3.8 : .65+random()*1.55)
        .addScaledVector(side,Math.cos(a)*spread).addScaledVector(rise,Math.sin(a)*spread);
      slot.age = 0;
      slot.life = .09+random()*.09;
      slot.size = (.043+random()*.057)*scale;
      slot.rotation = a;
    }
  }
  function update(dt, eye) {
    active.length = 0;
    for (const slot of slots) {
      if (slot.age >= slot.life) continue;
      const drag = Math.exp(-dt*18);
      slot.point.addScaledVector(slot.velocity,(1-drag)/18);
      slot.velocity.multiplyScalar(drag);
      slot.depth = eye ? slot.point.distanceToSquared(eye) : 1;
      slot.age = Math.min(slot.life,slot.age+dt);
      slot.fade = (1-slot.age/slot.life)**1.8 * T.MathUtils.smoothstep(slot.depth,.08**2,.24**2);
      if (slot.fade > .002) active.push(slot);
    }
    active.sort((a,b)=>b.depth-a.depth);
    for (let i=0; i<active.length; i++) {
      const slot = active[i];
      pose.position.copy(slot.point);
      if (eye) pose.lookAt(eye);
      pose.rotateZ(slot.rotation);
      pose.scale.set(slot.size*(1+slot.age*6),slot.size*(.68+slot.age*5),1);
      pose.updateMatrix();
      mesh.setMatrixAt(i,pose.matrix);
      opacity.setXYZW(i,slot.fade*.47,slot.age*.18,-slot.age*.13,0);
    }
    mesh.count = active.length;
    mesh.visible = active.length > 0;
    if (mesh.visible) mesh.instanceMatrix.needsUpdate = opacity.needsUpdate = true;
  }
  function reset() {
    for (const slot of slots) slot.life = 0;
    next = mesh.count = 0;
    mesh.visible = false;
  }
  reset();
  return { emit, update, reset };
}

function createBallisticDrops(scene, random, surfaceAt, marks) {
  const capacity = 96, gravity = 9.8;
  const geometry = new T.PlaneGeometry(1, 1);
  const opacity = new T.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(T.DynamicDrawUsage);
  geometry.setAttribute("dropOpacity", opacity);
  const { attribute, color, dot, uv, vec2 } = T.TSL;
  const material = new T.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const ellipse = uv().sub(.5).mul(vec2(2));
  material.colorNode = color(0x4e1014);
  material.opacityNode = dot(ellipse, ellipse).smoothstep(.22, 1).oneMinus().mul(attribute("dropOpacity", "float"));
  const mesh = new T.InstancedMesh(geometry, material, capacity);
  mesh.name = "Infected impacts · ballistic spray";
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(mesh);
  const slots = Array.from({ length: capacity }, () => ({ position: new T.Vector3(), velocity: new T.Vector3(), life: 0 }));
  const pose = new T.Object3D(), side = new T.Vector3(), rise = new T.Vector3();
  const segment = new T.Vector3(), projected = new T.Vector3(), inverse = new T.Quaternion();
  let next = 0;

  function emit(point, direction, scale, exit = false, deposit = true) {
    side.crossVectors(Math.abs(direction.y) > .90 ? east : up, direction).normalize();
    rise.crossVectors(direction, side);
    for (let i = 0; i < (exit ? 16 : 7); i++) {
      const drop = slots[next++ % capacity], angle = random() * 2 * Math.PI;
      const spread = .3 + random() * (exit ? 2.4 : 1.3);
      drop.position.copy(point).addScaledVector(direction, .018);
      drop.velocity.copy(direction).multiplyScalar((exit ? 4.4 : 2.1) + random() * (exit ? 5.0 : 2.9))
        .addScaledVector(side, Math.cos(angle) * spread).addScaledVector(rise, Math.sin(angle) * spread);
      drop.life = .11 + random() * .18;
      drop.size = (.0024 + random() * .0035) * scale;
      drop.deposit = exit && deposit && i % 3 === 0;
    }
  }

  function update(dt, eye) {
    let count = 0;
    for (const drop of slots) {
      if (drop.life <= 0) continue;
      const step = Math.min(dt, drop.life);
      drop.life -= step;
      segment.copy(drop.velocity).multiplyScalar(step);
      segment.y -= .5 * gravity * step * step;
      const length = segment.length();
      if (length > .002) {
        segment.multiplyScalar(1 / length);
        const hit = surfaceAt(drop.position, segment, length);
        if (hit) {
          if (drop.deposit) marks.add(hit, drop.size * 12, 0, .035, "bead", segment, .019);
          drop.life = 0;
          continue;
        }
        drop.position.addScaledVector(segment, length);
      } else drop.position.add(segment);
      drop.velocity.y -= gravity * step;
      drop.velocity.multiplyScalar(Math.exp(-2.3 * step));
      if (drop.life <= 0) continue;
      pose.position.copy(drop.position);
      if (eye) pose.lookAt(eye);
      projected.copy(drop.velocity).applyQuaternion(inverse.copy(pose.quaternion).invert());
      pose.rotateZ(Math.atan2(projected.y, projected.x));
      pose.scale.set(drop.size + Math.min(.031, Math.hypot(projected.x, projected.y) * .0035), drop.size, 1);
      pose.updateMatrix();
      mesh.setMatrixAt(count, pose.matrix);
      opacity.setX(count++, T.MathUtils.smoothstep(drop.life, 0, .065) * .88);
    }
    mesh.visible = (mesh.count = count) > 0;
    if (count) mesh.instanceMatrix.needsUpdate = opacity.needsUpdate = true;
  }

  function reset() {
    for (const drop of slots) drop.life = 0;
    next = mesh.count = 0;
    mesh.visible = false;
  }
  reset();
  return { emit, update, reset };
}

export function createSoloBloodV2(scene, world, random = Math.random) {
  const firstMark = scene.children.length;
  const marks = createBloodMarks(scene);
  const spots = createHeroWoundSpots();
  for (const child of scene.children.slice(firstMark)) {
    const { attribute } = T.TSL;
    const prior = child.material.roughnessNode;
    // Retain the receiver/material and its drying curve, sharpening the
    // specular core of fresh exit spray and beads on porous and sealed faces.
    const spatter = prior.smoothstep(.15, .78).pow(3.7).mul(.68).add(.10);
    child.material.roughnessNode = attribute("bloodBrush", "vec4").y.equal(2).select(prior, spatter);
  }
  const mist = createMist(scene,random);
  const ray = new T.Raycaster(), contacts = [];
  const facing = new T.Vector3(), travel = new T.Vector3(), start = new T.Vector3();
  const localPoint = new T.Vector3(), localNormal = new T.Vector3(), inverse = new T.Matrix4();
  const reverse = new T.Vector3(), normalMatrix = new T.Matrix3();
  function surfaceAt(point, direction, range) {
    ray.set(point,direction);
    ray.near = .002;
    ray.far = range;
    contacts.length = 0;
    return ray.intersectObjects(world.nearbyWalls?.(ray) ?? world.colliders,false,contacts)[0];
  }
  const droplets = createBallisticDrops(scene, random, surfaceAt, marks);
  // Round 2 only supplies an entry triangle. Confirm an opposing surface
  // with a reverse cast through the same receiver, bounded by nearby cover.
  function legacyExit(point, direction, skin, part) {
    if (!skin?.isSkinnedMesh) return null;
    const limit = part === "torso" ? .58 : .34;
    const wall = surfaceAt(point,direction,limit);
    const reach = (wall?.distance ?? limit)-.003;
    if (reach < .045) return null;
    ray.set(start.copy(point).addScaledVector(direction,reach),reverse.copy(direction).negate());
    ray.near = 0;
    ray.far = reach-.035;
    contacts.length = 0;
    const exit = ray.intersectObject(skin,false,contacts)[0];
    return exit?.point ?? null;
  }
  function emit(point, incoming, surfaceNormal, part, downed, surface, injury) {
    travel.copy(incoming).normalize();
    facing.copy(travel).negate();
    if (surfaceNormal?.dot(facing) > .1) facing.lerp(surfaceNormal,.38).normalize();
    const scale = woundScale(part,downed);
    const actor = injury?.actor ?? surface?.object;
    const entry = spots.stamp(actor, point, facing, part);
    mist.emit(entry ?? point, facing, scale);
    droplets.emit(entry ?? point, facing, scale);
    if (!entry && surface?.object && surfaceNormal && !injury?.actor) {
      inverse.copy(surface.object.matrixWorld).invert();
      localPoint.copy(point).applyMatrix4(inverse);
      localNormal.copy(surfaceNormal).applyNormalMatrix(normalMatrix.getNormalMatrix(inverse));
      applyActorBloodSoak(actor,localPoint,localNormal);
    } else if (!entry && injury?.localPoint && injury?.localNormal) {
      applyActorBloodSoak(actor,injury.localPoint,injury.localNormal);
    }
    let exit = injury?.exitPoint ?? legacyExit(point,travel,surface?.object,part);
    if (!exit) return;
    const thickness = start.subVectors(exit,point).dot(travel);
    if (thickness <= .004) return;
    if (injury?.exitPoint && surfaceAt(point,travel,thickness-.003)) return;
    exit = spots.stamp(actor, exit, travel, part, true) ?? exit;
    mist.emit(exit, travel, .77*scale, true);
    const hit = surfaceAt(start.copy(exit).addScaledVector(travel,.005),travel,downed ? 2.8 : 1.85);
    if (hit?.face) {
      const extent = Math.min(.56,.29+hit.distance*.09)*scale;
      marks.add(hit,extent,hit.distance*.016,.10,"spray",travel);
    }
    droplets.emit(exit, travel, scale, true, !hit || !["glass", "water"].includes(hit.object.userData.surface));
    // An independently checked downward droplet path can find the floor
    // even if the horizontal exit ray dissipates before reaching a wall.
    travel.y -= .64;
    travel.normalize();
    const ground = surfaceAt(start.copy(exit).addScaledVector(travel,.009),travel,1.9);
    if (ground?.face) {
      facing.copy(ground.face.normal).applyNormalMatrix(normalMatrix.getNormalMatrix(ground.object.matrixWorld));
      if (facing.y > .54) marks.add(ground,.18*scale,.03,.11,"spray",travel);
    }
  }
  function settle(point, support) {
    const landing = support ?? point;
    const hit = surfaceAt(start.copy(landing).addScaledVector(up,.055),down,support ? .16 : .74);
    if (hit?.face) marks.add(hit,.42,0,1.2,"pool",null);
  }
  function update(dt, eye) {
    mist.update(dt,eye);
    droplets.update(dt,eye);
    marks.update(dt);
  }
  function reset() {
    mist.reset();
    droplets.reset();
    marks.reset();
    spots.reset();
  }
  function warm(camera) {
    // Pooled geometry, textures and both surface shader paths reach the
    // renderer during boot even if the encounter has no nearby exit receiver.
    const point = camera.localToWorld(new T.Vector3(0,-.12,-1.1));
    const wall = new T.Mesh(new T.BoxGeometry(1,1,.12));
    wall.userData.surface = "metal";
    wall.position.copy(point).add(new T.Vector3(0,0,-.32));
    wall.updateMatrixWorld(true);
    const floor = new T.Mesh(new T.BoxGeometry(1,.12,1));
    floor.userData.surface = "stone";
    floor.position.copy(point).addScaledVector(up,-.36);
    floor.updateMatrixWorld(true);
    for (const [surface,direction] of [[wall,reverse.set(0,0,-1)],[floor,down]]) {
      ray.set(point,direction); ray.near = 0; ray.far = 1;
      const hit = ray.intersectObject(surface)[0];
      if (hit?.face) marks.add(hit,.28,0,.10,"spray",direction);
    }
    mist.emit(point,east,1);
    droplets.emit(point,east,1);
    update(.016,camera.position);
    wall.geometry.dispose();
    floor.geometry.dispose();
  }
  scene.userData.warmBlood = warm;
  scene.userData.resetBlood = reset;
  return { emit, settle, update, reset, warm };
}
