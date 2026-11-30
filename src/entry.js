import { bindLanguage, copy } from "./locale.js";
import { showStartupFailure } from "./startup.js";
import { bindQuality, qualityUrl } from "./quality.js";
import { bindCameraPreferences } from "./camera-preferences.js";
bindLanguage();
bindCameraPreferences();
bindQuality(document.querySelector("#quality"));
const query = new URLSearchParams(location.search);
const mode = query.has("coop") ? "coop" : query.has("duel") ? "duel" : null;
const menu = !mode && query.has("menu");
const $ = (selector) => document.querySelector(selector);
const names = { coop: "双人合作战役", duel: "双人对战" };
const englishNames = { coop: "Co-op Campaign", duel: "Versus" };
let updateBrief, updateMenuInvite, updateGuestJoin;
let timer,
  checking = false,
  entered = false;
function openMode(target) {
  const url = new URL(location.href);
  url.search = "?" + target + "=1";
  location.assign(qualityUrl(url));
}
if (menu) {
  $("#foyer").hidden = false;
  const brief = await import("./campaign-brief.js");
  updateBrief = brief.updateCampaignBrief;
  const {isRoomHost, showInvitation} = await import("./room-invite.js");
  if (isRoomHost()) {
    $("#foyer-invite").append($("#room-invite"));
    updateMenuInvite = showInvitation("menu");
  } else {
    const {bindGuestJoin} = await import("./lobby-join.js");
    updateGuestJoin = bindGuestJoin($("#foyer"));
  }
  let pending;
  try { pending = sessionStorage.getItem("latchlight-squad-leave"); } catch { /* Storage is optional. */ }
  if (pending) {
    const { pendingExit } = await import("./seat-exit.js");
    const url = new URL("/coop", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    pendingExit(url.href);
  }
}
function hasSeatWork(includeExit = false) {
  try {
    return !!(
      JSON.parse(sessionStorage.getItem("latchlight-squad-seat"))?.token ||
      (includeExit && JSON.parse(sessionStorage.getItem("latchlight-squad-leave"))?.until > Date.now())
    );
  } catch {
    return false;
  }
}
async function loadRoom(urls, chapter = 1) {
  entered = true;
  let preparation, closeLoading;
  clearTimeout(timer);
  document.documentElement.dataset.sceneFont = "";
  $("#foyer").remove();
  for (const id of ["coop-entry", "lan-entry", "controls", "sound"])
    document.getElementById(id).hidden = true;
  copy($("#title"), names[mode], englishNames[mode]);
  copy($("#description"), "正在载入断电厂区的场景与声音。", "Loading the factory and its soundscape.");
  try {
    const { showInvitation } = await import("./room-invite.js");
    showInvitation(mode, urls);
    const [loading, { roomArrival }] = await Promise.all([
      import("./room-loading.js"), import("./arrival-presence.js"),
    ]);
    preparation = roomArrival;
    closeLoading = loading.endRoomLoading;
    loading.beginRoomLoading(chapter, mode);
    if (!hasSeatWork(true) || mode === "duel") roomArrival.begin(mode);
    await import("./duel.js");
  } catch (error) {
    preparation?.finish();
    closeLoading?.();
    showStartupFailure("files", error);
  }
}
async function check() {
  if (checking || entered) return;
  clearTimeout(timer);
  checking = true;
  const inviteRevision = updateMenuInvite?.begin();
  try {
    const response = await fetch("/room-info", {
      cache: "no-store",
      signal: AbortSignal.timeout(3200),
    });
    if (!response.ok) throw Error("room-info " + response.status);
    const { occupied, reconnect, companion, urls, campaignBrief, campaignStage } = await response.json();
    if (menu) {
      updateBrief(campaignBrief ?? null, Boolean(reconnect), campaignStage);
      updateGuestJoin?.(document.hidden ? null : {occupied, reconnect, companion}, hasSeatWork(true));
      updateMenuInvite?.update(urls, inviteRevision);
      for (const key of ["coop", "duel"]) {
        const count = occupied?.[key];
        const seats = $('[data-seats="' + key + '"]');
        if (key === "coop" && reconnect) copy(seats, hasSeatWork() ? "尝试恢复我的席位" : "等待原队员重连", hasSeatWork() ? "Rejoin my seat" : "Waiting for a player to reconnect");
        else if (key === "coop" && Number.isInteger(companion)) copy(seats, "1 / 2 · 可接替电脑搭档", "1 / 2 · Join in place of the AI partner");
        else if (count === 2) copy(seats, "席位已满", "Room full");
        else copy(seats, count === 1 ? "1 / 2 · 等待搭档" : count === 0 ? "0 / 2" : "", count === 1 ? "1 / 2 · Waiting for a partner" : count === 0 ? "0 / 2" : "");
      }
      copy($("#foyer-status"), "", "");
    } else if (!(mode === "coop" && reconnect) && (occupied?.[mode] !== 2 || (mode === "coop" && Number.isInteger(companion)))) {
      await loadRoom(urls, campaignBrief?.liveChapter ?? campaignBrief?.savedChapter ?? 1);
    } else {
      const held = mode === "coop" && reconnect;
      copy($("#foyer-title"), held ? "席位为原队员保留" : "房间已满", held ? "Seats reserved" : "Room full");
      copy($("#foyer-detail"), held
        ? "战役已暂停，" + held.count + " 个席位正在保留，剩余约 " + held.seconds + " 秒。如果你刚才掉线，请回到原来的游戏标签页。"
        : names[mode] + "的两个席位均已占用。", held ? `Campaign paused. Reserved seats: ${held.count}. About ${held.seconds} seconds remain. If you disconnected, return to your original tab.` : `Both seats in ${englishNames[mode]} are occupied.`);
      copy($("#foyer-status"), "有空位时会自动载入场景。", "The scene will load automatically when a seat opens.");
    }
  } catch {
    if (!menu) {
      copy($("#foyer-title"), "暂时连不上房主", "Host unreachable");
      copy($("#foyer-detail"), "确认两台电脑在同一局域网，房主的启动窗口仍开着。", "Connect both computers to the same local network and keep the host window open.");
    } else {
      updateBrief(null);
      updateGuestJoin?.(null);
      updateMenuInvite?.update(null, inviteRevision);
      for (const el of document.querySelectorAll("[data-seats]"))
        copy(el, "状态未知", "Status unavailable");
    }
    copy($("#foyer-status"), "正在重试连接房间。", "Retrying the connection…");
  } finally {
    checking = false;
    if (!entered && !document.hidden) timer = setTimeout(check, 3000);
  }
}
if (menu || mode) {
  if (mode === "coop" && hasSeatWork(true)) await loadRoom(undefined, null);
  else {
    $("#foyer").hidden = false;
    $("#foyer-modes").hidden = !menu;
    $("#foyer-recovery").hidden = menu;
    if (!menu) {
      copy($("#foyer-title"), names[mode], englishNames[mode]);
      copy($("#foyer-detail"), "正在检查房间席位。", "Checking seats…");
    }
    for (const button of document.querySelectorAll("[data-mode-link]"))
      button.onclick = () => openMode(button.dataset.modeLink);
    $("#foyer-retry").onclick = check;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        clearTimeout(timer);
        updateGuestJoin?.(null);
      } else check();
    });
    await check();
  }
} else {
  document.documentElement.dataset.sceneFont = "";
  $("#foyer").remove();
  // A solo-only server has no room endpoints. The LAN server hosts all three
  // modes on its own origin, including when its default port is occupied.
  fetch("/health", { cache: "no-store" }).then(response => response.text()).then(build => {
    if (!build.startsWith("latchlight-lan-") || document.body.dataset.mode === "error") return;
    for (const [selector, target] of [["#coop-entry", "coop"], ["#lan-entry", "duel"]]) {
      const button = $(selector);
      button.hidden = false;
      button.onclick = () => openMode(target);
    }
  }).catch(() => { /* The single-player mission can still load. */ });
  await import("./game.js").catch(error => showStartupFailure("files", error));
}
