// Fraction of the projected beam radius. The central LED image sits inside
// a reflector trough, a weaker caustic ring and the wide spill.
const reflector = Object.freeze({
  core: .35, spill: .75, trough: .44, troughWidth: .071, ring: .57, ringWidth: .085,
});

export function reflectorLevel(radius) {
  const { core, spill, trough, troughWidth, ring, ringWidth } = reflector;
  const lobe = width => Math.exp(-((radius / width) ** 2));
  const band = (centre, width) => Math.exp(-(((radius - centre) / width) ** 2));
  const rim = Math.max(0, Math.min(1, (1 - radius) / .33));
  const profile = .76 * lobe(core) + .24 * lobe(spill);
  return Math.min(1, (profile * (1 - .31 * band(trough, troughWidth)) + .055 * band(ring, ringWidth))
    * rim * rim * (3 - 2 * rim));
}

// Analytic projection keeps the HDR penumbra smooth and adds no material
// texture bindings. UV is in reflector coordinates with unit outer radius.
export function flashlightCookie(cosine, uv, cutoff, tsl) {
  const { core, spill, trough, troughWidth, ring, ringWidth } = reflector;
  const { dot, float, Fn, If, vec2 } = tsl;
  return Fn(([angleCosine, projection]) => {
    const intensity = float(0).toVar();
    // The relief slightly distorts the rim. Cull beyond its maximum extent
    // before evaluating the reflector, including the area behind the lamp.
    If(angleCosine.greaterThan(Math.cos(cutoff * 1.08)), () => {
      const radius = angleCosine.oneMinus().mul(angleCosine.add(1)).max(0).sqrt()
        .div(angleCosine.mul(Math.tan(cutoff))).toVar();
      const point = projection.clamp(-1, 1).toVar();
      const relief = dot(point, vec2(1.6, -3.1)).sin().mul(.023)
        .add(point.x.mul(point.y).mul(.038)).mul(radius.smoothstep(.08, .45));
      const r = radius.mul(relief.add(1)).toVar();
      const squared = r.mul(r);
      const lobe = width => squared.mul(-1 / (width * width)).exp();
      const band = (centre, width) => {
        const offset = r.sub(centre).div(width);
        return offset.mul(offset).negate().exp();
      };
      const fine = dot(point, vec2(41, 33)).sin().mul(dot(point, vec2(-26, 48)).sin());
      const facets = fine.mul(.037).mul(r.smoothstep(.06, .45)).add(1);
      intensity.assign(lobe(core).mul(.76).add(lobe(spill).mul(.24))
        .mul(band(trough, troughWidth).mul(-.31).add(1)).add(band(ring, ringWidth).mul(.055))
        .mul(r.smoothstep(.67, 1).oneMinus()).mul(facets).saturate());
    });
    return intensity;
  })(cosine, uv);
}
