const ready = {
  title: ["夜班宿舍", "Night Quarters"],
  subtitle: ["Latchlight / 单人行动", "LATCHLIGHT / SOLO"],
  description: [
    "越过门厅的长凳，拉开防火门，到二楼值班室呼叫接应。身体中弹只会致伤，命中头部一发就能击倒感染者。它扑来时向侧面闪开。",
    "Get past the fallen bench, unbolt the fire door and reach the upstairs radio. Body hits wound the infected. One headshot drops them. Sidestep when they lunge.",
  ],
  action: ["进入宿舍", "Enter the quarters"],
};

// Each pair is bound to the existing screen. A language change never has to
// re-enter a game state, repeat an interaction or rebuild the scene.
export function quartersScreen(mode, {down=0, total=0, armor=100, time="00:00"} = {}) {
  if (mode === "pause") return {
    title:["记录暂停", "Recording paused"], subtitle:["随身记录仪 / 待机", "BODYCAM / STANDBY"],
    description:[`已击倒 ${down} 名感染者，护甲 ${armor}。继续后回到当前位置。`,
      `${down} infected down · Armor ${armor}. Resume from this spot.`],
    action:["继续游戏", "Resume"],
  };
  if (mode === "fail") return {
    title:["信号中断", "Signal lost"], subtitle:["随身记录仪 / 失联", "BODYCAM / OFFLINE"],
    description:[`护甲耗尽。已击倒 ${down} / ${total} 名感染者。`,
      `Armor depleted. ${down} of ${total} infected down.`],
    action:["重新进入", "Try again"],
  };
  if (mode === "win") return {
    title:["接应已确认", "Extraction confirmed"], subtitle:["ROVER / 已收到信号", "ROVER / SIGNAL RECEIVED"],
    description:[`ROVER 已收到二楼电台的接应信号。用时 ${time}，击倒 ${down} 名感染者。`,
      `ROVER received your call for extraction. Time ${time} · Infected down ${down}.`],
    action:["再玩一次", "Play again"],
  };
  return ready;
}

const semi = ["单发", "SEMI"], auto = ["连发", "AUTO"];
export const quartersFireMode = automatic => automatic ? auto : semi;

const shut = ["拉开一层防火门的门闩", "Unbolt the fire door downstairs"];
const radio = ["去二楼值班室呼叫接应", "Call for extraction from the upstairs duty room"];
export const quartersObjective = doorOpen => doorOpen ? radio : shut;

const none = ["", ""], door = ["E　拉开门闩", "E  Unbolt door"];
const kit = ["E　使用急救包", "E  Use first-aid kit"], full = ["急救包 · 无需包扎", "First-aid kit · No treatment needed"];
const transmit = ["按住 E　呼叫接应", "Hold E to call for extraction"];
export function quartersPrompt(target, armor, tuning) {
  if (target === "door") return door;
  if (target === "kit") return armor < 100 ? kit : full;
  if (target !== "radio") return none;
  if (!tuning) return transmit;
  const percent = Math.min(100, Math.floor(tuning / 1.8 * 100));
  return [`正在发报 ${percent}%`, `Transmitting ${percent}%`];
}
