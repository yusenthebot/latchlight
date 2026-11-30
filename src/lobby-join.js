import { copy } from "./locale.js";

export function guestJoinMode(info, restoringSeat = false) {
  if (!info || restoringSeat) return null;
  const { occupied, reconnect, companion } = info;
  const validCount = count => [0, 1, 2].includes(count);
  if (!validCount(occupied?.coop) || !validCount(occupied?.duel)) return null;
  if (reconnect !== null && (![1,2].includes(reconnect?.count) || reconnect.count > occupied.coop ||
      !Number.isInteger(reconnect.seconds) || reconnect.seconds < 0)) return null;
  if (companion !== null && (![0,1].includes(companion) || occupied.coop !== 1)) return null;
  const coop = occupied.coop === 1 && reconnect === null;
  const duel = occupied.duel === 1;
  if (coop === duel) return null;
  return coop ? "coop" : "duel";
}

export function bindGuestJoin(foyer) {
  const detail = foyer.querySelector("#foyer-detail");
  detail.setAttribute("role", "status");
  const action = foyer.ownerDocument.createElement("span");
  action.id = "guest-join-action";
  let previous, button;

  function render(info, restoringSeat = false) {
    const mode = guestJoinMode(info, restoringSeat);
    const state = mode === "coop" && info.companion !== null ? "partner" : mode;
    if (state === previous) return;
    previous = state;
    if (button) {
      button.removeAttribute("data-guest-join");
      button.setAttribute("aria-describedby", button.querySelector("[data-seats]").id);
      action.remove();
      button = null;
    }
    if (!mode) {
      copy(detail, "局域网大厅 · 查看席位，选择模式。", "LAN lobby · Check the seats and choose a mode.");
      return;
    }
    button = foyer.querySelector('[data-mode-link="' + mode + '"]');
    const seats = button.querySelector("[data-seats]");
    button.dataset.guestJoin = "";
    button.insertBefore(action, seats);
    copy(action, "选择此模式，再点「进入房间」加入。", "Choose this mode, then select Join room.");
    button.setAttribute("aria-describedby", seats.id + " " + action.id);
    if (state === "partner")
      copy(detail, "一名玩家正与电脑搭档进行合作战役。你可以接替电脑搭档。", "One player is in the co-op campaign with an AI partner. You can take the AI’s place.");
    else if (mode === "coop")
      copy(detail, "一名玩家正在双人合作战役中等搭档。", "One player is waiting for a partner in the co-op campaign.");
    else copy(detail, "一名玩家正在双人对战中等对手。", "One player is waiting for an opponent in Versus.");
  }
  render(null);
  return render;
}
