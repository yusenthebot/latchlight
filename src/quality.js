import { cameraUrl } from "./camera-preferences.js";
import { languageURL } from "./locale.js";
const presets = [
  { width: 1920, height: 1080, shadow: 2048 },
  { width: 2560, height: 1440, shadow: 4096 },
  { width: 3840, height: 2160, shadow: 4096 },
];
const key = "latchlight-render-quality";
let quality = 1;
const valid = (value) => ["0", "1", "2"].includes(value);

// Carry a one-page setting across our launcher ports and when browser storage is unavailable.
export function qualityUrl(target) {
  const next = new URL(target, location.href);
  const current = new URL(location.href).searchParams;
  for (const key of ["compat", "webgl"]) {
    if (current.get(key) === "1" && !next.searchParams.has(key)) next.searchParams.set(key, "1");
  }
  if (
    next.origin !== location.origin ||
    valid(current.get("quality"))
  )
    next.searchParams.set("quality", String(quality));
  return languageURL(cameraUrl(next));
}

export function bindQuality(select) {
  const current = new URL(location.href);
  let saved;
  try {
    saved = localStorage.getItem(key);
  } catch {
    // Private browsing can deny access to storage.
  }
  const given = current.searchParams.get("quality");
  quality = valid(given) ? Number(given) : valid(saved) ? Number(saved) : 1;
  select.value = String(quality);

  const recovery = document.querySelector("#foyer-recovery a");
  function refreshReturnLink() {
    if (recovery) recovery.href = qualityUrl("/?menu=1");
  }
  refreshReturnLink();
  document.addEventListener("latchlight-language", refreshReturnLink);
  document.addEventListener("latchlight-camera-change", refreshReturnLink);
  select.addEventListener("change", () => {
    if (!valid(select.value)) return;
    quality = Number(select.value);
    let stored = false;
    try {
      localStorage.setItem(key, select.value);
      stored = localStorage.getItem(key) === select.value;
    } catch {
      // Keep the setting in this tab's URL through mode changes and reloads.
    }
    const url = new URL(location.href);
    if (stored) url.searchParams.delete("quality");
    else url.searchParams.set("quality", select.value);
    if (url.href !== location.href)
      history.replaceState(history.state, "", url);
    refreshReturnLink();
  });
}

export const ultraDetail = () => quality === 2;

export function applyQuality(renderer, camera, world) {
  const preset = presets[quality];
  const density =
    quality === 2 ? 4 : quality === 1 ? Math.max(1.5, devicePixelRatio) : 1;
  renderer.setPixelRatio(
    Math.min(preset.width / innerWidth, preset.height / innerHeight, density),
  );
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  world?.setShadowSize(preset.shadow);
  world?.setPlanarReflection?.(quality === 2);
}
