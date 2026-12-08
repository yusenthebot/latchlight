// The three ticket presses sit on the west wall of receiving. Their operating positions face the aisle.
import { relayNear } from "./chapter.js";
export const ticketPresses = [-10.85, -12.55, -14.25].map((z, i) => ({
  x: 6.92,
  z,
  code: "0" + (i + 1),
}));
export const pressTime = 0.85;
export const pressAt = (player) =>
  ticketPresses.findIndex((press) => relayNear(player, press, 0.83));
export function newDispatch(epoch) {
  return {
    manifest: epoch % ticketPresses.length,
    posted: null,
    operator: null,
    seat: null,
    press: null,
    elapsed: 0,
  };
}
export function assignedPress(state, seat) {
  const ticket = state?.cargo?.dispatch;
  if (state?.stage !== "recover" || !ticket || ticket.posted !== null ||
      !Number.isInteger(seat) || ticket.operator !== seat) return null;
  return ticketPresses[ticket.manifest];
}
export function pressHint(ticket, index, seat) {
  if (index < 0 || !ticket) return "";
  if (ticket.posted !== null)
    return ticket.posted === ticket.manifest ? "已销单 · 可静音取箱" : "票号不符 · 提箱会响铃";
  const code = ticketPresses[index].code;
  const progress = ticket.press === index ? Math.round(ticket.elapsed / pressTime * 100) : 0;
  if (ticket.operator === seat && index !== ticket.manifest) {
    if (progress) return ticket.seat === seat
      ? "正在压错票 " + progress + "% · 松开 E 取消"
      : "搭档正在压错票 " + progress + "%";
    return "此台 " + code + " 号 · 压下会错票，请去 " + ticketPresses[ticket.manifest].code + " 号台";
  }
  return "按住 E 压下 " + code + " 号存根　" + progress + "%";
}
export function releasePress(ticket) {
  if (!ticket) return;
  ticket.seat = ticket.press = null;
  ticket.elapsed = 0;
}
export function advancePress(ticket, players, eligible, dt) {
  if (ticket.posted !== null) return;
  let chosen = null,
    index = -1;
  for (const p of players) {
    if (!eligible.has(p.id)) continue;
    const spot = pressAt(p);
    if (spot >= 0 && (chosen === null || ticket.seat === p.id)) {
      chosen = p;
      index = spot;
    }
  }
  if (!chosen) {
    releasePress(ticket);
    return;
  }
  if (ticket.seat !== chosen.id || ticket.press !== index) ticket.elapsed = 0;
  ticket.seat = chosen.id;
  ticket.press = index;
  ticket.elapsed += dt;
  if (ticket.elapsed >= pressTime) {
    ticket.posted = index;
    ticket.operator = null;
    chosen.useLatch = true;
    releasePress(ticket);
  }
}
