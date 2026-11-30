// The rod spans the inside faces of the two eastern shed columns at z=4.
export const YARD_ALARM = Object.freeze({
  x: 108, z: 4, xMin: 104.16, xMax: 111.84, top: 3.68, bottom: 1.28, delay: 1.75,
});

export function crossYardChain(fromX, fromZ, player) {
  if (!player.hp || player.crouch) return null;
  // Coming up directly beneath the links can brush them even with no movement.
  if (Math.abs(player.z - YARD_ALARM.z) <= .075 &&
      player.x >= YARD_ALARM.xMin && player.x <= YARD_ALARM.xMax) {
    const side = Math.sign(player.z - fromZ) || Math.sign(player.z - YARD_ALARM.z) || 1;
    return {x:player.x,side,by:player.id};
  }
  if (fromZ === player.z) return null;
  const t = (YARD_ALARM.z - fromZ) / (player.z - fromZ);
  if (t <= 0 || t > 1) return null;
  const x = fromX + t * (player.x - fromX);
  return x >= YARD_ALARM.xMin && x <= YARD_ALARM.xMax
    ? {x, side: Math.sign(player.z - fromZ), by: player.id} : null;
}
