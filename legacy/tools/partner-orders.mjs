import { canOrderPartner } from "../src/partner-order.js";

export function activePartnerHold(game, bot, connected = true) {
  if (!bot?.partnerHold) return null;
  const human = game.players.get(1 - bot.id);
  if (!connected || game.players.get(bot.id) !== bot || bot.partnerHold.epoch !== game.epoch ||
      !canOrderPartner(game, human, bot)) bot.partnerHold = null;
  return bot.partnerHold;
}

export function orderPartner(game, human, bot, message) {
  if (!bot || game.players.get(bot.id) !== bot || game.players.get(1 - bot.id) !== human ||
      message.companion !== bot.id || message.targetLife !== bot.life ||
      message.life !== human.life || message.epoch !== game.epoch ||
      (message.hold !== undefined && typeof message.hold !== "boolean") || !Number.isSafeInteger(message.seq) ||
      message.seq <= human.seq || !canOrderPartner(game, human, bot)) return false;
  human.seq = message.seq;
  const hold = message.hold ?? !activePartnerHold(game, bot);
  if (hold) bot.partnerHold ??= { x: bot.x, z: bot.z, at: game.now, epoch: game.epoch };
  else bot.partnerHold = null;
  return true;
}
