import { NodeMaterial, QuadMesh, RenderTarget, TSL } from "three/webgpu";

const width = 16, height = 12;
const logFloor = -10, logSpan = 14;
const referenceLuma = .1385;
const fastInterval = 42, regularInterval = 125;
const cellSamples = 7;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// Meter a broad central region and the area of hot highlights. The logarithmic
// average retains texture in low light without letting one specular pixel pump gain.
export function exposureTarget(pixels) {
  if (pixels.length !== width * height * 4) return;
  let logSum = 0, highlights = 0, weightSum = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const radius = ((x + .5) / width - .5) ** 2 + ((y + .5) / height - .5) ** 2;
      const weight = Math.exp(-9 * radius);
      logSum += (logFloor + logSpan * pixels[at] / 255) * weight;
      highlights += pixels[at + 1] / 255 * weight;
      weightSum += weight;
    }
  }
  const average = 2 ** (logSum / weightSum);
  const brightArea = highlights / weightSum;
  const highlightGuard = Math.sqrt(Math.max(0, brightArea - .020));
  return clamp((referenceLuma / Math.max(.012, average)) ** .39 / (1 + 2.9 * highlightGuard), .43, 1.85);
}

export function adaptBodycamGain(current, target, dt) {
  const rate = target < current ? 6.5 : 1.15;
  return current + (target - current) * -Math.expm1(-rate * Math.max(0, dt));
}

// Automatic exposure maps to the gain-dependent sensor noise floor.
// A muzzle flash uses the separate shot-exposure gate and never changes ISO.
export function sensorIsoForGain(gain) {
  const headroom = clamp((gain - .43) / (1.85 - .43), 0, 1);
  return 100 * 2 ** (6 * headroom);
}

export function createExposureMeter(renderer, worldTexture) {
  const { dot, screenUV, texture, vec2, vec3, vec4 } = TSL;
  const target = new RenderTarget(width, height, { depthBuffer: false });
  const material = new NodeMaterial({ depthTest: false, depthWrite: false, toneMapped: false });
  const image = texture(worldTexture);
  // Integrate each meter cell over its footprint so a moving hotspot or
  // occlusion edge cannot switch a whole cell in a single point sample.
  let moments = vec2(0);
  const radius = (cellSamples - 1) / 2;
  for (let y = -radius; y <= radius; y++) {
    for (let x = -radius; x <= radius; x++) {
      const color = image.sample(screenUV.add(vec2(x / (cellSamples * width), y / (cellSamples * height)))).rgb;
      const luma = dot(color.max(0), vec3(.2126, .7152, .0722));
      const peak = color.r.max(color.g).max(color.b);
      const average = luma.max(2 ** logFloor).log2().sub(logFloor).div(logSpan).saturate();
      moments = moments.add(vec2(average, peak.smoothstep(.48, 2.3)));
    }
  }
  material.fragmentNode = vec4(moments.div(cellSamples ** 2), 0, 1);
  const quad = new QuadMesh(material);
  let next = 0, pending = false, unavailable = false, disposed = false;
  let desired, samples = 0, lastSample, fastUntil = 0;

  return {
    sample(now) {
      if (pending || unavailable || disposed || now < next) return;
      // Carry fractional display slots during fast metering without issuing
      // catch-up reads after a slow callback.
      next = now < fastUntil ? Math.max(next, now - 16) + fastInterval : now + regularInterval;
      const previous = renderer.getRenderTarget();
      const face = renderer.getActiveCubeFace(), level = renderer.getActiveMipmapLevel();
      try {
        renderer.setRenderTarget(target);
        quad.render(renderer);
      } finally {
        renderer.setRenderTarget(previous, face, level);
      }
      pending = true;
      renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height).then(pixels => {
        if (!disposed) {
          const measured = exposureTarget(pixels);
          if (measured !== undefined) {
            if (desired !== undefined && Math.abs(measured - desired) > .045) {
              fastUntil = Math.max(fastUntil, now + 240);
              next = Math.min(next, now + fastInterval);
            }
            desired = measured;
            samples++;
            lastSample = now;
          }
        }
      }).catch(() => {
        unavailable = true;
      }).finally(() => {
        pending = false;
        if (disposed) target.dispose();
      });
    },
    powerChanged(now) {
      // Begin on the first fast interval after the power edge.
      next = now + fastInterval;
      fastUntil = now + 1050;
    },
    isFast(now) { return now < fastUntil; },
    desired(now, baseline) {
      return lastSample !== undefined && now - lastSample < 800 ? desired : baseline;
    },
    stats() { return { exposureSamples: samples, meterTarget: desired ?? null, exposureReadback: !unavailable }; },
    dispose() {
      disposed = true;
      material.dispose();
      if (!pending) target.dispose();
    },
  };
}
