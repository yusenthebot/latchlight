const PROFILES = {
  corridor: { rt60: .58, dark: .44, send: .46, taps: [[.010, .24], [.024, -.16], [.037, .20], [.055, -.085]] },
  stairwell: { rt60: 1.26, dark: .62, send: .61, taps: [[.016, .23], [.032, -.14], [.061, .21], [.091, .105]] },
  "side-room": { rt60: .34, dark: .78, send: .41, taps: [[.008, .14], [.018, -.10], [.029, .071], [.047, -.048]] },
};

// Short image-source taps lead into stereo diffuse decay. Decay constants
// describe -60 dB pressure times. Profile gains are game mix targets.
export function indoorImpulse(ctx, zone) {
  const { rt60, dark, taps } = PROFILES[zone];
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(2, Math.ceil(rate * (rt60 + .035)), rate);
  for (let channel = 0; channel < 2; channel++) {
    const pcm = buffer.getChannelData(channel);
    let state = 519007 + 91531 * channel, low = 0;
    const onset = (.023 + channel * .002) * rate;
    for (let i = Math.ceil(onset); i < pcm.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const noise = state / 2147483648 - 1;
      low += .14 * (noise - low);
      const t = (i - onset) / rate;
      const tail = Math.pow(10, -3 * t / rt60);
      const bright = (noise - low) * (1 - dark) * Math.exp(-8 * t);
      pcm[i] = (low + bright) * tail * Math.min(1, t * 80) * .013 * Math.sqrt(48000 / rate);
    }
    for (const [time, gain] of taps) {
      const i = Math.round((time + channel * Math.sin(time * 315) * .0022) * rate);
      pcm[i] += gain;
      pcm[i + 1] += gain * dark * .42;
    }
  }
  return buffer;
}

export function createIndoorReturns(ctx, input, output) {
  return Object.fromEntries(Object.entries(PROFILES).map(([zone, { send }]) => {
    const control = ctx.createGain(), convolver = ctx.createConvolver();
    control.gain.value = 0;
    convolver.normalize = false;
    convolver.buffer = indoorImpulse(ctx, zone);
    input.connect(control).connect(convolver).connect(output);
    return [zone, { control, send }];
  }));
}
