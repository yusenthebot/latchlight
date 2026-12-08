import * as T from "three/webgpu";
import { shoulderBeamLevel, shoulderOptics } from "./shoulder-beam.js";

export function createBeamMotes(scene) {
  const count = 64;
  const geometry = new T.IcosahedronGeometry(1, 0);
  const material = new T.MeshBasicMaterial({
    transparent: true, blending: T.AdditiveBlending, depthWrite: false,
    opacity: .34, toneMapped: false,
  });
  const mesh = new T.InstancedMesh(geometry, material, count);
  mesh.name = "Illuminated airborne dust";
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(mesh);
  const points = Array.from({ length: count }, () => ({
    position: new T.Vector3(Infinity, 0, 0),
    phase: Math.random() * 6.28,
    size: .0014 + Math.random() ** 4 * .008,
    scatter: .53 + Math.random() * .47,
  }));
  const transform = new T.Object3D(), tint = new T.Color(), delta = new T.Vector3();
  const right = new T.Vector3(), up = new T.Vector3(), vertical = new T.Vector3(0, 1, 0);
  let last;
  return {
    update(origin, axis, far, now) {
      if (!origin || far < .7) {
        mesh.visible = false;
        last = undefined;
        return;
      }
      const dt = last === undefined ? 0 : Math.max(0, Math.min(.08, now - last));
      last = now;
      right.crossVectors(axis, vertical).normalize();
      up.crossVectors(right, axis);
      let visible = 0;
      for (const mote of points) {
        const point = mote.position;
        point.x += Math.sin(now * .72 + mote.phase) * dt * .082;
        point.y += Math.cos(now * .83 + mote.phase) * dt * .042 - dt * .018;
        point.z += Math.cos(now * .59 + mote.phase) * dt * .075;
        delta.subVectors(point, origin);
        let along = delta.dot(axis), range = delta.length();
        if (!Number.isFinite(range) || range > 10 || along < -1.6 || along > far || along < range * .75) {
          along = .55 + Math.random() ** 1.32 * (far - .55);
          const coneRadius = Math.tan(shoulderOptics.cutoff) * along * Math.sqrt(Math.random());
          const angle = Math.random() * Math.PI * 2;
          point.copy(origin).addScaledVector(axis, along)
            .addScaledVector(right, coneRadius * Math.cos(angle))
            .addScaledVector(up, coneRadius * Math.sin(angle));
          range = point.distanceTo(origin);
        }
        const light = mote.scatter * shoulderBeamLevel(along / range) / (1 + .14 * range * range);
        const edge = T.MathUtils.smoothstep(along, .55, 1.1) *
          (1 - T.MathUtils.smoothstep(along, far - .35, far));
        if (light * edge < .004) continue;
        transform.position.copy(point);
        transform.scale.setScalar(mote.size);
        transform.updateMatrix();
        mesh.setMatrixAt(visible, transform.matrix);
        mesh.setColorAt(visible++, tint.setRGB(.88, .94, 1).multiplyScalar(light * edge));
      }
      mesh.count = visible;
      mesh.visible = visible > 0;
      if (visible) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
      }
    },
  };
}

export async function loadParticles() {
  const files = ["smoke_04", "smoke_07", "muzzle_02", "muzzle_04"];
  const loader = new T.TextureLoader();
  return Promise.all(
    files.map((file) => loader.loadAsync("assets/fx/" + file + ".png")),
  );
}
// Recycle sprite materials and debris geometry even during sustained automatic fire.
export function createParticles(scene, maps, budget = 72) {
  const slots = [],
    chips = [],
    vertical = new T.Vector3(0, 1, 0);
  const geometry = new T.IcosahedronGeometry(1, 0);
  const maxChips = 64, transform = new T.Object3D(), direction = new T.Vector3();
  const bounds = new T.Box3(), tint = new T.Color();
  const surface = new T.InstancedBufferAttribute(new Float32Array(maxChips * 2), 2);
  surface.setUsage(T.DynamicDrawUsage);
  geometry.setAttribute("chipSurface", surface);
  let chipMesh;
  let index = 0,
    shardIndex = 0;
  function puff(
    pos,
    velocity,
    kind,
    size,
    end,
    life,
    color,
    opacity,
    roll = 0,
    settling = 0,
  ) {
    const k = index++ % budget;
    let p = slots[k];
    if (!p) {
      const sprite = new T.Sprite(
        new T.SpriteMaterial({ transparent: true, depthWrite: false }),
      );
      scene.add(sprite);
      p = slots[k] = { sprite, v: new T.Vector3() };
    }
    const m = p.sprite.material,
      flash = kind >= 2;
    m.map = maps[kind];
    m.color.set(color);
    if (flash) m.color.multiplyScalar(3.4);
    m.blending = flash ? T.AdditiveBlending : T.NormalBlending;
    m.rotation = Math.random() * Math.PI * 2;
    m.opacity = opacity;
    p.sprite.position.copy(pos);
    p.sprite.center.set(.5,.5);
    p.sprite.scale.setScalar(size);
    p.sprite.visible = true;
    p.v.copy(velocity);
    Object.assign(p, {
      size,
      aspect: 1,
      hold: 0,
      end,
      life,
      time: 0,
      opacity,
      roll,
      flash,
      settling,
      fresh: true,
    });
    return p;
  }
  function shard(pos, v, spark, organic = false, fabric = false) {
    if (!chipMesh) {
      // A single opaque pass for all 64 slots. Filter facets and droplets
      // respond to scene lights; hot sparks keep their own emission.
      const {attribute, instanceColor, vec3} = T.TSL;
      const finish = attribute("chipSurface", "vec2");
      const material = new T.MeshPhongNodeMaterial({shininess:52, flatShading:true});
      material.colorNode = vec3(finish.x);
      material.specularNode = vec3(finish.y);
      material.emissiveNode = instanceColor.mul(finish.x.oneMinus());
      chipMesh = new T.InstancedMesh(geometry, material, maxChips);
      chipMesh.count = 0;
      chipMesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(maxChips * 3), 3);
      chipMesh.instanceColor.setUsage(T.DynamicDrawUsage);
      chipMesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      chipMesh.boundingSphere = new T.Sphere();
      chipMesh.visible = false;
      scene.add(chipMesh);
    }
    const k = shardIndex++ % maxChips;
    const p = chips[k] ??= {
      position: new T.Vector3(), scale: new T.Vector3(), v: new T.Vector3(), color: new T.Color(),
    };
    p.position.copy(pos);
    p.color.set(fabric ? 0x817462 : organic ? 0x713d35 : spark ? 0xffa04c : 0xa29783);
    if (spark) p.color.multiplyScalar(4);
    p.scale.set(spark ? 0.007 : 0.016, spark ? 0.058 : 0.022, spark ? 0.007 : 0.01);
    if (fabric) p.scale.set(0.004, 0.032, 0.003);
    p.v.copy(v);
    p.lit = p.gloss = p.spin = p.fadeTime = 0;
    p.cooling = false;
    p.time = spark ? 0.13 + Math.random() * 0.22 : 0.23 + Math.random() * 0.28;
    if (organic) {
      const radius = .0008 + Math.random() * .0015;
      p.scale.set(radius, radius * (fabric ? 2.5 : 1.55), fabric ? .00045 : radius * .78);
      p.color.set(fabric ? 0x64594c : 0x58201c);
      p.lit = 1;
      p.gloss = fabric ? .012 : .10;
      p.time = p.fadeTime = .11 + Math.random() * .13;
    }
    return p;
  }
  function impact(pos, normal, kind, wear = 1) {
    const metal = kind === "metal",
      wood = kind === "wood";
    for (let i = 0; i < (metal ? 7 : 6); i++) {
      const v = normal.clone().multiplyScalar(0.55 + Math.random() * 1.8);
      v.x += (Math.random() - 0.5) * 2;
      v.y += Math.random() * 1.55;
      v.z += (Math.random() - 0.5) * 2;
      shard(pos, v, metal);
    }
    const base = pos.clone().addScaledVector(normal, 0.035);
    if (kind === "stone" && Math.abs(normal.y) < 0.7) {
      for (let i = 0; i < 2 + Math.min(4, wear); i++) {
        const v = normal.clone().multiplyScalar(0.04 + Math.random() * 0.22);
        v.y = -0.2 - Math.random() * 0.32;
        const dust = base.clone();
        dust.x += (Math.random() - 0.5) * Math.abs(normal.z) * 0.16;
        dust.z += (Math.random() - 0.5) * Math.abs(normal.x) * 0.16;
        puff(
          dust,
          v,
          i % 2,
          0.06,
          0.27 + wear * 0.035,
          0.76 + Math.random() * 0.42,
          0xb9aea0,
          0.42,
          (Math.random() - 0.5) * 0.6,
          1.65,
        );
      }
    }
    if (metal) puff(base, normal, 3, 0.12, 0.035, 0.06, 0xffd28b, 0.95);
    for (let i = 0; i < (metal ? 2 : 5); i++) {
      const v = normal.clone().multiplyScalar(0.28 + Math.random() * 0.8);
      v.x += (Math.random() - 0.5) * 0.48;
      v.y += 0.16 + Math.random() * 0.36;
      v.z += (Math.random() - 0.5) * 0.48;
      puff(
        base,
        v,
        i % 2,
        0.12 + Math.random() * 0.1,
        metal ? 0.38 : wood ? 0.54 : 0.82,
        0.38 + Math.random() * 0.48,
        kind === "armor"
          ? 0x7c7565
          : wood
            ? 0x9d7952
            : metal
              ? 0x978e82
              : 0xbcb3a4,
        metal ? 0.22 : 0.49,
        (Math.random() - 0.5) * 1.2,
      );
    }
  }
  function goggleHit(pos, normal, material) {
    const glass = material === "glass", metal = material === "metal";
    const count = glass ? 8 : metal ? 4 : 2;
    const velocity = new T.Vector3();
    for (let i = 0; i < count; i++) {
      velocity.copy(normal).multiplyScalar(.38 + Math.random() * .65);
      velocity.x += (Math.random() - .5) * 1.4;
      velocity.z += (Math.random() - .5) * 1.4;
      velocity.y += .18 + Math.random() * .8;
      const p = shard(pos, velocity, metal);
      if (metal) {
        const width = .00042 + Math.random() * .00042;
        p.scale.set(width, .006 + Math.random() * .009, width);
        p.time = p.fadeTime = .07 + Math.random() * .075;
        p.cooling = true;
      } else if (glass) {
        const width = .0012 + Math.random() * .002;
        p.scale.set(width, width * (1.35 + Math.random() * .90), .00020 + Math.random() * .00016);
        p.color.set(i % 3 ? 0x334645 : 0x4b5a55);
        p.lit = 1;
        p.gloss = .46 + Math.random() * .21;
        p.angle = Math.random() * 2 * Math.PI;
        p.tilt = Math.random() * Math.PI;
        p.spin = (i % 2 ? -1 : 1) * (11 + Math.random() * 24);
        p.time = p.fadeTime = .15 + Math.random() * .16;
      } else {
        p.scale.set(.0009, material === "fabric" ? .0036 : .0022, .0006);
        p.color.set(material === "fabric" ? 0x79695a : 0x454039);
        p.lit = 1;
        p.time = p.fadeTime = .13 + Math.random() * .09;
      }
    }
    if (metal) puff(pos, normal, 3, .032, .009, .037, 0xffc27d, .74);
  }
  function bodyHit(pos, dir, dead, part) {
    const clothed = part === "arm" || part === "leg" || part === "torso";
    const force =
      (dead ? 1.25 : 1) *
      (part === "torso" ? 1 : part === "head" ? 0.89 : 0.72);
    for (let i = 0; i < 7; i++) {
      const spread = dir
        .clone()
        .multiplyScalar(i < 4 ? -0.4 - Math.random() : 0.72);
      spread.x += (Math.random() - 0.5) * 1.8;
      spread.y += (Math.random() - 0.27) * 1.25;
      spread.z += (Math.random() - 0.5) * 1.5;
      puff(
        pos,
        spread,
        i % 2,
        .025 + Math.random() * .044,
        (.12 + Math.random() * .15) * force,
        .12 + Math.random() * .14,
        clothed && i >= 2 ? 0x857968 : i < 4 ? 0x602823 : 0x894f43,
        i < 4 ? .53 : .30,
        (Math.random() - 0.5) * 2,
      );
    }
    for (let i = 0; i < (dead ? 10 : 6); i++) {
      const v = dir.clone().multiplyScalar(-0.75 - Math.random());
      v.x += (Math.random() - 0.5) * 2.7;
      v.y += Math.random() * 1.75;
      v.z += (Math.random() - 0.5) * 2.3;
      shard(pos, v, false, true, clothed && i % 3 !== 0);
    }
  }
  function floorDust(point) {
    for (let i = 0; i < 4; i++) {
      const angle = (i + Math.random() * 0.5) * Math.PI / 2;
      const drift = new T.Vector3(Math.sin(angle) * 0.43, 0.11 + Math.random() * 0.12, Math.cos(angle) * 0.43);
      const origin = point.clone().addScaledVector(drift, 0.12);
      origin.y += 0.045;
      puff(origin, drift, i % 2, 0.12, 0.43, 0.39 + Math.random() * 0.16, 0xa69a88, 0.39, 0.25, 0.08);
    }
  }
  function contactDebris(point, normal, material = "stone") {
    const origin = point.clone().addScaledVector(normal, .022);
    const metal = material === "metal";
    const wet = material === "wet";
    for (let i = 0; i < 4; i++) {
      const velocity = normal.clone().multiplyScalar(.18 + Math.random() * .34);
      velocity.x += (Math.random() - .5) * .40;
      velocity.z += (Math.random() - .5) * .40;
      velocity.y += Math.random() * .31;
      if (wet) {
        const drop = shard(origin, velocity.multiplyScalar(1.35), false);
        drop.color.setHex(0x54666b);
        drop.scale.set(.003, .0048, .003);
        drop.lit = .52;
        drop.gloss = .22;
        drop.time = drop.fadeTime = .12 + Math.random() * .10;
      } else {
        puff(origin, velocity, i % 2, .035, .19, .30 + Math.random() * .23,
          metal ? 0xa4a59e : 0xb4a48b, metal ? .15 : .25, 0, .28);
      }
    }
  }
  function muzzle(pos, dir, strength = 1, withSmoke = true, burst) {
    if (burst) {
      // These flame textures have their bright base near the bottom. Pivot
      // each tongue there so the visible burn starts at the actual barrel.
      const reach = strength*(burst.pulse??1);
      const velocity = dir.clone().multiplyScalar(.16);
      const axis = burst.angle + (Math.random()-.5)*.20;
      function plume(texture, length, aspect, angle, life, color, opacity) {
        const p=puff(pos,velocity,texture,length*reach,.045*reach,life,color,opacity);
        p.aspect=aspect;
        p.hold=.004;
        p.sprite.scale.x*=aspect;
        p.sprite.center.set(.5,.15);
        p.sprite.material.rotation=angle;
      }
      const length=.22+.17*burst.sideView, core=.12+.08*burst.sideView;
      const side=Math.random()<.5 ? -1 : 1, flare=.68+Math.random()*.49;
      plume(3,length,.15/length,axis,.034,0xff8e42,.88);
      plume(2,.19*flare,.66,axis+side*(.58+Math.random()*.56),.027,0xffb36b,.76);
      if (flare>.89) plume(2,.128/flare,.55,axis-side*1.1,.022,0xe88748,.57);
      plume(3,core,.076/core,axis,.019,0xfff0cc,1);
      if (withSmoke) muzzleSmoke(pos,dir,strength);
      return;
    }
    puff(
      pos,
      dir.clone().multiplyScalar(0.24),
      2 + (index % 2),
      .2 * strength,
      0.11 * strength,
      0.042,
      0xffcea0,
      1,
    );
    const core = pos.clone().addScaledVector(dir, 0.025 * strength);
    puff(core, dir, 2, 0.065 * strength, 0.027, 0.024, 0xfff3cb, 0.94);
    if (withSmoke) muzzleSmoke(pos, dir, strength);
  }
  function muzzleSmoke(pos, dir, strength = 1) {
    for (let i = 0; i < 3; i++) {
      const v = dir.clone().multiplyScalar((0.22 + i * 0.17) * strength);
      v.y += 0.12 + i * 0.075;
      v.z += (Math.random() - 0.5) * 0.12;
      v.x += (Math.random() - 0.5) * 0.15;
      puff(
        pos,
        v,
        i % 2,
        0.04,
        0.2 * strength + i * 0.04,
        0.36 + i * 0.18,
        0xb8b8b5,
        0.29 - i * 0.045,
        0.65,
      );
    }
  }
  function update(dt) {
    for (const p of slots) {
      if (!p.sprite.visible) continue;
      if (p.fresh) {
        p.fresh = false;
        continue;
      }
      p.time += dt;
      const t = Math.max(0,p.time-p.hold) / p.life;
      if (t >= 1) {
        p.sprite.visible = false;
        continue;
      }
      p.sprite.position.addScaledVector(p.v, dt);
      const size = T.MathUtils.lerp(p.size, p.end, 1 - (1 - t) ** 2);
      p.sprite.scale.set(size * p.aspect, size, 1);
      p.sprite.material.opacity = p.opacity * (1 - t) ** 1.25;
      p.sprite.material.rotation += dt * p.roll;
      if (!p.flash) p.v.y += dt * (0.1 - p.settling);
    }
    if (!chipMesh) return;
    let count = 0, largestRadius = 0;
    bounds.makeEmpty();
    for (const p of chips) {
      if (p.time <= 0) continue;
      p.time -= dt;
      if (p.time <= 0) continue;
      p.position.addScaledVector(p.v, dt);
      transform.position.copy(p.position);
      transform.scale.copy(p.scale);
      const remaining = p.fadeTime ? p.time / p.fadeTime : 1;
      if (p.spin) {
        const turn = (p.fadeTime - p.time) * p.spin;
        transform.rotation.set(p.angle + turn, p.tilt + turn * .72, p.angle - turn * .32);
      } else transform.quaternion.setFromUnitVectors(vertical, direction.copy(p.v).normalize());
      if (p.fadeTime) transform.scale.multiplyScalar(Math.min(1, remaining * 3));
      tint.copy(p.color);
      if (p.cooling) {
        tint.multiplyScalar(.08 + .92 * remaining * remaining);
        transform.scale.y *= .4 + .6 * remaining;
      }
      transform.updateMatrix();
      p.v.y -= dt * 5.6;
      chipMesh.setMatrixAt(count, transform.matrix);
      chipMesh.setColorAt(count, tint);
      surface.setXY(count, p.lit, p.gloss);
      bounds.expandByPoint(p.position);
      largestRadius = Math.max(largestRadius, p.scale.x, p.scale.y, p.scale.z);
      count++;
    }
    chipMesh.count = count;
    chipMesh.visible = count > 0;
    if (count) {
      bounds.getBoundingSphere(chipMesh.boundingSphere);
      chipMesh.boundingSphere.radius += largestRadius;
      chipMesh.instanceMatrix.needsUpdate = true;
      chipMesh.instanceColor.needsUpdate = true;
      surface.needsUpdate = true;
    }
  }
  function reset() {
    for (const p of slots) p.sprite.visible = false;
    for (const p of chips) p.time = 0;
    if (chipMesh) {
      chipMesh.count = 0;
      chipMesh.visible = false;
    }
  }
  return { impact, goggleHit, bodyHit, floorDust, contactDebris, muzzle, muzzleSmoke, update, reset };
}
