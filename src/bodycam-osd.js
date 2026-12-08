export function mountBodycamOsd() {
  const line = document.querySelector?.(".camline");
  if (!line || line.querySelector(".bodycam-stamp")) return;
  const stamp = document.createElement("time");
  stamp.className = "bodycam-stamp";
  const device = document.createElement("span");
  device.className = "bodycam-device";
  device.textContent = "LATCH / CAM 01";
  const telemetry = document.createElement("span");
  telemetry.className = "bodycam-telemetry";
  telemetry.setAttribute("aria-hidden", "true");
  telemetry.innerHTML = 'MIC <b class="bodycam-mic"></b> <b class="bodycam-battery">BAT</b>';
  line.append(stamp, device, telemetry);

  let previous = -1, peak = -1;
  return (now, shotGain) => {
    if (line.hidden) return;
    const second = Math.floor(now / 1000);
    if (second !== previous) {
      const iso = new Date().toISOString();
      stamp.dateTime = iso;
      stamp.textContent = iso.slice(0, 10) + " " + iso.slice(11, 19) + "Z";
      const clock = line.querySelector("#clock").textContent.split(":").map(Number);
      const elapsed = clock.reduce((seconds, part) => seconds * 60 + part, 0);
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
