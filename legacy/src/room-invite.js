import { copy as setCopy } from "./locale.js";
export function isRoomHost() {
  return ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
}
export function showInvitation(mode, initialUrls) {
  const panel = document.getElementById("room-invite");
  const address = panel.querySelector("input");
  const copy = panel.querySelector("button");
  const choices = panel.querySelector("select");
  const details = panel.querySelector("details");
  const refresh = panel.querySelector("#refresh-invite");
  const note = panel.querySelector("#invite-note");
  const hostView = isRoomHost();
  const inLobby = mode === "menu";
  let lastOptions, issued = 0, applied = 0, pending = 0, copying = false;
  const begin = () => ++issued;
  const roomPath = "/?" + mode + "=1";
  if (inLobby) {
    setCopy(panel.querySelector("label"), "搭档在另一台电脑打开大厅地址", "Open this lobby address on your partner’s computer");
  } else if (hostView) setCopy(document.getElementById("description"), "正在载入断电厂区。可以先复制下方地址，让搭档同时载入。", "Loading the factory. Share the address below so your partner can load it too.");

  function select(value) {
    address.value = value;
    copy.disabled = !value || copying;
    setCopy(copy, "复制", "Copy");
    setCopy(address, value ? "" : "等待局域网连接", value ? "" : "Waiting for a network connection", "placeholder");
  }

  function update(urls, revision = begin()) {
    if (revision < applied) return false;
    applied = revision;
    const unknown = !Array.isArray(urls);
    const sources = unknown ? [] : hostView ? urls : [location.origin];
    const links = new Set();
    for (const base of sources) {
      try {
        const url = new URL(base);
        if (hostView && (url.protocol !== "http:" || url.username || url.password ||
            url.port !== location.port || url.pathname !== "/" || url.hash ||
            !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(url.hostname) ||
            !/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname))) continue;
        links.add(new URL(roomPath, url).href);
      } catch { /* Ignore a bad interface independently of other links. */ }
    }
    const signature = unknown ? null : JSON.stringify([...links]);
    if (signature === lastOptions) return true;
    lastOptions = signature;
    const options = [...links].map(href => new Option(new URL(href).host, href));
    const previous = address.value;
    choices.replaceChildren(...options);
    if (options.some(o => o.value === previous)) choices.value = previous;
    select(choices.value);
    panel.querySelector("#network-choice").hidden = options.length < 2;
    if (!options.length) details.open = true;
    if (unknown) {
      setCopy(note, "暂时读不到房主地址，正在重试。", "The host address is unavailable. Retrying…");
      return true;
    }
    setCopy(note, options.length ? "" : "尚未找到局域网地址。请先连上 Wi-Fi 或网线。", options.length ? "" : "No local address found. Connect to Wi-Fi or Ethernet.");
    return true;
  }

  async function reload(manual) {
    const revision = begin();
    pending++;
    refresh.disabled = true;
    try {
      const response = await fetch("/room-info", {cache:"no-store",signal:AbortSignal.timeout(4000)});
      if (!response.ok) throw Error("room-info " + response.status);
      const current = update((await response.json()).urls, revision);
      if (current && manual && address.value) setCopy(note, "地址已刷新。", "Address refreshed.");
    } catch {
      if (update(null, revision)) {
        details.open = true;
        setCopy(note, "未能刷新邀请地址，请检查房主连接后重试。", "Could not refresh the address. Check the host connection and try again.");
      }
      return false;
    } finally {
      refresh.disabled = --pending > 0;
    }
    return Boolean(address.value);
  }

  choices.onchange = () => { select(choices.value); setCopy(note, "", ""); };
  refresh.onclick = () => reload(true);
  copy.onclick = async () => {
    const value = address.value;
    if (!value || copying) return;
    copying = true;
    copy.disabled = true;
    address.select();
    async function verifiedAddress() {
      if (!(await reload(false)) || address.value !== value) {
        if (address.value && address.value !== value)
          setCopy(note, "地址已改变，请确认新地址后重新复制。", "The address changed. Check the new address and copy it again.");
        throw Error("The selected address is no longer current");
      }
      return value;
    }
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem === "function") {
        // Start the write during the click, including on browsers that require
        // transient activation. The payload only resolves after verification.
        const data = verifiedAddress().then(text => new Blob([text], {type:"text/plain"}));
        // A denied write may settle before the network response.
        data.catch(() => {});
        await navigator.clipboard.write([new ClipboardItem({"text/plain":data})]);
      } else {
        await verifiedAddress();
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
        else if (!document.execCommand("copy")) throw Error("copy");
      }
      if (address.value === value) setCopy(copy, "已复制", "Copied");
    } catch {
      if (address.value === value) setCopy(copy, "请手动复制", "Copy the selected address");
    } finally {
      copying = false;
      copy.disabled = !address.value;
    }
  };

  select("");
  panel.hidden = false;
  if (Array.isArray(initialUrls)) update(initialUrls);
  else if (!inLobby) void reload(false); // Returning seats bypass the occupancy check.
  return {begin,update};
}
