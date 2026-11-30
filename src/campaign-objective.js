export const chapterObjectives = {
  waiting: "等待搭档",
  search: "前往维修车间，启动备用发电机",
  hold: "稳住电源，击退增援",
  extract: "两人前往二层 ROVER 安全屋会合",
  safehouse: "第一章完成 · 二层安全屋",
  recover: "第二章 · 在备件库取回 ROVER 记录箱",
  deliver: "第二章 · 将记录箱送到转运厅",
  egress: "记录箱已移交 · 两人前往联络廊货梯",
  lift: "货梯上行 · 两人已进舱",
  yardCall: "第三章 · 用北门电话呼叫接应",
  yardMuster: "第三章 · 到厂门外集合",
  won: "两人已撤离",
  lost: "小队失联",
};

export function objectiveKey(state) {
  if (state.stage === "yard")
    return state.yardLine && state.yardLine.clearedAt == null ? "yardCall" : "yardMuster";
  return Object.hasOwn(chapterObjectives, state.stage) ? state.stage : null;
}
