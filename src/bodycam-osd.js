export function utcStamp(now = new Date()) {
  const iso = now.toISOString();
  return { iso, label: iso.slice(0, 19).replace("T", " ") + "Z" };
}

export function setTimestamp(element) {
  const { iso, label } = utcStamp();
  element.dateTime = iso;
  element.textContent = label;
}

export function recorderScreen(mode, elapsed, shots = 0, neutralized = 0) {
  if (mode === "win" || mode === "fail") {
    return {
      subtitle: ["证据录像 // 01 号", "EVIDENCE TAPE // BWC A104"],
      title: mode === "win" ? ["● 记录停止 // 录像已归档 - 01 号", "● REC STOPPED // FOOTAGE ARCHIVED — UNIT 01"]
        : ["● 信号中断 - 01 号", "● SIGNAL LOST — UNIT 01"],
      description: [`记录时长 ${elapsed} · 开火 ${shots} · 击倒 ${neutralized}`, `DURATION ${elapsed} · SHOTS ${shots} · THREATS DOWN ${neutralized}`],
      action: ["[重放]", "[REPLAY]"],
    };
  }
  if (mode === "pause") {
    return {
      subtitle: ["随身记录仪 // 01 号", "AXON-CLASS BWC // UNIT 01"],
      title: ["记录暂停", "RECORDING PAUSED"],
      description: ["ESC / P 继续记录", "ESC / P TO RESUME"],
      action: ["[继续记录]", "[RESUME RECORDING]"],
    };
  }
  return {
    subtitle: ["AXON-CLASS BWC // UNIT 01", "AXON-CLASS BWC // UNIT 01"],
    title: ["夜班宿舍", "NIGHT QUARTERS"],
    description: ["", ""],
    action: ["点击或按回车开始记录", "CLICK / PRESS ENTER TO RECORD"],
  };
}

export function mountBodycamOsd() {
  const line = document.querySelector?.(".camline");
  if (!line || line.querySelector(".bodycam-stamp")) return;
  const stamp = document.createElement("time");
  stamp.className = "bodycam-stamp";
  const device = document.createElement("span");
  device.className = "bodycam-device";
  device.textContent = "UNIT 01 · CAM A104";
  const telemetry = document.createElement("span");
  telemetry.className = "bodycam-telemetry";
  telemetry.setAttribute("aria-hidden", "true");
  telemetry.innerHTML = '<b class="bodycam-mic"></b><b class="bodycam-battery"></b>';
  const clock = line.querySelector("#clock");
  const rec = line.querySelector("i");
  const status = document.createElement("span");
  status.className = "bodycam-record";
  status.append(rec, "REC");
  line.replaceChildren(status, clock);
  line.append(stamp, device, telemetry);

  let previous = -1, peak = -1;
  return (now, shotGain) => {
    if (line.hidden) return;
    const second = Math.floor(now / 1000);
    if (second !== previous) {
      setTimestamp(stamp);
      const elapsed = clock.textContent.split(":").reduce((seconds, part) => seconds * 60 + Number(part), 0);
      telemetry.style.setProperty("--charge", Math.max(.16, 1 - elapsed / 1800));
      previous = second;
    }
    const current = Math.min(4, 1 + Math.floor((1 - shotGain) * 12));
    if (current !== peak) {
      telemetry.style.setProperty("--mic", current / 4);
      peak = current;
    }
  };
}
