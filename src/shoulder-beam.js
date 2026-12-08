// Shared by the visible light and the host's check for illumination.
export const lampRange = 14;
export const lampAngle = 0.36;
export const shoulderOptics = Object.freeze({
  core: .135, halo: .27, cutoff: .39, candela: 124, near: .17, color: 0xe7f0ff,
});

// Smooth, compact spill outside a Gaussian central reflector. Both lobes use
// one shadow map, so a railing can't occlude one lobe and leak the other.
export function shoulderBeamLevel(cosine) {
  const {core, halo, cutoff} = shoulderOptics;
  const coreWeight = Math.exp((cosine - 1) / (1 - Math.cos(core)));
  const haloWeight = Math.exp((cosine - 1) / (1 - Math.cos(halo)));
  const edge = Math.max(0, Math.min(1, (cosine - Math.cos(cutoff)) / (Math.cos(halo) - Math.cos(cutoff))));
  return (.77 * coreWeight + .23 * haloWeight) * edge * edge * (3 - 2 * edge);
}

export function shoulderReturnEnergy(distance, albedo, incidence) {
  if (!Number.isFinite(distance) || distance <= 0) return 0;
  return .46 * Math.max(0, Math.min(1, albedo)) * Math.max(0, Math.min(1, incidence))
    / (1 + 1.8 * distance * distance);
}

export function setShoulderOrigin(out, x, eyeY, z, yaw) {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  return out.set(x + 0.14 * cos - 0.19 * sin, eyeY - 0.17, z - 0.14 * sin - 0.19 * cos);
}

export function setBeamDirection(out, yaw, pitch) {
  const spread = Math.cos(pitch);
  return out.set(-Math.sin(yaw) * spread, Math.sin(pitch), -Math.cos(yaw) * spread);
}
