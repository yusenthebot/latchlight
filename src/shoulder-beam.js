// Shared by the visible light and the host's check for illumination.
export const lampRange = 14;
export const lampAngle = 0.36;

export function setShoulderOrigin(out, x, eyeY, z, yaw) {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  return out.set(x + 0.14 * cos - 0.19 * sin, eyeY - 0.17, z - 0.14 * sin - 0.19 * cos);
}

export function setBeamDirection(out, yaw, pitch) {
  const spread = Math.cos(pitch);
  return out.set(-Math.sin(yaw) * spread, Math.sin(pitch), -Math.cos(yaw) * spread);
}
