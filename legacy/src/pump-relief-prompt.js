import { PUMP_ROOM } from "./annex.js";
import { atPumpCabinet, atPumpValve } from "./pump-relief.js";

export function pumpReliefPrompt(pump, player) {
  if (!pump || player.z < PUMP_ROOM.front || player.z > PUMP_ROOM.rear ||
      player.x < PUMP_ROOM.left || player.x > PUMP_ROOM.right) return "";
  if (pump.hitMask & (1 << player.id)) return "被喷雾逼退 · 松开 E 再试";
  if ((pump.phase === "quiet" || pump.phase === "held") && pump.claimedBy != null && atPumpCabinet(player))
    return pump.claimedBy === player.id ? "你取走了修补包" : "搭档取走了修补包";
  if (pump.holder === player.id) return "保持按住 E · 搭档可以进后排";
  if (atPumpValve(player))
    return "按住 E 压住回流手柄 · 后排停止喷雾";
  if (pump.phase === "spray") return "回水管正在喷雾 · 退到机组侧面";
  if (pump.phase === "warning") return "表针升高 · 后排即将喷雾";
  if (pump.claimedBy != null) return "";
  if (atPumpCabinet(player) && pump.taker != null && pump.taker !== player.id)
    return "搭档正在取修补包";
  if (atPumpCabinet(player))
    return "按住 E 从柜中取修补包　" + Math.round(pump.progress * 100) + "%";
  if (pump.holder != null) return "搭档正压住手柄 · 去后墙取修补包";
  return "后墙有修补包 · 留意表针或请搭档压住手柄";
}
