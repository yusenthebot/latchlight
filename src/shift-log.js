import { packStations } from "./chapter.js";
import { reachable } from "./route.js";

export const logBoard = { x: 5.85, z: -5.97, y: 1.63 };
export const shiftNotes = {
  stores: "备品在收货库推车上，按工号取。",
  bell: "一拉铃，库里的脚步就朝门口来了。",
};
const standingPoint = { x: logBoard.x - 0.36, z: logBoard.z };

export function atShiftLog(p) {
  const dx = logBoard.x - p.x, dz = logBoard.z - p.z;
  const distance = Math.hypot(dx, dz);
  return dx > 0 && distance < 1.55 &&
    -Math.sin(p.yaw) * dx - Math.cos(p.yaw) * dz > distance * 0.72 &&
    reachable(p, standingPoint);
}

export function supplyRoute(state, player) {
  return (state?.logReader != null || state?.cartSighted) && state.chapter === 1 &&
    ["search", "hold", "extract"].includes(state.stage) && !player.collected ? packStations[player.id] : null;
}
