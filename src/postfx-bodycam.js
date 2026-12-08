import { MathUtils, TSL, Vector3, Vector4 } from "three/webgpu";

const { clamp, smoothstep } = MathUtils;
const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const maxSmear = .0105;

export function adsDepthStrength(ads) {
  return smoothstep(ads, .15, .94);
}

export function adaptSensorGain(current, target, dt) {
  // Reserve part of the live reaction for ballast ignition and asynchronous
  // metering. Opening the iris in low light remains slower.
  const rate = target < current ? Math.log(20) / .32 : 1.55;
  return current + (target - current) * -Math.expm1(-rate * Math.max(0, dt));
}

export function createBreakerIris() {
  let age = Infinity, velocity = 0, initial = 1;
  const frequency = 68;
  return {
    start(gain) { age = 0; velocity = 0; initial = gain; },
    stop() { age = Infinity; velocity = 0; },
    advance(current, measured, dt) {
      age += dt;
      if (age > 4.6) return adaptSensorGain(current, measured, dt);
      // Let the iris follow ignition quickly, then ignore the small meter
      // excursions from ballast shimmer and the monitor coming online.
      const delta = (age < .20 ? Math.min(initial, measured) : measured) - current;
      const deadband = Math.min(.039, initial * .022) * smoothstep(age, .65, .73) +
        (delta > 0 ? .012 * smoothstep(age, .49, .60) : 0);
      const target = current + Math.sign(delta) * Math.max(0, Math.abs(delta) - deadband);
      if (target === current || Math.sign(velocity) !== Math.sign(target - current)) velocity = 0;
      const displacement = current - target;
      const momentum = velocity + frequency * displacement;
      const decay = Math.exp(-frequency * dt);
      const next = (displacement + momentum * dt) * decay;
      velocity = (velocity - frequency * momentum * dt) * decay;
      if (next * displacement <= 0) {
        velocity = 0;
        return target;
      }
      return target + next;
    },
  };
}

export function bodycamSmear({ yaw, pitch, roll, x, y, z, kick, sprint, ads, aspect, dt, motion },
  target = new Vector4()) {
  target.set(0, 0, 0, 0);
  if (!(dt > 0) || motion <= 0) return target;
  const time = Math.max(dt, 1 / 120);
  const deadband = (value, threshold) => Math.sign(value) * Math.max(0, Math.abs(value) - threshold);
  const stability = 1 - .62 * adsDepthStrength(ads);
  // Approximate swipe distance over a short electronic shutter interval.
  const horizontal = deadband(wrapAngle(yaw) / time, .16) * .0028
    + Number(sprint) * deadband(x / time, .35) * .0007;
  const vertical = deadband(pitch / time, .20) * .0028 * aspect
    + Number(sprint) * deadband(y / time, .23) * .002 + deadband(kick, .015) * .0015;
  const radial = Number(sprint) * Math.max(0, Math.abs(z / time) - 1.25) * .0028;
  const twist = deadband(roll / time, .26) * .004;
  target.set(horizontal * stability, vertical * stability, radial, twist * stability);
  if (target.lengthSq() > maxSmear ** 2) target.setLength(maxSmear);
  return target.multiplyScalar(motion);
}

export function createBodycamOptics(rig, camera) {
  const smear = TSL.uniform(new Vector4(0, 0, 0, 0));
  const focus = TSL.uniform(0);
  const previous = camera.position.clone(), travel = new Vector3();
  let yaw = camera.rotation.y, pitch = camera.rotation.x, roll = camera.rotation.z;
  let ads = 0, sprint = false, kick = 0, previousKick = 0, flash = false;
  const updateRig = rig.update;
  const shootRig = rig.shoot;
  function observePose(pose, ...args) {
    ads = clamp(pose?.ads ?? 0, 0, 1);
    sprint = !!pose?.sprint;
    kick = pose?.kick ?? 0;
    return updateRig.call(this, pose, ...args);
  }
  function observeShot(...args) {
    flash = true;
    return shootRig.apply(this, args);
  }
  if (updateRig) rig.update = observePose;
  if (shootRig) rig.shoot = observeShot;

  return {
    smear, focus,
    advance(dt, motion, active) {
      const rotation = camera.rotation;
      travel.subVectors(camera.position, previous);
      const sine = Math.sin(rotation.y), cosine = Math.cos(rotation.y);
      bodycamSmear({ yaw: rotation.y - yaw, pitch: pitch - rotation.x, roll: rotation.z - roll,
        x: cosine * travel.x - sine * travel.z, y: travel.y,
        z: sine * travel.x + cosine * travel.z, kick: clamp((kick - previousKick) * 5, -1, 1),
        sprint, ads, aspect: camera.aspect, dt, motion }, smear.value);
      focus.value = active ? adsDepthStrength(ads) : 0;
      previous.copy(camera.position);
      yaw = rotation.y;
      pitch = rotation.x;
      roll = rotation.z;
      previousKick = kick;
      const flashFrame = flash;
      flash = false;
      return flashFrame;
    },
    stats() { return { adsAlpha: ads, adsDepthStrength: focus.value, smear: smear.value.toArray() }; },
    dispose() {
      if (rig.update === observePose) rig.update = updateRig;
      if (rig.shoot === observeShot) rig.shoot = shootRig;
    },
  };
}

// Resample the existing HDR targets. A uniform branch skips every extra tap
// at rest and there is no velocity texture, history buffer or full-screen pass.
export function filterBodycam(camera, {
  color, front, depth, uv, center, radius, aspect, optics, background, hands, worldTransmission, air,
}) {
  const { Fn, If, dot, float, mix, perspectiveDepthToViewZ, smoothstep, uniform, vec2, vec3 } = TSL;
  const near = uniform(camera.near), far = uniform(camera.far);
  const screenCenter = vec2(.5);
  return Fn(() => {
    const world = background.toVar();
    const foreground = hands.toVar();
    const { smear, focus } = optics;
    If(dot(smear, smear).greaterThan(.00000001), () => {
      const tangential = vec2(center.y.div(aspect), center.x.mul(aspect).negate()).mul(smear.w);
      const shift = smear.xy.add(center.mul(smear.z)).add(tangential).toVar();
      const filtered = world.mul(.26).toVar();
      for (const [distance, weight] of [[.17, .17], [.34, .13], [.50, .07]]) {
        const offset = shift.mul(distance);
        filtered.addAssign(color.sample(uv.sub(offset).clamp(0, 1)).level(0).rgb
          .add(color.sample(uv.add(offset).clamp(0, 1)).level(0).rgb).mul(weight));
      }
      world.assign(filtered);
      const carry = focus.mul(-.85).add(1).mul(.20);
      const slack = shift.mul(.25);
      foreground.assign(mix(foreground, front.sample(uv.sub(slack).clamp(0, 1)).level(0)
        .add(front.sample(uv.add(slack).clamp(0, 1)).level(0)).mul(.5), carry));
    });
    If(focus.greaterThan(.001), () => {
      const metersAt = at => perspectiveDepthToViewZ(depth.sample(at).level(0).r, near, far).negate();
      const meters = metersAt(uv).toVar();
      const target = metersAt(screenCenter).clamp(2.4, 32).toVar();
      const peripheral = smoothstep(.13, .66, radius).mul(focus).toVar();
      const nearBlur = smoothstep(.43, 1.24, meters).oneMinus();
      const farBlur = smoothstep(target.mul(1.12).add(4.8), target.mul(1.48).add(11), meters);
      const amount = peripheral.mul(nearBlur.max(farBlur)).toVar();
      If(amount.greaterThan(.018), () => {
        const step = vec2(.0021, .0034).mul(amount.mul(.55).add(.45));
        const filtered = vec3(0).toVar();
        const total = float(0).toVar();
        for (const [x, y] of [[1, .60], [-.68, 1], [-1, -.60], [.68, -1]]) {
          const tap = uv.add(step.mul(vec2(x, y))).clamp(0, 1).toVar();
          const weight = smoothstep(meters.mul(.012).add(.055), meters.mul(.07).add(.28),
            metersAt(tap).sub(meters).abs()).oneMinus().toVar();
          filtered.addAssign(color.sample(tap).level(0).rgb.mul(weight));
          total.addAssign(weight);
        }
        world.assign(mix(world, filtered.add(world).div(total.add(1)), amount.mul(.77)));
      });
      If(peripheral.greaterThan(.015), () => {
        const step = vec2(.0022, .0035).mul(peripheral);
        foreground.assign(mix(foreground, front.sample(uv.add(step)).level(0)
          .add(front.sample(uv.sub(step)).level(0)).mul(.5), peripheral.mul(.54)));
      });
    });
    return world.mul(worldTransmission).add(air).mul(foreground.a.oneMinus()).add(foreground.rgb);
  })();
}
