import { STORES_CART } from "./annex.js";
import { reachable } from "./route.js";
// Interaction positions are on the accessible sides of the existing generator and terminal.
export const GENERATOR = { x: 24, z: -5.8 };
export const GENERATOR_ACCESS = { x: GENERATOR.x, z: GENERATOR.z + 1.3 };
export const atGenerator = (p) =>
  Math.hypot(p.x - GENERATOR.x, p.z - GENERATOR.z) < 1.65;
export const RENDEZVOUS = { x: 1.0, z: -15.28 };
export { chapterObjectives } from "./campaign-objective.js";

// The packs sit on the receiving cart. Interaction is on the clear side of the cart.
export const DEPOT = { x: 9.95, z: -18.1 };
export const packStations = [-0.32,0.32].map(side => {
  const {x,z,yaw} = STORES_CART;
  return {
    x: x + 1.085 * Math.cos(yaw) + side * Math.sin(yaw),
    z: z - 1.085 * Math.sin(yaw) + side * Math.cos(yaw),
    label: "收货库补给车",
    reach: 0.25,
  };
});
export function atPack(player) {
  const station = packStations[player.id];
  return relayNear(player,station,station.reach);
}
export const PACK = {
  rifle: 16,
  sidearm: 6,
  repair: 35,
  searchTime: 1.2,
  patchTime: 1.5,
};

export function drawerBeat(previous, player) {
  if (previous.life !== player.life || previous.collected) return null;
  if (player.collected) return "take";
  const moving = 0.16;
  if (previous.looting < moving && player.looting >= moving) return "open";
  if (previous.looting >= moving && player.looting === 0) return "return";
  return null;
}

export const RECORDER = { x: 33.15, z: -14.8 };
export const DOCK = { x: 19.15, z: -18.8 };
export const SWITCH = { x: 22.45, z: -19.85 };
export const relayNear = (p, target, r) =>
  Math.hypot(p.x - target.x, p.z - target.z) < r && reachable(p, target);

export function atHandoff(player, carrying) {
  return carrying ? relayNear(player, DOCK, 1) : relayNear(player, SWITCH, 0.95);
}

// Guidance follows the two confirmed contacts, even if the box changed hands.
export function handoffHint(cargo, self, peer, progress, interrupted) {
  const carrying = cargo.carrier === self.id;
  if (!atHandoff(self, carrying)) {
    if (!atHandoff(self, !carrying)) return "";
    return carrying ? "这里是接收台 · 把箱子送到交接位" : "这里是交接位 · 去接收台压住手柄";
  }
  const mine = carrying ? cargo.docking : cargo.operating;
  const theirs = carrying ? cargo.operating : cargo.docking;
  if (mine && theirs) return "保持按住 E · 正在移交 " + Math.round(progress * 100) + "%";
  const prefix = interrupted ? "移交中断 · " : "";
  if (mine) {
    const waiting = atHandoff(peer, !carrying)
      ? carrying ? "等搭档压下手柄" : "等搭档放稳记录箱"
      : carrying ? "等搭档到接收台" : "等搭档到交接位";
    return prefix + "按住 E 别松 · " + waiting;
  }
  const action = carrying ? "按住 E 放稳记录箱" : "按住 E 压下手柄";
  if (interrupted) return prefix + action;
  if (theirs) return (carrying ? "手柄已压下 · " : "箱已就位 · ") + action;
  return action;
}

export function casePassHint(cargo, seat, computerPartner) {
  const pass = cargo.pass;
  if (!pass) {
    if (!computerPartner || !(cargo.passInvite & (1 << seat))) return "";
    return cargo.carrier === seat ? "按住 E 叫搭档来接箱" : "按住 E 叫搭档把箱递过来";
  }
  const giving = pass.from === seat;
  if (pass.offering && pass.accepting)
    return "保持按住 E · 换手 " + Math.round(pass.progress * 100) + "%";
  if (giving) {
    if (pass.offering) return "握住提手，等搭档接箱";
    return pass.accepting ? "搭档已伸手 · 按住 E 递箱" : "按住 E 把记录箱递给搭档";
  }
  if (pass.accepting) return "保持伸手，等搭档递箱";
  return pass.offering ? "搭档正在递箱 · 按住 E 接过" : "按住 E 从搭档手里接箱";
}

// One sustained inhalation, shared by the server countdown and the character pose.
export const CALL_DURATION = 2.15;
