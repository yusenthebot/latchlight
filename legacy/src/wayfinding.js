import { railPhoneMarker } from "./yard-line-prompt.js";
import { inYard, YARD_MUSTER } from "./yard.js";
import { ROLLER } from "./transfer-gallery.js";
import { assignedPress } from "./dispatch.js";
import { areaName, CABLE_SHOP, PARTITIONS, LIFT } from "./annex.js";
import { DOOR, STAIRS } from "./route.js";
import { GENERATOR, GENERATOR_ACCESS, RENDEZVOUS, DOCK, SWITCH } from "./chapter.js";

export function mapArea({ x, z }) {
  const area = areaName(x, z);
  if (area !== "楼梯间") return area;
  if (z <= STAIRS.far) return "楼梯折返平台";
  if (x < 0) return "楼梯下段";
  return z >= STAIRS.near ? "二层安全屋" : "楼梯上段";
}

function passage(from, to, x, z, dx, dz) {
  return { from, to, x, z, dx, dz };
}
// Derive annex entrances from the same openings used to build the walls.
const doors = PARTITIONS.filter((w) => w.lintel).map((w) => {
  const along = (w.lo + w.hi) / 2;
  const x = w.axis === "x" ? w.at : along,
    z = w.axis === "z" ? w.at : along;
  const dx = w.axis === "x" ? 0.6 : 0,
    dz = w.axis === "z" ? 0.6 : 0;
  return passage(
    mapArea({ x: x - dx, z: z - dz }),
    mapArea({ x: x + dx, z: z + dz }),
    x,
    z,
    dx,
    dz,
  );
});
doors.push(
  passage("一层走廊", "电缆检修间", CABLE_SHOP.left, (CABLE_SHOP.hallDoor[0] + CABLE_SHOP.hallDoor[1]) / 2, .6, 0),
  passage("一层走廊", "值班室", 2.14, (DOOR.near + DOOR.far) / 2, 0.6, 0),
  passage("一层走廊", "楼梯下段", -0.98, -14.2, 0, -0.5),
  passage("楼梯下段", "楼梯折返平台", -0.98, STAIRS.far, 0, -0.45),
  passage("楼梯折返平台", "楼梯上段", 0.98, STAIRS.far, 0, 0.45),
  passage("楼梯上段", "二层安全屋", 0.98, STAIRS.near, 0, 0.45),
);
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Compare routes by the distance between successive entrances inside each room.
export function nextPassage(player, target) {
  const from = mapArea(player),
    to = mapArea(target);
  if (from === to || inYard(player.x, player.z)) return null;
  const candidates = [{ room: from, point: player, first: null, cost: 0 }],
    best = new Map();
  let result = null,
    shortest = Infinity;
  while (candidates.length) {
    candidates.sort((a, b) => b.cost - a.cost);
    const node = candidates.pop();
    if (node.cost >= shortest) break;
    if (node.room === to) {
      const total = node.cost + distance(node.point, target);
      if (total < shortest) {
        shortest = total;
        result = node.first;
      }
      continue;
    }
    for (const [i, door] of doors.entries()) {
      const room =
        node.room === door.from
          ? door.to
          : node.room === door.to
            ? door.from
            : null;
      if (!room || door === node.point) continue;
      const cost = node.cost + distance(node.point, door),
        key = i + ":" + room;
      if (cost >= (best.get(key) ?? Infinity)) continue;
      best.set(key, cost);
      const direction = room === door.to ? 1 : -1;
      candidates.push({
        room,
        point: door,
        cost,
        first: node.first ?? {
          x: door.x + door.dx * direction,
          z: door.z + door.dz * direction,
          room,
        },
      });
    }
  }
  return result;
}

export function taskMarker(state, self) {
  if (!state) return null;
  if (state.stage === "yard") return railPhoneMarker(state.yardLine,self) ?? {...YARD_MUSTER, label:"北侧集合门"};
  if (["egress","lift"].includes(state.stage)) return {x:LIFT.x,z:LIFT.z,label:"撤离货梯"};
  if (state.cargo) {
    const { cargo } = state;
    const press = assignedPress(state, self.id);
    if (press) return { ...press, label: press.code + " 号销单台", reach: 0.83 };
    if (cargo.roller && state.stage === "deliver") return { ...ROLLER.unloadAccess, label: "辊道接箱位", reach: 0.7 };
    if (cargo.carrier == null)
      return {
        x: cargo.x,
        z: cargo.z,
        label: cargo.dropped ? "掉落的记录箱" : "ROVER 记录箱",
      };
    return cargo.carrier === self.id
      ? { ...DOCK, label: "记录箱交接位" }
      : { ...SWITCH, label: "接收台" };
  }
  if (state.stage === "extract") return { ...RENDEZVOUS, label: "二层安全屋" };
  if (state.stage === "search" || state.stage === "hold")
    return { ...GENERATOR, label: "备用发电机", access: GENERATOR_ACCESS };
  return null;
}
// Both wall panels and both maps share one acknowledged or pending alarm.
export function reportedGate(calls) {
  return calls?.find(call => call.type === "response") ?? null;
}

export function guideFocus(focus, buddy, signal) {
  if (focus === "buddy" || (focus === "auto" && !buddy.hp)) return "buddy";
  if (focus === "supplies") return "supplies";
  if (signal && (focus === "radio" || focus === "auto")) return "radio";
  return "mission";
}
export function mapGuide(player, buddy, task, focus, signal = null, supply = null) {
  const selected = guideFocus(focus, buddy, signal);
  const target =
    selected === "buddy"
      ? { x: buddy.x, z: buddy.z, label: buddy.hp ? "搭档" : "倒地搭档" }
      : selected === "radio"
        ? signal
        : selected === "supplies" ? supply : task;
  if (!target) return null;
  return {
    focus: selected,
    target,
    next: nextPassage(player, target),
    selfArea: mapArea(player),
    buddyArea: mapArea(buddy),
    targetArea: mapArea(target),
  };
}
