import { copy } from "./locale.js";
import { qualityUrl } from "./quality.js";

export const compatibleGraphics = new URLSearchParams(location.search).get("compat") === "1";

class LostStartupDevice extends Error {}

// A backend can signal loss without rejecting an outstanding load or shader warm-up.
export function monitorStartupDevice(renderer) {
  const original = renderer.onDeviceLost;
  const lost = new Promise((_, reject) => {
    renderer.onDeviceLost = function (info) {
      try {
        original.call(this, info);
      } finally {
        reject(new LostStartupDevice(info.message));
      }
    };
  });
  return {
    wait: work => Promise.race([work, lost]),
    finish() {
      renderer.onDeviceLost = original;
      // WebGL can report a lost context one frame before dispatching its event.
      if (renderer.backend.isWebGLBackend && renderer.getContext().isContextLost()) {
        throw new LostStartupDevice("WebGL context lost during startup");
      }
    },
  };
}

// The room clock and browser input still run when the renderer loses its device.
export function onSessionDeviceLoss(renderer, stopSession) {
  const original = renderer.onDeviceLost;
  let stopped = false;
  renderer.onDeviceLost = function (info) {
    if (stopped) return;
    stopped = true;
    try {
      original.call(this, info);
    } finally {
      renderer.setAnimationLoop(null);
      stopSession();
    }
  };
}

export function showStartupFailure(stage, error) {
  console.error(error);
  const find = id => document.getElementById(id);
  const graphics = stage === "graphics" || error instanceof LostStartupDevice;
  const canSwitch = graphics && !compatibleGraphics;
  document.body.dataset.mode = "error";
  find("backend").textContent = "";
  copy(find("title"), graphics ? "画面未能启动" : "场景文件未能载入", graphics ? "Graphics could not start" : "Scene files could not load");
  if (!graphics) copy(find("description"), "请确认游戏服务仍在运行，再重新载入。首次启动前请在项目目录运行 npm ci 安装游戏依赖。", "Keep the game server running and reload. For a fresh installation, run npm ci in the project folder before starting the server.");
  else if (canSwitch) copy(find("description"), "可以用 WebGL 2 和标准画质重新打开当前场景。", "Retry using WebGL 2 and standard graphics.");
  else copy(find("description"), "请检查浏览器的图形加速设置，再重新载入当前场景。", "Check your browser’s graphics acceleration setting, then reload.");
  recoveryActions(canSwitch);
}

export function showSessionDeviceLoss(description, englishDetail, leaveRoom) {
  document.body.dataset.mode = "error";
  document.getElementById("backend").textContent = "";
  copy(document.getElementById("title"), "游戏画面已中断", "Graphics interrupted");
  copy(document.getElementById("description"), description, englishDetail);
  document.getElementById("transition").textContent = "";
  recoveryActions(!compatibleGraphics, leaveRoom);
}

function recoveryActions(canSwitch, leaveRoom) {
  const find = id => document.getElementById(id);
  for (const id of ["coop-entry", "lan-entry", "sound"]) find(id).hidden = true;
  const start = find("start");
  start.hidden = false;
  start.disabled = false;
  copy(start, canSwitch ? "用兼容画面重试" : "重新载入", canSwitch ? "Retry in compatibility mode" : "Reload");
  start.onclick = () => {
    if (!canSwitch) return location.reload();
    const next = new URL(location.href);
    next.searchParams.set("compat", "1");
    next.searchParams.set("webgl", "1");
    next.searchParams.set("quality", "0");
    location.replace(next);
  };
  const back = find("reset");
  back.hidden = false;
  copy(back, leaveRoom ? "离开战役并返回" : "返回模式选择", leaveRoom ? "Leave campaign and return" : "Back to modes");
  back.onclick = () => {
    leaveRoom?.();
    location.assign(qualityUrl("/?menu=1"));
  };
}
