// Room reports and checkpoint data retain their original fields. Translate the
// final presentation text, including values reported by older saved games.
const labels = new Map(Object.entries({
  "编组场入口仅保存在本场。请检查房主磁盘空间和写入权限。":"The yard checkpoint is only available in this session. Check disk space and write access on the host, then retry the save.",
  "到达集合门":"Reached muster gate","已到达":"Arrived","未到达":"Did not arrive",
  "已保存到房主电脑。下次开房可以从编组场货梯继续。":"Saved on the host. Next time, you can resume at the yard lift.",
  "编组场入口存档未写入。请检查房主磁盘空间和写入权限，再重试保存。":"The yard checkpoint could not be saved. Check disk space and write access on the host, then retry.",
  "第三章 · 夜班编组场":"Chapter 3 · Night marshalling yard",
  "继续去编组场":"Continue to the yard","撤回编组场选择":"Cancel yard vote",
  "记录箱已移交。货梯到站，下一段要穿过露天编组场。":"Recorder delivered. The freight lift opens onto the marshalling yard.",
  "全队抵达集合门":"Squad reached the muster gate","两人已在厂门外会合，夜班行动结束。":"Both crew members made it beyond the gate. The night shift is over.",
  "前往编组场集合门途中两人均已倒地。":"Both crew members fell on the way to the muster gate.",
  "从编组场货梯重试":"Retry from the yard lift","两人确认后从编组场货梯重试。":"Confirm together to retry from the yard lift.",
  "已选择编组场，等待搭档。":"Yard selected. Waiting for your partner.",
  "搭档想去编组场，等你确认。":"Your partner wants to continue to the yard.",
  "你要去编组场，搭档选择了重开。请统一选择。":"You chose the yard. Your partner chose to restart. Choose the same destination.",
  "你选择了重开，搭档要去编组场。请统一选择。":"You chose to restart. Your partner chose the yard. Choose the same destination.",
  "已恢复备用存档。":"Backup checkpoint restored.",
  "已在本机离开。恢复网络后会通知搭档；席位最多保留 60 秒。":"You left on this device. Your partner will be notified when you reconnect. Your seat expires after 60 seconds.",
  "已离开房间，可以重新加入。":"You left the room. You can join again.",
  "连接已断开。确认房主的启动窗口仍在运行，再重新加入。":"Connection lost. Check that the host window is still open, then rejoin.",
  "原对局已经结束或席位已到期。可以重新进入房间。":"Your session ended or your seat expired. You can join the room again.",
  "原连接仍在释放，正在重试。":"Your previous connection is closing. Retrying…",
  "房间的两个席位均已占用。空出席位后可以重新加入。":"Both seats are taken. Rejoin when a seat opens.",
  "另一个房间正在保存。请稍后点“重试保存”，保存本队的装备。":"Another room is saving. Choose Retry save in a moment to save your squad’s equipment.",
  "安全屋仅保存在本场。请检查房主磁盘空间和写入权限。":"This checkpoint lasts for this session only. Check free disk space and write permissions on the host.",
  "房主未能读取安全屋存档。可以从第一章开始。":"The host could not read the safe room checkpoint. You can start Chapter 1.",
  "第一章 · 厂区供电":"Chapter 1 · Restore power","第二章 · 记录箱移交":"Chapter 2 · Deliver the recorder",
  "击退感染者":"Infected stopped","救起搭档":"Partner revives","收货库补给":"Receiving supplies",
  "已领取":"Collected","未领取":"Unclaimed","携箱路程":"Distance carried","最终分工":"Final assignment",
  "运送记录箱":"Recorder carrier","接通接收台":"Receiver operator","你":"You","搭档":"Partner",
  "已准备":"Ready","整备中":"Preparing","等待搭档准备":"Waiting for your partner","搭档已准备":"Partner ready",
  "已准备的队员撤回准备后，可继续修补。":"Cancel ready before repairing armor.",
  "每次修补消耗你的 1 个修补包。":"Each repair uses one of your kits.","你的修补包已用完。":"You have no repair kits left.",
  "递给搭档 1 个修补包":"Give partner one repair kit","递给搭档备弹":"Give partner spare ammunition",
  "你已准备，等待搭档。":"Ready. Waiting for your partner.","搭档已准备，等你确认。":"Your partner is ready. Confirm to continue.",
  "两人确认后从安全屋重试。":"Both players must confirm to retry from the safe room.",
  "两人确认后从第一章重新出发。":"Both players must confirm to restart Chapter 1.",
  "已保存到房主电脑。下次开房可以从安全屋继续。":"Checkpoint saved on the host. The next session can start in the safe room.",
  "从哪里出发？":"Choose a starting point","从第一章开始":"Start Chapter 1","已选从第一章开始":"Chapter 1 selected",
  "也可以两人都选从第一章开始，旧档会保留至下次保存。":"Both players can choose Chapter 1. Your checkpoint stays until the next save.",
  "两人选中了同一套装备，其中一人可改选。":"Both players chose the same kit. One of you needs to switch.",
  "第一章完成 · 安全屋":"Chapter 1 complete · Safe room","小队撤离成功":"Squad extracted","小队失联":"Squad lost","战役进行中":"Campaign in progress",
  "两位玩家均准备后，重新进入厂区。":"Both players must be ready to return to the factory.","撤回准备":"Cancel ready","准备再来一局":"Ready for another run",
  "两人准备后前往备件库取回记录箱，再到转运厅交接。出发前可以分配随身物资。":"Share supplies before departure. When both players are ready, recover the recorder in Spare Parts and deliver it to Transfer.",
  "出发 · 第二章":"Start Chapter 2","小队失联。两人确认后，从二层安全屋恢复本章出发时的物资。":"Squad lost. Confirm together to restart from the upstairs safe room with your saved supplies.",
  "从安全屋重试":"Retry from safe room","两章任务完成。小队恢复了厂区供电，将 ROVER 记录箱移交，两人已乘货梯撤离。":"Both chapters complete. You restored power, delivered the ROVER recorder and left together on the freight lift.",
  "暂时连不上房主":"Host unreachable","正在恢复原席位":"Rejoining your seat",
  "记录暂停":"Recording paused","继续游戏":"Resume","撤离完成":"Extraction complete","再玩一次":"Play again","信号中断":"Signal lost","重新进入":"Try again",
  "本机自动重试已结束。回到房主所在的局域网后，按「重试原席位」向房主核对。":"Automatic retries have ended. Reconnect to the host’s network, then choose Rejoin my seat.",
}));
const phases = {"维修车间启动前":"before the generator started","发电机守点期间":"while defending the generator","前往安全屋途中":"on the way to the safe room","寻找记录箱时":"while searching for the recorder","运送记录箱途中":"while carrying the recorder","前往货梯途中":"on the way to the freight lift","行动中":"in the field"};
const verbs = {"修自己的护甲":"Repair your armor","修搭档的护甲":"Repair partner’s armor","你修补了自己的护甲":"You repaired your armor","你为搭档修补了护甲":"You repaired your partner’s armor","搭档为你修补了护甲":"Your partner repaired your armor","搭档修补了自己的护甲":"Your partner repaired their armor"};
const pick = label => label === "从第一章开始" ? "Chapter 1" : "Kit " + label.split(" ")[0];
export function roomEnglish(text) {
  if (typeof text !== "string" || !text) return text;
  const direct = labels.get(text);
  if (direct) return direct;
  let m;
  if ((m=/^行动用时 (.+)$/.exec(text))) return "Elapsed " + m[1];
  if ((m=/^(\d+) 号 · (你|搭档)$/.exec(text))) return "Player " + m[1] + " · " + labels.get(m[2]);
  if ((m=/^(\d+) 米$/.exec(text))) return m[1]+" m";
  if ((m=/^递给搭档 (\d+) 发备弹$/.exec(text))) return "Give partner "+m[1]+" spare rounds";
  if ((m=/^(.+)　(\d+ → \d+)$/.exec(text)) && verbs[m[1]]) return verbs[m[1]]+"　"+m[2];
  if ((m=/^(.+)两人均已倒地。$/.exec(text)) && phases[m[1]]) return "Both players fell "+phases[m[1]]+".";
  if ((m=/^战役已暂停，原席位还保留 (\d+) 秒。/.exec(text))) return "Campaign paused. Seat reserved for "+m[1]+" s. Return to the original tab after reconnecting.";
  if (text.includes("恢复网络后回到此标签页")) {
    const seconds=/自动重试 (\d+) 秒/.exec(text)?.[1];
    return (seconds ? "Retrying for "+seconds+" s. " : "Checking your reserved seat. ")+"Return to this tab after reconnecting.";
  }
  if ((m=/^(主存档无法读取，已恢复备用存档。)?二层安全屋保存于 (.+)。各选一套装备，一起进入第二章。$/.exec(text))) return (m[1]?"Backup checkpoint restored. ":"")+"Upstairs safe room saved "+m[2]+". Choose separate kits to begin Chapter 2.";
  if ((m=/^上次的 (\d+) 号装备(.*)$/.exec(text))) return "Saved kit "+m[1]+(m[2].includes("你已选")?" · Your choice":"")+(m[2].includes("搭档已选")?" · Partner’s choice":"");
  if ((m=/^你选了(.+)，搭档选了(.+)。可以改选。$/.exec(text))) return "You selected "+pick(m[1])+". Partner selected "+pick(m[2])+". You can change kits.";
  if ((m=/^你选了(.+)，正在等搭档选择。$/.exec(text))) return "You selected "+pick(m[1])+". Waiting for your partner.";
  if ((m=/^搭档选了(.+)，请作选择。$/.exec(text))) return "Your partner selected "+pick(m[1])+". Choose yours.";
  if ((m=/^护甲 (\d+)　击倒 (\d+)　(.+)　弹匣 (\d+) \/ 备弹 (\d+)　修补包 (\d+)　肩灯(开|关)$/.exec(text))) return `Armor ${m[1]} · Kills ${m[2]} · ${m[3].startsWith("AK")?"Rifle":"Pistol"} ${m[4]}/${m[5]} · Kits ${m[6]} · Light ${m[7]==="开"?"on":"off"}`;
  if ((m=/^已击倒 (\d+) 名感染者。装甲 (\d+)。继续后从当前位置恢复。$/.exec(text))) return `Infected stopped: ${m[1]}. Armor: ${m[2]}. Resume from here.`;
  if ((m=/^装甲耗尽，已击倒 (\d+) \/ (\d+) 名感染者。$/.exec(text))) return `Armor depleted. Infected stopped: ${m[1]} / ${m[2]}.`;
  if ((m=/^ROVER 已接入，清场用时 (.+)，发射 (\d+) 次，命中率 (\d+)%$/.exec(text.replace(/。$/,"")))) return `ROVER connected. Time: ${m[1]}. Shots: ${m[2]}. Accuracy: ${m[3]}%.`;
  return text;
}
