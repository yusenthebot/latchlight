import { YARD_PHONES, yardPhoneAt } from "./yard.js";

const stationNames = {crank:"手摇电源", line:"线路话机"};
const opposite = station => station === "crank" ? "line" : "crank";

function stationFor(call, self) {
  for (const station of ["crank","line"]) {
    if (call[station] === self.id) return station;
    if (call[station] != null) return opposite(station);
  }
  return yardPhoneAt(self) ?? (self.id === 1 ? "line" : "crank");
}

export function railPhoneRole(call, id) {
  if (!call || call.clearedAt != null) return null;
  if (call.crank === id) return "crank";
  if (call.line === id) return "line";
  return null;
}

export function railPhoneMarker(call, self) {
  if (!call || call.clearedAt != null) return null;
  const station = stationFor(call,self);
  return {...YARD_PHONES[station].access,label:stationNames[station]};
}

export function railPhonePrompt(call, self) {
  const station = stationFor(call,self);
  if (station !== yardPhoneAt(self)) return station === "crank"
    ? "到北门左柱摇电源，搭档操作右侧话机"
    : "到北门右柱按线路键，搭档摇左侧电源";
  if (self.crouch) return "松开 C 站起操作";
  const hint = station === "crank" ? "按住 E 摇动电源" : "按住 E 压下线路键";
  if (call[station] !== self.id) return hint;
  if (call[opposite(station)] == null) return station === "crank"
    ? "保持摇动，等搭档压下右侧线路键"
    : "保持按压，等搭档摇动左侧电源";
  return "正在呼叫接应　" + Math.floor(call.progress*100) + "%";
}
