import { droppedCase } from "./case-drop.js";
import { LIFT, aboardLift } from "./annex.js";
import { ticketPresses } from "./dispatch.js";
import { canReportGate, entrances } from "./reinforcements.js";
import { baySoundPath } from "./bay-acoustics.js";
import { responseEntries, responseCrossingSeconds } from "./response-entry.js";
import { nearTerminal } from "./route.js";
import {
  DEPOT,
  packStations,
  RECORDER,
  DOCK,
  SWITCH,
  atGenerator,
  RENDEZVOUS,
  relayNear,
} from "./chapter.js";

const copy = {
  meet: "到我这里集合",
  case: "找到记录箱了，过来接应",
  supply: "这里还有你的补给",
  power: "我到发电机了",
  exit: "我在安全屋等你",
  lift: "我已进货梯，来联络廊集合",
  rescue: "我倒下了，需要救援",
  dock: "记录箱就位，请接通接收台",
  switch: "接收台就位，请把记录箱放上交接位",
};

function announcedResponse(stage, cue, now) {
  return (stage === "deliver" || stage === "egress") && cue && now >= cue.at &&
    ["answer", "strike", "entered"].includes(cue.phase);
}

export function canReportResponse(stage, cue, now, sender) {
  if (!sender?.hp || !announcedResponse(stage, cue, now) ||
      now > cue.arrival + responseCrossingSeconds) return false;
  const door = responseEntries[cue.gate];
  if (!door) return false;
  const direct = Math.hypot(sender.x - door.x, sender.z - door.z);
  // Only a local, unmuffled answer or moving leaf identifies this particular hatch.
  return direct <= 8 && baySoundPath(sender, door) <= direct + 0.01;
}

export function callType(game, sender, peer) {
  if (!sender.hp) return "rescue";
  if (canReportResponse(game.stage, game.cargo?.response, game.now, sender))
    return "response";
  if (canReportGate(game.stage, game.waveCue, game.now, sender))
    return "breach";
  if (
    game.stage === "recover" &&
    game.cargo?.dispatch?.posted === null &&
    game.cargo.dispatch.operator !== sender.id &&
    relayNear(sender, RECORDER, 1.4)
  )
    return "ticket";
  if (peer.hp && droppedCase(game) && relayNear(sender,game.cargo,1.75)) return "case";
  if (game.cargo?.carrier != null) {
    if (game.cargo.carrier === sender.id && relayNear(sender, DOCK, 1))
      return "dock";
    if (game.cargo.carrier === peer.id && relayNear(sender, SWITCH, 0.95))
      return "switch";
  }
  if (game.stage === "egress" && aboardLift(sender)) return "lift";
  if (game.stage === "extract" && nearTerminal(sender)) return "exit";
  if (game.stage === "search" && atGenerator(sender)) return "power";
  if (!peer.collected && relayNear(sender, DEPOT, 1.22)) return "supply";
  return "meet";
}

export function callValid(game, call, sender, peer) {
  if (
    !sender ||
    !peer ||
    call.epoch !== game.epoch ||
    ["waiting", "safehouse", "won", "lost"].includes(game.stage) ||
    sender.life !== call.life
  )
    return false;
  if (call.type === "lift") return game.stage === "egress" && aboardLift(sender) && game.now < call.until;
  if (call.type === "rescue") return !sender.hp;
  if (!sender.hp || game.now >= call.until) return false;
  if (call.type === "case") return droppedCase(game) && game.cargo.release?.at === call.dropAt;
  if (call.type === "dock" || call.type === "switch")
    return callType(game, sender, peer) === call.type;
  if (call.type === "response") {
    const cue = game.cargo?.response;
    return announcedResponse(game.stage, cue, game.now) &&
      cue.gate === call.gate && cue.at === call.cueAt;
  }
  if (call.type === "breach")
    return game.stage === "hold" && game.waveCue?.at === call.cueAt;
  if (call.type === "ticket")
    return game.stage === "recover" && game.cargo?.dispatch?.posted === null &&
      game.cargo.dispatch.operator !== sender.id;
  if (call.type === "power") return game.stage === "search";
  if (call.type === "exit")
    return game.stage === "extract" && nearTerminal(sender);
  return call.type !== "supply" || !peer.collected;
}

export function callText(type, gate, ticket) {
  if (type === "ticket")
    return "收货库西墙，请压 " + ticketPresses[ticket].code + " 号存根";
  if (type === "response") return responseEntries[gate].name + "检修门，感染者从这里来";
  if (type === "breach") return entrances[gate].name + "门帘响了";
  return copy[type];
}
export function callTarget(call) {
  if (!call) return null;
  if (call.type === "supply") return { ...packStations[1-call.sender], label: "个人补给" };
  if (call.type === "response") {
    const { x, z, name } = responseEntries[call.gate];
    return { x, z, label: name + "检修门" };
  }
  if (call.type === "breach") {
    const { x, z, name } = entrances[call.gate];
    return { x, z, label: name + "门帘" };
  }
  if (call.type === "ticket")
    return {
      ...ticketPresses[call.ticket],
      label: "销单台 " + ticketPresses[call.ticket].code,
    };
  if (call.type === "lift") return { x:LIFT.x,z:LIFT.z,label:"撤离货梯" };
  if (call.type === "exit") return { ...RENDEZVOUS, label: "二层安全屋" };
  if (call.type === "dock") return { ...SWITCH, label: "接收台" };
  if (call.type === "switch") return { ...DOCK, label: "记录箱交接位" };
  return {
    x: call.x,
    z: call.z,
    label: {
      meet: "集合点",
      case: "掉落的记录箱",
      rescue: "倒地搭档",
      power: "备用发电机",
    }[call.type],
  };
}
