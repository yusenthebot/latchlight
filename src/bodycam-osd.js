export function mountBodycamOsd() {
  const line = document.querySelector?.(".camline");
  if (!line || line.querySelector(".bodycam-stamp")) return;
  const stamp = document.createElement("time");
  stamp.className = "bodycam-stamp";
  const device = document.createElement("span");
  device.className = "bodycam-device";
  device.textContent = "UNIT 01  •  CAM A104";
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
      const iso = new Date().toISOString();
      stamp.dateTime = iso;
      stamp.textContent = iso.slice(0, 10) + "  " + iso.slice(11, 19) + "Z";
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
