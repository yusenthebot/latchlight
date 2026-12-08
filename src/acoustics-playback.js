function filter(ctx, type, hz, q = .707) {
  const node = ctx.createBiquadFilter();
  node.type = type;
  node.frequency.value = hz;
  node.Q.value = q;
  return node;
}

function parameter(param, value, time) {
  if (time === undefined) param.value = value;
  else param.setTargetAtTime(value, time, .022);
}

export function orientListener(listener, { x, y, z }, yaw, pitch, roll) {
  const sy = Math.sin(yaw), cy = Math.cos(yaw);
  const sp = Math.sin(pitch), cp = Math.cos(pitch);
  const sr = Math.sin(roll), cr = Math.cos(roll);
  const forward = [-sy * cp, sp, -cy * cp];
  const up = [sy * sp * cr - cy * sr, cp * cr, cy * sp * cr + sy * sr];
  if (listener.positionX) {
    [listener.positionX.value, listener.positionY.value, listener.positionZ.value] = [x, y, z];
    [listener.forwardX.value, listener.forwardY.value, listener.forwardZ.value] = forward;
    [listener.upX.value, listener.upY.value, listener.upZ.value] = up;
  } else {
    listener.setPosition(x, y, z);
    listener.setOrientation(...forward, ...up);
  }
}

export function spatialPath(ctx, source, initial, roomInput) {
  const panner = ctx.createPanner();
  panner.panningModel = "HRTF";
  // The shared route already accounts for distance and transmission.
  panner.rolloffFactor = 0;
  const low = filter(ctx, "lowpass", 20000), steep = filter(ctx, "lowpass", 20000);
  source.connect(low).connect(steep).connect(panner);
  const delay = ctx.createDelay(.13), reflection = filter(ctx, "lowpass", 2900);
  const reflectionGain = ctx.createGain();
  steep.connect(delay).connect(reflection).connect(reflectionGain).connect(panner);
  const modes = [76, 211].map(hz => {
    const band = filter(ctx, "bandpass", hz), level = ctx.createGain();
    low.connect(band).connect(level).connect(panner);
    return { band, level };
  });
  const reverb = ctx.createGain();
  const nodes = [panner, low, steep, delay, reflection, reflectionGain, reverb,
    ...modes.flatMap(({ band, level }) => [band, level])];
  function update(mix, now) {
    const point = mix.position;
    if (panner.positionX) {
      parameter(panner.positionX, point.x, now);
      parameter(panner.positionY, point.y, now);
      parameter(panner.positionZ, point.z, now);
    } else {
      panner.setPosition(point.x, point.y, point.z);
    }
    const cutoff = Math.min(ctx.sampleRate * .46, mix.cutoff || 20000);
    parameter(low.frequency, cutoff, now);
    const steepCutoff = Math.max(cutoff * 1.17, cutoff * cutoff / 780);
    parameter(steep.frequency, Math.min(ctx.sampleRate * .46, steepCutoff), now);
    const early = mix.early;
    parameter(delay.delayTime, Math.min(.12, early?.delay ?? .021), now);
    parameter(reflection.frequency, early?.cutoff ?? 2900, now);
    parameter(reflectionGain.gain, early?.gain ?? 0, now);
    for (const [i, { band, level }] of modes.entries()) {
      const mode = mix.modes?.[i];
      if (mode) {
        parameter(band.frequency, mode.hz, now);
        parameter(band.Q, mode.q, now);
      }
      parameter(level.gain, mode?.gain ?? 0, now);
    }
    parameter(reverb.gain, mix.reverb ?? .32, now);
  }
  update(initial);
  return {
    connect(dry) {
      panner.connect(dry);
      if (roomInput) dry.connect(reverb).connect(roomInput);
    },
    update,
    disconnect() { for (const node of nodes) node.disconnect(); },
  };
}

export function bodycamPresence(ctx, field, output) {
  const presence = filter(ctx, "highshelf", 2400);
  presence.gain.value = 0;
  const pad = ctx.createGain(), limiter = ctx.createWaveShaper(), trim = ctx.createGain();
  pad.gain.value = .5;
  trim.gain.value = 1.36;
  limiter.oversample = "2x";
  limiter.curve = Float32Array.from({ length: 2049 }, (_, i) => {
    const x = i / 512 - 2;
    const over = Math.max(0, Math.abs(x) - .72);
    return Math.sign(x) * (Math.min(Math.abs(x), .72) + over / (1 + 2.2 * over)) / 1.36;
  });
  field.connect(presence).connect(pad).connect(limiter).connect(trim).connect(output);
  return presence;
}

export function ballastLoop(ctx) {
  const rate = ctx.sampleRate, seconds = 4;
  const clip = ctx.createBuffer(1, seconds * rate, rate), pcm = clip.getChannelData(0);
  // Periodic mains hum with asymmetric transformer rattle. The four-second
  // modulation returns to the same phase at the buffer seam.
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate, phase = 2 * Math.PI * t, mains = phase * 50;
    const rattle = Math.sin(mains * 6 + .3 * Math.sin(phase * .75)) * .07
      + Math.sin(mains * 9 + .2 * Math.sin(phase * 1.75)) * .035;
    pcm[i] = (.33 * Math.sin(mains * 2) + .16 * Math.sin(mains + .7)
      + .09 * Math.sin(mains * 4 + 1.2) + rattle) * (.88 + .12 * Math.sin(phase * 1.25));
  }
  return clip;
}
