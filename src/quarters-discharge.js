import * as T from "three/webgpu";

const limit = 24;
const atlasPath = "assets/fx/quarters-smoke.webp";
const up = new T.Vector3(0, 1, 0);

function smokeMaterial(atlas) {
  const {attribute, texture, uv, float, vec2, vec3, mix, positionWorld, cameraPosition} = T.TSL;
  const phase = attribute("smokePhase", "vec4");
  const wall = attribute("smokeWall", "vec4");
  const cell = index => {
    const offset = vec2(index.mod(8), float(7).sub(index.div(8).floor()));
    return texture(atlas, uv().mul(123/128).add(2.5/128).add(offset).div(8)).rg;
  };
  // Straight light and optical density come from two adjacent Houdini frames.
  const field = mix(cell(phase.x), cell(phase.y), phase.z);
  const material = new T.MeshLambertNodeMaterial({transparent:true, depthWrite:false});
  material.colorNode = vec3(.72,.76,.78).mul(field.x.mul(.79).add(.16));
  const local = uv().sub(.5);
  material.normalNode = vec3(local.mul(1.18), 1).normalize();
  const wallFade = positionWorld.dot(wall.xyz).add(wall.w).smoothstep(0,.055);
  const lensFade = cameraPosition.sub(positionWorld).length().smoothstep(.12,.36);
  material.opacityNode = field.y.mul(phase.w).mul(wallFade).mul(lensFade);
  return material;
}

// One instanced draw with depth-tested, locally lit animated slices. Each
// slice stays at its release position in the world when the bodycam turns.
export function createDischarge(scene, world, atlas, random = Math.random) {
  const geo = new T.PlaneGeometry(1,1);
  const attr = name => {
    const data = new T.InstancedBufferAttribute(new Float32Array(limit * 4),4);
    data.setUsage(T.DynamicDrawUsage);
    geo.setAttribute(name,data);
    return data;
  };
  const phases = attr("smokePhase"), walls = attr("smokeWall");
  const cloud = new T.InstancedMesh(geo,smokeMaterial(atlas),limit);
  cloud.name = "Quarters · suspended discharge";
  cloud.frustumCulled = false;
  cloud.receiveShadow = true;
  cloud.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(cloud);
  const pool = Array.from({length:limit},()=>({
    pos:new T.Vector3(), velocity:new T.Vector3(), bore:new T.Vector3(),
    wall:new T.Plane(), host:null, resample:0, life:0, age:0, kind:0, depth:0,
  }));
  const pose = new T.Object3D(), axis = new T.Vector3(), side = new T.Vector3();
  const view = new T.Vector3(), look = new T.Quaternion(), normal = new T.Vector3();
  const matrix = new T.Matrix3(), ray = new T.Raycaster(), contacts = [], draw = [];
  let next = 0, heat = 0;

  function fire(origin, direction, strength = 1, obstruction = null) {
    ray.set(origin,direction);
    ray.near = .008;
    ray.far = 1.55 * strength;
    contacts.length = 0;
    const surfaces = world.nearbyWalls?.(ray) ?? world.colliders;
    const hit = obstruction ?? ray.intersectObjects(surfaces,false,contacts)[0];
    if (hit?.face) {
      normal.copy(hit.face.normal).applyNormalMatrix(matrix.getNormalMatrix(hit.object.matrixWorld));
      if (normal.dot(direction) > 0) normal.negate();
    }
    side.crossVectors(direction,up);
    if (side.lengthSq() < .001) side.set(1,0,0);
    else side.normalize();
    // New flow displaces the lingering cloud close to the muzzle.
    for (const old of pool) {
      if (!old.life || old.kind === 0) continue;
      const gap = view.subVectors(old.pos,origin).length();
      if (gap < .86) old.velocity.addScaledVector(direction,(1-gap/.86)*.62);
    }
    heat = Math.min(1, heat + .28*strength);
    for (let kind=0; kind<2; kind++) {
      const s = pool[next++ % limit], swirl = random()-.5;
      s.kind = kind;
      s.age = 0;
      s.strength = strength;
      s.life = kind ? (.82 + .42*heat + random()*.14) : (.18 + random()*.052);
      s.density = kind ? .35 + heat*.13 : .67;
      s.start = Math.floor(random()*24);
      s.roll = kind ? swirl*2.6 : swirl*.32;
      s.spin = swirl*.57;
      s.bore.copy(direction);
      s.pos.copy(origin).addScaledVector(direction,kind ? .018 : .043);
      s.velocity.copy(direction).multiplyScalar((kind ? .73 : 3.35)*strength);
      s.velocity.addScaledVector(side,swirl*(kind ? .20 : .12));
      s.velocity.y += kind ? .21 : .085;
      s.host = hit?.face ? hit.object : null;
      s.resample = .050;
      if (s.host) s.wall.setFromNormalAndCoplanarPoint(normal,hit.point);
      else s.wall.setComponents(0,0,0,10);
    }
  }

  function update(dt,eye) {
    heat *= Math.exp(-dt*1.24);
    draw.length = 0;
    for (const s of pool) {
      if (!s.life) continue;
      s.age += dt;
      if (s.age >= s.life) { s.life = 0; continue; }
      const trail = s.kind === 1;
      const drag = trail ? 2.45 : 4.15;
      const decay = Math.exp(-dt*drag);
      s.pos.addScaledVector(s.velocity,(1-decay)/drag);
      s.velocity.multiplyScalar(decay);
      s.velocity.y += (trail ? .53 : .73)*dt;
      if (s.host && s.age>=s.resample && s.wall.distanceToPoint(s.pos)<.14) {
        s.resample = s.age+.055;
        ray.ray.origin.copy(s.pos).addScaledVector(s.wall.normal,.22);
        ray.ray.direction.copy(s.wall.normal).negate();
        ray.near = 0;
        ray.far = .46;
        contacts.length = 0;
        const contact = ray.intersectObject(s.host,false,contacts)[0];
        if (contact?.face) {
          normal.copy(contact.face.normal).applyNormalMatrix(matrix.getNormalMatrix(s.host.matrixWorld));
          s.wall.setFromNormalAndCoplanarPoint(normal,contact.point);
        } else {
          s.host = null;
          s.wall.setComponents(0,0,0,10);
        }
      }
      const clearance = s.wall.distanceToPoint(s.pos);
      if (clearance < .052) {
        s.pos.addScaledVector(s.wall.normal,.052-clearance);
        const approach = Math.min(0,s.velocity.dot(s.wall.normal));
        s.velocity.addScaledVector(s.wall.normal,-approach);
        s.velocity.y -= approach*.36;
      }
      s.depth = s.pos.distanceToSquared(eye);
      draw.push(s);
    }
    draw.sort((a,b)=>b.depth-a.depth);
    for (let i=0; i<draw.length; i++) {
      const s = draw[i], t = s.age/s.life, trail = s.kind === 1;
      const size = trail ? (.21+.65*Math.sqrt(t))*s.strength : (.11+.32*(1-Math.exp(-5*t)))*s.strength;
      pose.position.copy(s.pos);
      pose.lookAt(eye);
      const facing = axis.copy(s.bore).applyQuaternion(look.copy(pose.quaternion).invert());
      const screenSpan = Math.hypot(facing.x,facing.y);
      const angle = !trail && screenSpan > .045 ? Math.atan2(-facing.x,facing.y) : 0;
      pose.rotateZ(s.roll + s.spin*s.age + angle);
      pose.scale.set(size, size*(trail ? .91 : .90 + screenSpan*1.08),1);
      pose.updateMatrix();
      cloud.setMatrixAt(i,pose.matrix);
      const seq = s.start + t*(trail ? 26 : 15), current = Math.floor(seq);
      const fade = trail ? (1-Math.exp(-t*20))*(1-t)**1.22 : (1-t)**.82;
      phases.setXYZW(i,s.kind*32+current%32,s.kind*32+(current+1)%32,seq-current,s.density*fade);
      const n = s.wall.normal;
      walls.setXYZW(i,n.x,n.y,n.z,s.wall.constant);
    }
    cloud.count = draw.length;
    cloud.visible = draw.length > 0;
    if (cloud.visible) {
      cloud.instanceMatrix.needsUpdate = true;
      phases.needsUpdate = walls.needsUpdate = true;
    }
  }
  function reset() {
    for (const s of pool) s.life = 0;
    next = heat = cloud.count = 0;
    cloud.visible = false;
  }
  reset();
  return {fire,update,reset};
}

export async function loadDischarge(scene,world) {
  const atlas = await new T.TextureLoader().loadAsync(atlasPath);
  atlas.colorSpace = T.NoColorSpace;
  atlas.generateMipmaps = false;
  atlas.minFilter = atlas.magFilter = T.LinearFilter;
  return createDischarge(scene,world,atlas);
}
