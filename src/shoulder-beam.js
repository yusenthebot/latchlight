import { reflectorLevel } from "./flashlight-cookie.js";

export const lampRange = 14;
export const lampAngle = 0.36;
export const shoulderOptics = Object.freeze({
  core: .135, halo: .27, cutoff: .39, candela: 112, near: .86, color: 0xe7f0ff,
});

// Dust uses the radial envelope of the projected surface beam.
export function shoulderBeamLevel(cosine) {
  if (cosine >= 1) return 1;
  if (cosine <= Math.cos(shoulderOptics.cutoff)) return 0;
  const radius = Math.sqrt(1 - cosine * cosine) / (cosine * Math.tan(shoulderOptics.cutoff));
  return reflectorLevel(radius);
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
