import { mountBodycamOsd } from "./bodycam-osd.js";
import { copy } from "./locale.js";

// These choices belong to the local player's camera. Personal navigation can
// carry them to the launcher's other port, while room invites use clean URLs.
const storageKey = "latchlight-camera-preferences";
let look = 1;
let motion = "full";
let osd = true;
let freeAim = true;
let hud = false;
export let updateBodycamOsd;

function sensitivity(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return;
  const number = Number(value);
  if (Number.isFinite(number) && number >= .5 && number <= 2)
    return Math.round(number * 20) / 20;
}
function movement(value) {
  if (value === "full" || value === "stable") return value;
}
export const lookScale = () => look;
export const motionScale = () => motion === "stable" ? .22 : 1;
export const freeAimEnabled = () => freeAim && motion !== "stable";
const enabled = value => value === "1" ? true : value === "0" ? false : undefined;

export function cameraUrl(url) {
  const current = new URL(location.href);
  if (current.searchParams.has("osd") || (url.origin !== current.origin && !osd))
    url.searchParams.set("osd", osd ? "1" : "0");
  for (const [key, value, fallback] of [["freeAim", freeAim, true], ["hud", hud, false]]) {
    if (current.searchParams.has(key) || (url.origin !== current.origin && value !== fallback))
      url.searchParams.set(key, value ? "1" : "0");
  }
  if (url.origin !== current.origin || current.searchParams.has("look") || current.searchParams.has("motion")) {
    url.searchParams.set("look", String(look));
    url.searchParams.set("motion", motion);
  }
  return url;
}

export function bindCameraPreferences() {
  const panel = document.getElementById("camera-preferences");
  const slider = document.getElementById("look-scale");
  const value = document.getElementById("look-value");
  const select = document.getElementById("camera-motion");
  const options = panel.querySelector?.(".camera-options");
  function soloOption(id, zh, en) {
    const existing = document.getElementById(id);
    if (existing || !options) return existing;
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.id = id;
    checkbox.className = "solo-camera-option";
    const label = document.createElement("label");
    label.htmlFor = id;
    label.className = "solo-camera-option";
    copy(label, zh, en);
    options.append(label, checkbox);
    return checkbox;
  }
  const checkbox = soloOption("camera-osd", "随身记录叠层", "Bodycam overlay");
  const aimCheckbox = soloOption("camera-free-aim", "自由瞄准", "Free aim");
  const hudCheckbox = soloOption("camera-hud", "经典游戏界面", "Classic HUD");
  updateBodycamOsd ??= mountBodycamOsd();
  const url = new URL(location.href);
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch { /* Optional storage. */ }
  const requestedLook = sensitivity(url.searchParams.get("look"));
  const requestedMotion = movement(url.searchParams.get("motion"));
  const requestedOsd = enabled(url.searchParams.get("osd"));
  const requestedAim = enabled(url.searchParams.get("freeAim"));
  const requestedHud = enabled(url.searchParams.get("hud"));
  look = requestedLook ?? sensitivity(saved?.look) ?? 1;
  motion = requestedMotion ?? movement(saved?.motion) ?? "full";
  osd = requestedOsd ?? (saved?.osd !== false);
  freeAim = requestedAim ?? (saved?.freeAim !== false);
  hud = requestedHud ?? (saved?.hud === true);

  function render() {
    slider.value = String(look);
    select.value = motion;
    value.value = look + "×";
    slider.setAttribute("aria-valuetext", value.value);
    if (checkbox) checkbox.checked = osd;
    if (aimCheckbox) {
      aimCheckbox.checked = freeAimEnabled();
      aimCheckbox.disabled = motion === "stable";
    }
    if (hudCheckbox) hudCheckbox.checked = hud;
    if (document.body) {
      document.body.dataset.bodycamOsd = osd ? "1" : "0";
      document.body.dataset.bodycamHud = hud ? "1" : "0";
    }
  }
  function persist() {
    const settings = { look, motion };
    if (!osd) settings.osd = false;
    if (!freeAim) settings.freeAim = false;
    if (hud) settings.hud = true;
    const encoded = JSON.stringify(settings);
    let stored = false;
    try {
      localStorage.setItem(storageKey, encoded);
      stored = localStorage.getItem(storageKey) === encoded;
    } catch { /* The current URL keeps these settings on reload. */ }
    const next = new URL(location.href);
    if (stored) {
      next.searchParams.delete("look");
      next.searchParams.delete("motion");
      next.searchParams.delete("osd");
      next.searchParams.delete("freeAim");
      next.searchParams.delete("hud");
    } else {
      next.searchParams.set("look", String(look));
      next.searchParams.set("motion", motion);
      if (!osd || next.searchParams.has("osd")) next.searchParams.set("osd", osd ? "1" : "0");
      if (!freeAim || next.searchParams.has("freeAim")) next.searchParams.set("freeAim", freeAim ? "1" : "0");
      if (hud || next.searchParams.has("hud")) next.searchParams.set("hud", hud ? "1" : "0");
    }
    if (next.href !== location.href) history.replaceState(history.state, "", next);
    document.dispatchEvent(new Event("latchlight-camera-change"));
  }

  render();
  if ([requestedLook, requestedMotion, requestedOsd, requestedAim, requestedHud].some(value => value !== undefined))
    persist();
  checkbox?.addEventListener("change", () => {
    osd = checkbox.checked;
    render();
    persist();
  });
  aimCheckbox?.addEventListener("change", () => {
    freeAim = aimCheckbox.checked;
    render();
    persist();
  });
  hudCheckbox?.addEventListener("change", () => {
    hud = hudCheckbox.checked;
    render();
    persist();
  });
  slider.addEventListener("input", () => {
    look = sensitivity(slider.value) ?? look;
    render();
  });
  slider.addEventListener("change", persist);
  select.addEventListener("change", () => {
    motion = movement(select.value) ?? motion;
    render();
    persist();
  });
  document.addEventListener("pointerdown", event => {
    if (panel.open && !panel.contains(event.target)) panel.open = false;
  });
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape" && panel.open) {
      event.preventDefault();
      panel.open = false;
      panel.querySelector("summary").focus();
    }
  });
}
