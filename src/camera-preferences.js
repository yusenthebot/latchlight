// These choices belong to the local player's camera. Personal navigation can
// carry them to the launcher's other port, while room invites use clean URLs.
const storageKey = "latchlight-camera-preferences";
let look = 1;
let motion = "full";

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

export function cameraUrl(url) {
  const current = new URL(location.href);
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
  const url = new URL(location.href);
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch { /* Optional storage. */ }
  const requestedLook = sensitivity(url.searchParams.get("look"));
  const requestedMotion = movement(url.searchParams.get("motion"));
  look = requestedLook ?? sensitivity(saved?.look) ?? 1;
  motion = requestedMotion ?? movement(saved?.motion) ?? "full";

  function render() {
    slider.value = String(look);
    select.value = motion;
    value.value = look + "×";
    slider.setAttribute("aria-valuetext", value.value);
  }
  function persist() {
    const encoded = JSON.stringify({ look, motion });
    let stored = false;
    try {
      localStorage.setItem(storageKey, encoded);
      stored = localStorage.getItem(storageKey) === encoded;
    } catch { /* The current URL keeps these settings on reload. */ }
    const next = new URL(location.href);
    if (stored) {
      next.searchParams.delete("look");
      next.searchParams.delete("motion");
    } else {
      next.searchParams.set("look", String(look));
      next.searchParams.set("motion", motion);
    }
    if (next.href !== location.href) history.replaceState(history.state, "", next);
    document.dispatchEvent(new Event("latchlight-camera-change"));
  }

  render();
  if (requestedLook !== undefined || requestedMotion !== undefined) persist();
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
